'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { deobfuscate, parse, unparse, analyzeVm } = require('../src');
const { resolve } = require('../src/lua/scope');

test('parser accepts return statements immediately before block terminators', () => {
  const source = 'local function f()\n  return\nend\n';
  const result = unparse(parse(source));
  assert.match(result, /return\s*end/);
});

test('plain Lua can be parsed and normalized when detection is disabled', () => {
  const source = 'local message = "Hello, World!"\nprint(message)\n';
  const result = deobfuscate(source, { detect: false, strict: true });
  assert.equal(result.code.trim(), 'print("Hello, World!")');
  assert.equal(result.vmAnalysis.detected, false);
});

test('VM analysis identifies opcode dispatch and shuffled operand slots', () => {
  const source = `
    local function vm(code)
      local pc = 1
      local regs = {}
      while true do
        local instruction = code[pc]
        pc = pc + 1
        local opcode = instruction[1]
        local a, b = instruction[3], instruction[2]
        if opcode <= 4 then
          if opcode == 1 then regs[a] = regs[b] + 1
          elseif opcode == 2 then regs[a] = regs[b] - 1
          elseif opcode == 3 then regs[a] = regs[b] * 1
          elseif opcode == 4 then return regs[a]
          end
        elseif opcode <= 8 then
          if opcode == 5 then regs[a] = regs[b] / 1
          elseif opcode == 6 then regs[a] = regs[b] % 1
          elseif opcode == 7 then regs[a] = regs[b] .. "x"
          elseif opcode == 8 then return
          end
        end
      end
    end
  `;
  const chunk = parse(source);
  resolve(chunk);
  const vm = analyzeVm(chunk).primary;
  assert.ok(vm);
  assert.equal(vm.kind, 'register-vm-interpreter');
  assert.equal(vm.opcodeCount, 8);
  assert.equal(vm.instructionRegister, 'instruction');
  assert.deepEqual(vm.operandSlots, [3, 2]);
  assert.deepEqual(vm.opcodeIds, [1, 2, 3, 4, 5, 6, 7, 8]);
});

test('uploaded Prometheus VM payload exposes its 56-opcode interpreter', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, 'fixtures', 'prometheus-vm.lua'), 'latin1');
  const result = deobfuscate(source, { strict: true });
  const vm = result.vmAnalysis.primary;
  assert.ok(vm);
  assert.equal(vm.kind, 'register-vm-interpreter');
  assert.equal(vm.opcodeCount, 56);
  assert.deepEqual(vm.operandSlots, [3, 2, 5, 4]);
  const operations = new Map(vm.handlers.map(({ id, operation }) => [id, operation]));
  assert.equal(operations.get(2), 'EXPAND');
  assert.equal(operations.get(11), 'JFALSE');
  assert.equal(operations.get(22), 'ARGS');
  assert.equal(operations.get(30), 'SETGLOBAL');
  assert.equal(operations.get(46), 'CLOSURE');
  assert.equal(operations.get(49), 'FORCHECK');
  assert.equal(operations.get(55), 'FORPREP');
});


test('Vmify shard decoder reconstructs prototype records, instruction stream, and CFG', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, 'fixtures', 'prometheus-vm.lua'), 'latin1');
  const result = deobfuscate(source, { strict: true });
  const graph = result.vmAnalysis.prototypeGraph;
  assert.equal(graph.detected, true);
  assert.equal(graph.shardCount, 5);
  assert.equal(graph.tableCount, 15);
  assert.equal(graph.rootTableId, 9);
  assert.equal(graph.prototypeTableId, 12);
  assert.equal(graph.instructionCount, 6);
  assert.deepEqual(graph.instructions.map((instruction) => instruction.operation),
    ['LOAD', 'GLOBAL', 'MOVE', 'CALL1', 'CLEARS', 'RETURN0']);
  assert.equal(graph.cfg.blocks.length, 1);
  assert.equal(graph.cfg.blocks[0].start, 1);
  assert.equal(graph.cfg.blocks[0].end, 6);
  assert.equal(graph.unresolvedConstants.length, 2);
});
