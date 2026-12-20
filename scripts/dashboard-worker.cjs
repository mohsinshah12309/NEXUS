const { readFileSync } = require('node:fs'),
  { randomUUID } = require('node:crypto'),
  assert = require('node:assert/strict');
const { Client, Connection } = require('@temporalio/client');
const { PostgresUsageLedger } = require('../apps/worker/dist/activities/llm-usage');
const { connectAndStartWorker } = require('../apps/worker/dist/worker');
const { verifyServiceProof } = require('../packages/shared/dist/service-proof');
const pg = require('../packages/shared/dist/database/postgres');
const config = (path) => require('dotenv').parse(readFileSync(path));
const { temporalTlsOptions } = require('../packages/shared/dist/database/service-tls');
const managed = process.env.NEXUS_MANAGED_ENV === 'true';
const env = managed ? process.env : config(process.env.NEXUS_RUNTIME_ENV ?? '.env'),
  trust = managed ? process.env : config(process.env.NEXUS_WORKER_ENV ?? process.argv[2]);
if (!env.OPENROUTER_API_KEY || !trust.SERVICE_TRUSTED_PUBLIC_KEYS_JSON)
  throw Error('Worker configuration missing');

const dbConfig = pg.getPostgresConfigFromEnv(env);
assert.equal(pg.buildPostgresPoolConfig(dbConfig).ssl.rejectUnauthorized, true);
const { pool } = pg.createPostgresClient(dbConfig);
const query = (sql, args) => pool.query(sql, args);
const usageLedger = new PostgresUsageLedger(pool);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const address = process.env.TEMPORAL_ADDRESS || '127.0.0.1:7233',
  namespace = 'nexus-default',
  taskQueue = 'dashboard-fixtures-v1';
