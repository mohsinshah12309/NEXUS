// Exercise both real pollers with no published ports, production credentials or outbound network.
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');

const image = process.argv[2] || 'nexus-relay-worker:migration';
const id = 'nexus-check-' + randomUUID();
const owned = [];
function docker(args, input) {
  return execFileSync('docker', args, {
    input,
    encoding: 'utf8',
    timeout: 30000,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}
function start(name, args) {
  const container = docker(['run', '--rm', '-d', '--name', id + name, ...args]);
  owned.push(container);
}
const pg = (sql) =>
  docker(['exec', '-i', id, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-At'], sql);
const temporal = (...args) => docker(['exec', id + '-temporal', 'temporal', ...args]);
async function waitFor(label, probe) {
  for (let i = 0; i < 55; i++) {
    try {
      if (probe()) {
        console.log('OK', label);
        return;
      }
    } catch {}
    await delay(1000);
  }
  throw Error(label);
}
async function run() {
  const pw = randomUUID();
  start('', [
    '--network',
    'none',
    '--tmpfs',
    '/var/lib/postgresql/data',
    '--entrypoint',
    'sh',
    '-e',
    'POSTGRES_PASSWORD=' + pw,
    'postgres:16-bookworm',
    '-ec',
    'openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext subjectAltName=DNS:localhost,IP:127.0.0.1 -keyout /tmp/test.key -out /tmp/test.crt; chown postgres /tmp/test.key; chmod 600 /tmp/test.key; exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=/tmp/test.crt -c ssl_key_file=/tmp/test.key',
  ]);
  const net = ['--network', 'container:' + id];
  start('-temporal', [
    ...net,
    '--entrypoint',
    'temporal',
    'temporalio/auto-setup:1.25.2',
    'server',
    'start-dev',
    '--headless',
    '--ip',
    '127.0.0.1',
    '--namespace',
    'nexus-default',
  ]);
  await waitFor('Postgres', () =>
    docker(['exec', id, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']).includes(
      'accepting connections'
    )
  );
  pg(
    readFileSync('scripts/dashboard-relay.sql', 'utf8') +
      '\nCREATE TABLE incidents(id uuid,execution_id uuid,organization_id uuid,temporal_run_id text);'
  );
  await waitFor('Temporal', () => temporal('operator', 'cluster', 'health').includes('SERVING'));
  const ca = docker(['exec', id, 'cat', '/tmp/test.crt']);
  const config = [
    '--memory=384m',
    ...net,
    '-e',
    'NEXUS_MANAGED_ENV=true',
    '-e',
    'DATABASE_URL=postgres://postgres:' + pw + '@127.0.0.1:5432/postgres',
    '-e',
    'PG_SSL=true',
    '-e',
    'PG_SSL_CA_PEM=' + ca,
    '-e',
    'OPENROUTER_API_KEY=offline-placeholder',
    '-e',
    'SERVICE_TRUSTED_PUBLIC_KEYS_JSON={}',
    image,
  ];
  if (process.argv.includes('--combined')) {
    config.splice(
      -1,
      0,
      '-e',
      'NEXUS_WITH_BACKGROUND=true',
      '-e',
      'NODE_OPTIONS=--max-old-space-size=270'
    );
    start('-dashboard', config);
  } else {
    start('-dashboard', config);
    start('-general', [...config, 'node', 'apps/worker/dist/main.js']);
  }
  await waitFor(
    'dashboard heartbeat',
    () =>
      pg(
        "select count(*) from nexus_private.dashboard_worker where seen_at>now()-interval '30 seconds'"
      ) === '1'
  );
  await waitFor(
    'general heartbeat',
    () =>
      pg(
        "select count(*) from worker_heartbeats where status='running' and last_heartbeat_at>now()-interval '30 seconds'"
      ) === '1'
  );
  for (const queue of ['dashboard-fixtures-v1', 'nexus-incident-queue']) {
    await waitFor(queue, () => {
      const { pollers } = JSON.parse(
        temporal(
          'task-queue',
          'describe',
          '--namespace',
          'nexus-default',
          '--task-queue',
          queue,
          '--output',
          'json'
        )
      );
      return ['workflow', 'activity'].every((kind) =>
        pollers?.some((p) => p.taskQueueType === kind && p.identity.startsWith('nexus-'))
      );
    });
  }
}
run()
  .catch((error) => {
    console.error('Worker smoke test failed:', error.message.split('\n')[0].split('docker ')[0]);
    for (const worker of ['-dashboard', '-general']) {
      try {
        const lines = execFileSync('docker', ['logs', '--tail', '15', id + worker], {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        console.error(lines.replace(/postgres:\/\/\S+/g, '[redacted]'));
      } catch {}
    }
    process.exitCode = 1;
  })
  .finally(() => {
    for (const cid of owned.reverse()) {
      try {
        docker(['stop', '-t', '3', cid]);
      } catch {}
    }
  });
