'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { deobfuscate, parse } = require('./src');

const input = fs.readFileSync('/mnt/data/Obfuscated output.txt', 'utf8');
assert.doesNotThrow(() => parse(input), 'parser should accept the Prometheus Vmify sample');
const result = deobfuscate(input);
assert.equal(result.detected.prometheus, true);
assert.equal(result.vmAnalysis.detected, true);
assert.equal(result.vmAnalysis.primary.opcodeCount, 56);
assert.equal(result.prototypeGraph.detected, true);
assert.equal(result.prototypeGraph.shardCount, 5);
assert.equal(result.prototypeGraph.tableCount, 15);
assert.equal(result.prototypeGraph.instructionCount, 6);
assert.equal(result.prototypeGraph.cfg.blocks.length, 1);
assert.equal(result.prototypeGraph.unresolvedConstants.length, 2);
console.log('Integration test passed: parser, Prometheus detector, VM analyzer, prototype decoder, CFG.');