const verify = (input) => verifyServiceProof(input, { ...trust, NODE_ENV: 'production' });
// Only the severity enum and a fixed fixture observation leave this machine.
async function infer(stage, input) {
  verify(input);
  assert.ok(['critical', 'high', 'medium', 'low'].includes(input.severity));
  const usageBinding = {
    id: randomUUID(),
    organizationId: input.organizationId,
    executionId: input.executionId,
    provider: 'openrouter',
    requestedModel: 'openrouter/free',
  };
  await usageLedger.reserve(usageBinding);
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    redirect: 'error',
    headers: {
      authorization: 'Bearer ' + env.OPENROUTER_API_KEY,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: 'openrouter/free',
      provider: { max_price: { prompt: 0, completion: 0 } },
      max_tokens: 600,
      messages: [
        {
          role: 'user',
          content:
            stage +
            ' a ' +
            input.severity +
            ' synthetic HTTP 503 on an isolated fixture with its health flag disabled. Only permitted action: reset the fixture after human approval. Answer in one short sentence.',
        },
      ],
    }),
    signal: AbortSignal.timeout(23000),
  });
  if (!res.ok) throw Error('Free provider HTTP ' + res.status);
  const data = await res.json(),
    text = data.choices?.[0]?.message?.content?.trim();
  if (!text || !data.model.endsWith(':free') || data.usage?.cost !== 0)
    throw Error('Free inference unavailable');
  const { prompt_tokens: inputTokens, completion_tokens: outputTokens } = data.usage;
  const hasTokens = [inputTokens, outputTokens].every(
    (value) => Number.isSafeInteger(value) && value >= 0
  );
  await usageLedger.complete({
    ...usageBinding,
    model: data.model,
    usage: { inputTokens: hasTokens ? inputTokens : 0, outputTokens: hasTokens ? outputTokens : 0 },
    usageSource: hasTokens ? 'provider' : 'unknown',
    price: null,
    costUsd: 0,
  });
  return { text: text.slice(0, 500), model: data.model, cost: 0 };
}
// Each probe serves one job only on an ephemeral loopback socket.
async function probe(id) {
  const server = require('node:http').createServer(async (_req, res) => {
    try {
      const {
        rows: [job],
      } = await query('SELECT restored_at FROM nexus_private.dashboard_jobs WHERE id=$1', [id]);
      res.writeHead(job?.restored_at ? 200 : 503).end();
    } catch {
      res.writeHead(500).end();
    }
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve)
  );
  try {
    const response = await fetch('http://127.0.0.1:' + server.address().port, {
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    return response.status;
  } finally {
    server.close();
  }
}
const activities = {
  async triageActivity(i) {
    verify(i);
    const http = await probe(i.executionId);
    assert.equal(http, 503);
    return { stage: 'triage', http, finding: await infer('Triage', i) };
  },
  investigateActivity: async (i) => ({ stage: 'investigate', finding: await infer('Diagnose', i) }),
  planRemediationActivity: async (i) => ({
    recommendation: await infer('Plan recovery for', i),
    remediationPlan: {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      requiresHumanApproval: true,
    },
  }),
  async executeRemediationActivity(i) {
    verify(i);
    assert.equal(i.approvalStatus, 'approved');
    const result = await query(
      `UPDATE nexus_private.dashboard_jobs j SET restored_at=coalesce(restored_at,now()) FROM approval_requests a
 WHERE j.id=$1 AND j.approval_id=$2 AND a.id=j.approval_id AND a.execution_id=j.id AND a.organization_id=$3 AND a.incident_id=$4 AND a.status='approved' AND a.decided_by IS NOT NULL AND a.expires_at>now() AND a.revoked_at IS NULL RETURNING j.id`,
      [i.executionId, i.approvalId, i.organizationId, i.incidentId]
    );
    assert.equal(result.rowCount, 1);
    return { executionResult: { status: 'completed' } };
  },
  async verifyRecoveryActivity(i) {
    verify(i);
    const http = await probe(i.executionId);
    assert.equal(http, 200);
    return { recoveryEvidence: { status: 'healthy', http } };
  },
};
async function sync(client, row) {
  const i = row.payload;
  verify(i);
  assert.equal(row.id, i.executionId);
  const workflowId = 'dashboard-' + row.id;
  const handle = client.workflow.getHandle(workflowId);
  if (!row.temporal_run_id) {
    const input = {
      executionId: i.executionId,
      incidentId: i.incidentId,
      organizationId: i.organizationId,
      title: i.title,
      description: i.description,
      severity: i.severity,
      affectedServices: i.affectedServices,
      serviceProof: i.serviceProof,
      requireApproval: true,
    };
    verify(input);
    try {
      await client.workflow.start('IncidentInvestigationWorkflow', {
        workflowId,
        taskQueue,
        args: [input],
        workflowIdReusePolicy: 'REJECT_DUPLICATE',
        workflowExecutionTimeout: '75 minutes',
      });
    } catch (err) {
      if (err.name !== 'WorkflowExecutionAlreadyStartedError') throw err;
    }
    const info = await handle.describe();
    await query(
      "update incidents set temporal_run_id=$1,status='investigating',updated_at=now() where id=$2 and execution_id=$3 and organization_id=$4",
      [info.runId, i.incidentId, row.id, i.organizationId]
    );
  }
  const info = await handle.describe();
  if (info.status.name !== 'RUNNING') {
    const outcome =
      info.status.name === 'COMPLETED' ? (await handle.result()).status : info.status.name;
    await query(
      `WITH done AS (UPDATE nexus_private.dashboard_jobs SET finished_at=now(),outcome=$1 WHERE id=$2 RETURNING id)
 UPDATE incidents SET status=$3,updated_at=now() WHERE execution_id IN (SELECT id FROM done) AND organization_id=$4 AND id=$5`,
      [
        outcome,
        row.id,
        outcome === 'completed' ? 'resolved' : 'escalated',
        i.organizationId,
        i.incidentId,
      ]
    );
    console.log('finished', row.id, outcome);
    return;
  }
  const binding = await handle.query('approvalContext');
  if (!binding) return;
  assert.equal(binding.organizationId, i.organizationId);
  assert.equal(binding.executionId, row.id);
  if (!row.approval_id) {
    const approval = randomUUID();
    const context = {
      whatAction: 'Reset isolated fixture',
      why: 'Synthetic outage drill',
      system: 'Local Temporal fixture',
      evidence: ['Simulated HTTP 503. Only the test health flag will change.'],
      permissionsRequired: ['executions:approve'],
      temporalWorkflowId: workflowId,
      remediationPlanId: binding.planId,
      remediationPlanVersion: binding.planVersion,
    };
    await query(
      `WITH claimed AS (UPDATE nexus_private.dashboard_jobs SET approval_id=$1 WHERE id=$2 AND approval_id IS NULL RETURNING id)
 INSERT INTO approval_requests(id,organization_id,execution_id,incident_id,action,reason,risk_level,proposed_by,status,context,expires_at)
 SELECT $1,$3,id,$4,'Reset isolated fixture','Review synthetic investigation '||id::text,'high','Temporal dashboard worker','pending',$5,now()+interval '50 minutes' FROM claimed`,
      [approval, row.id, i.organizationId, i.incidentId, context]
    );
    console.log('pending', row.id);
    return;
  }
  const {
    rows: [a],
  } = await query(
    `SELECT * FROM approval_requests WHERE id=$1 AND organization_id=$2 AND execution_id=$3 AND incident_id=$4 AND status IN ('approved','rejected') AND revoked_at IS NULL AND decided_by IS NOT NULL AND expires_at>now()`,
    [row.approval_id, i.organizationId, row.id, i.incidentId]
  );
  if (!a) return;
  assert.equal(a.context.remediationPlanId, binding.planId);
  assert.equal(a.context.remediationPlanVersion, binding.planVersion);
  await handle.signal('approvalDecision', {
    ...binding,
    approvalId: a.id,
    decision: a.status === 'approved' ? 'approve' : 'reject',
    decidedBy: a.decided_by,
    decidedAt: a.decided_at.toISOString(),
    expiresAt: a.expires_at.toISOString(),
  });
}
async function main() {
  const connection = await Connection.connect({ address, ...temporalTlsOptions(address) }),
    client = new Client({ connection, namespace });
  const lock = await pool.connect();
  lock.on('error', () => process.exit(1));
  if (!(await lock.query('select pg_try_advisory_lock(19283452) as leader')).rows[0].leader)
    process.exit(0);
  if (managed && process.env.NEXUS_WITH_BACKGROUND === 'true')
    require('../apps/worker/dist/main.js');
  const worker = await connectAndStartWorker({ address, namespace, taskQueue }, activities);
  worker.runPromise.then(
    () => process.exit(1),
    () => process.exit(1)
  );
  for (;;) {
    await connection.workflowService.describeNamespace({ namespace });
    await lock.query(
      'INSERT INTO nexus_private.dashboard_worker(seen_at) VALUES(now()) ON CONFLICT(singleton) DO UPDATE SET seen_at=now()'
    );
    const { rows } = await query(
      `select j.*,i.temporal_run_id from nexus_private.dashboard_jobs j join incidents i on i.execution_id=j.id and i.id::text=j.payload->>'incidentId' and i.organization_id::text=j.payload->>'organizationId' where j.finished_at is null and j.created_at>now()-interval '7 days' order by j.created_at limit 32`
    );
    for (const row of rows)
      try {
        await sync(client, row);
      } catch (e) {
        console.error('sync', row.id, e.name, e.code);
      }
    await wait(rows.length ? 3500 : 12000);
  }
}
main().catch((e) => {
  console.error('relay', e.name, e.code);
  process.exit(1);
});
