'use strict';

// Reconstruct the table-sharded prototype graph emitted by Prometheus Vmify.
// This is deliberately static: it never executes the obfuscated chunk.
const { Kind, unparen } = require('../lua/ast');
const { walk, collect } = require('../lua/walk');
const { bindingOf } = require('./detect');
const { unparse } = require('../lua/unparse');

function literal(node) {
  const value = unparen(node);
  if (!value) return { known: false };
  if (value.kind === Kind.Number || value.kind === Kind.String) {
    return { known: true, value: value.value };
  }
  if (value.kind === Kind.True) return { known: true, value: true };
  if (value.kind === Kind.False) return { known: true, value: false };
  if (value.kind === Kind.Nil) return { known: true, value: null };
  return { known: false, expression: unparse({
    kind: Kind.Chunk,
    body: { kind: Kind.Block, statements: [{ kind: Kind.Return, expressions: [value] }] },
  }).replace(/^return\\s*/, '').trim() };
}

function positional(table) {
  return (table.entries || []).map((entry) => entry.value);
}

function isRecordTable(node) {
  if (!node || node.kind !== Kind.Table) return false;
  const fields = positional(node);
  if (fields.length !== 3 && fields.length !== 4) return false;
  const first = literal(fields[0]);
  const second = literal(fields[1]);
  return first.known && Number.isInteger(first.value)
    && second.known && Number.isFinite(second.value);
}

function findShards(root) {
  const shards = [];
  walk(root, {
    enter(node) {
      if (node.kind !== Kind.Table) return undefined;
      const entries = node.entries || [];
      if (entries.length < 1) return undefined;
      const records = entries.map((entry) => entry.value);
      if (records.every(isRecordTable)) shards.push(node);
      return undefined;
    },
  });
  return shards;
}

function vmFieldKeys(root, vmInfo) {
  if (!vmInfo || !Number.isInteger(vmInfo.functionIndex)) return null;
  const functions = collect(root, (node) => node.kind === Kind.Function);
  const fn = functions[vmInfo.functionIndex];
  if (!fn || !fn.bindings || !fn.bindings[0]) return null;
  const param = fn.bindings[0];
  const keys = [];
  walk(fn.body, {
    enter(node) {
      if (node.kind === Kind.Function) return false;
      if (node.kind !== Kind.Index || bindingOf(node.base) !== param) return undefined;
      const index = unparen(node.index);
      if (index && index.kind === Kind.Number && !keys.includes(index.value)) {
        keys.push(index.value);
      }
      return undefined;
    },
  });
  return keys.length >= 2 ? { code: keys[0], constants: keys[1] } : null;
}

