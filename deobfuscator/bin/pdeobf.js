#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { deobfuscate } = require('../src');
const args = process.argv.slice(2);
const input = args.find((arg) => !arg.startsWith('-'));
if (!input) {
  console.error('Usage: pdeobf input.lua [-o output.lua] [--report report.json]');
  process.exit(2);
}
const outputFlag = args.indexOf('-o');
const reportFlag = args.indexOf('--report');
const output = outputFlag >= 0 ? args[outputFlag + 1] : `${input}.readable.lua`;
const reportPath = reportFlag >= 0 ? args[reportFlag + 1] : `${input}.vm-report.json`;
try {
  const source = fs.readFileSync(input, 'utf8');
  const result = deobfuscate(source);
  fs.writeFileSync(output, result.code, 'utf8');
  fs.writeFileSync(reportPath, JSON.stringify({
    detected: result.detected,
    vmAnalysis: result.vmAnalysis,
    prototypeGraph: result.prototypeGraph,
    notes: result.notes,
    warnings: result.warnings,
    stats: result.stats,
  }, null, 2), 'utf8');
  console.log(`Readable output: ${output}`);
  console.log(`VM report: ${reportPath}`);
  const graph = result.prototypeGraph;
  console.log(`VM: ${result.vmAnalysis.kind || 'not detected'}; ${graph.instructionCount || 0} instruction(s); ${graph.cfg?.blocks?.length || 0} CFG block(s); ${graph.unresolvedConstants?.length || 0} unresolved constant(s)`);
} catch (error) {
  console.error(`${error.name}: ${error.message}`);
  if (error.report) console.error(JSON.stringify(error.report, null, 2));
  process.exit(1);
}
