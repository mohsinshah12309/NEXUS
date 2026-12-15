import { loadLocalHttp } from '../packages/shared/src/load-test';
void loadLocalHttp(
  process.argv[2] ?? 'http://127.0.0.1:3001/health',
  Number(process.argv[3] ?? 100),
  Number(process.argv[4] ?? 4),
  process.env['NEXUS_LOAD_TOKEN']
)
  .then((report) => {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    if (report.errors > 0) process.exitCode = 1;
  })
  .catch(() => {
    process.stderr.write('Local load test failed\n');
    process.exitCode = 1;
  });
