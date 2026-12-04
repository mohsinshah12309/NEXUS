#!/usr/bin/env node
'use strict';

const { runNexusCli } = require('../dist/index.js');

runNexusCli(process.argv).catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`nexus error: ${message}\n`);
  process.exit(1);
});