function decodePrototypeGraph(root, vmInfo) {
  const shards = findShards(root);
  if (!shards.length) {
    return { detected: false, reason: 'No static Vmify shard tables were found.' };
  }

  const raw = [];
  for (const shard of shards) {
    for (const entry of shard.entries || []) {
      const fields = positional(entry.value);
      const id = literal(fields[0]);
      const key = literal(fields[1]);
      const value = literal(fields[2]);
      const isReference = fields.length === 4 && !!literal(fields[3]).value;
      if (!id.known || !key.known) continue;
      raw.push({
        tableId: id.value,
        key: key.value,
        value: value.known ? value.value : { expression: value.expression || '<unknown>' },
        reference: isReference,
      });
    }
  }

  const tables = new Map();
  for (const record of raw) {
    if (!tables.has(record.tableId)) tables.set(record.tableId, new Map());
    if (record.reference && Number.isInteger(Number(record.value))
      && !tables.has(Number(record.value))) {
      tables.set(Number(record.value), new Map());
    }
  }
  for (const record of raw) {
    const value = record.reference
      ? { tableRef: Number(record.value) }
      : record.value;
    tables.get(record.tableId).set(record.key, value);
  }
  for (const table of tables.values()) {
    for (const [key, value] of table) {
      if (value && typeof value === 'object' && Number.isInteger(value.tableRef)) {
        table.set(key, tables.get(value.tableRef) || { missingTable: value.tableRef });
      }
    }
  }

  const roots = [];
  for (const [id, table] of tables) {
    if (table.size !== 1 || !table.has(1)) continue;
    const value = table.get(1);
    if (value instanceof Map) roots.push({ id, prototype: value });
  }
  const fieldKeys = vmFieldKeys(root, vmInfo);
  const selected = roots.find((candidate) => {
    if (!fieldKeys) return true;
    return candidate.prototype.has(fieldKeys.code)
      && candidate.prototype.has(fieldKeys.constants);
  }) || roots[0] || null;
  if (!selected) {
    return {
      detected: true, shardCount: shards.length, tableCount: tables.size,
      records: raw.length, fieldKeys, reason: 'Shard records were found, but the root prototype table was not identified.',
    };
  }

  const codeTable = fieldKeys && selected.prototype.get(fieldKeys.code);
  const constantsTable = fieldKeys && selected.prototype.get(fieldKeys.constants);
  const arrayEntries = (table) => table instanceof Map
    ? [...table.entries()].filter(([key]) => Number.isInteger(key))
      .sort((a, b) => a[0] - b[0]).map(([, value]) => value)
    : [];
  const code = arrayEntries(codeTable);
  const constants = arrayEntries(constantsTable);
  const handlers = new Map((vmInfo && vmInfo.handlers || []).map((item) => [item.id, item.operation]));
  const operandSlots = vmInfo && vmInfo.operandSlots || [];
  const asValue = (value) => {
    if (value instanceof Map) {
      return [...value.entries()].filter(([key]) => Number.isInteger(key))
        .sort((a, b) => a[0] - b[0]).map(([, item]) => asValue(item));
    }
    return value;
  };
  const instructions = code.map((entry, index) => {
    if (!(entry instanceof Map)) return { pc: index + 1, unresolved: true };
    const opcode = entry.get(1);
    const operands = operandSlots.map((slot) => asValue(entry.get(slot)));
    return {
      pc: index + 1,
      opcode,
      operation: handlers.get(opcode) || 'UNKNOWN',
      operands,
      fields: Object.fromEntries([...entry.entries()].map(([key, value]) => [key, asValue(value)])),
    };
  });
  const constantList = constants.map((value, index) => ({
    index: index + 1,
    value: value instanceof Map ? '<table>' : value,
    unresolved: !!(value && typeof value === 'object' && !(value instanceof Map)),
  }));

  const leaders = new Set([1]);
  for (const instruction of instructions) {
    const nextPc = instruction.pc + 1;
    if (instruction.operation === 'JMP' && Number.isInteger(instruction.operands[0])) {
      leaders.add(instruction.operands[0]);
      if (nextPc <= instructions.length) leaders.add(nextPc);
    } else if ((instruction.operation === 'JFALSE' || instruction.operation === 'JTRUE')
      && Number.isInteger(instruction.operands[1])) {
      leaders.add(instruction.operands[1]);
      if (nextPc <= instructions.length) leaders.add(nextPc);
    } else if (/^RETURN|^TAILCALL/.test(instruction.operation) && nextPc <= instructions.length) {
      leaders.add(nextPc);
    }
  }
  const orderedLeaders = [...leaders].filter((pc) => pc >= 1 && pc <= instructions.length)
    .sort((a, b) => a - b);
  const blocks = orderedLeaders.map((start, index) => {
    const end = (orderedLeaders[index + 1] || instructions.length + 1) - 1;
    const body = instructions.filter((instruction) => instruction.pc >= start && instruction.pc <= end);
    const last = body[body.length - 1];
    let successors = [];
    if (last) {
      if (last.operation === 'JMP' && Number.isInteger(last.operands[0])) {
        successors = [last.operands[0]];
      } else if (last.operation === 'JFALSE' || last.operation === 'JTRUE') {
        successors = [last.operands[1], last.pc + 1].filter((pc) => Number.isInteger(pc) && pc <= instructions.length);
      } else if (!/^RETURN|^TAILCALL/.test(last.operation) && last.pc < instructions.length) {
        successors = [last.pc + 1];
      }
    }
    return { id: start, start, end, instructions: body, successors };
  });

  return {
    detected: true,
    shardCount: shards.length,
    tableCount: tables.size,
    records: raw.length,
    rootTableId: selected.id,
    prototypeTableId: [...tables.entries()].find(([, table]) => table === selected.prototype)?.[0] ?? null,
    fieldKeys,
    instructionCount: instructions.length,
    instructions,
    cfg: { entry: orderedLeaders[0] || null, blocks },
    constants: constantList,
    unresolvedConstants: constantList.filter((item) => item.unresolved),
  };
}

module.exports = { decodePrototypeGraph };
