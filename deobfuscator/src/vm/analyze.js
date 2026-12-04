'use strict';

const { Kind } = require('../lua/ast');
const { walk, collect } = require('../lua/walk');

const unparen = (node) => {
  let current = node;
  while (current && current.kind === Kind.Paren) current = current.expression;
  return current;
};

const bindingOf = (node) => {
  const inner = unparen(node);
  return inner && inner.kind === Kind.Name ? (inner.binding || inner.name) : null;
};

const numberOf = (node) => {
  const inner = unparen(node);
  return inner && inner.kind === Kind.Number && Number.isFinite(inner.value)
    ? inner.value : null;
};

const targetBinding = (statement, target) => statement.kind === Kind.LocalDeclaration
  ? target : bindingOf(target);

const keyOf = (binding) => (binding && typeof binding === 'object')
  ? `binding:${binding.id}` : `name:${String(binding)}`;

const BINARY = {
  '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '%': 'MOD', '^': 'POW',
  '..': 'CONCAT', '<': 'LT', '<=': 'LE', '>': 'GT', '>=': 'GE',
  '==': 'EQ', '~=': 'NE', 'and': 'AND', 'or': 'OR',
};

function conditionPair(node, operator) {
  const test = unparen(node);
  if (!test || test.kind !== Kind.Binary || test.operator !== operator) return null;
  let binding = bindingOf(test.lhs);
  let value = numberOf(test.rhs);
  if (binding && value !== null) return { binding, value };
  binding = bindingOf(test.rhs);
  value = numberOf(test.lhs);
  if (binding && value !== null) return { binding, value };
  return null;
}

function simpleName(node) {
  const inner = unparen(node);
  return inner && inner.kind === Kind.Name ? inner.name : null;
}

function collectNodes(root, kind) {
  return collectOwned(root, kind);
}

function sameReference(left, right) {
  const a = unparen(left);
  const b = unparen(right);
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === Kind.Name) return simpleName(a) === simpleName(b);
  if (a.kind === Kind.Index) {
    return simpleName(a.base) === simpleName(b.base)
      && simpleName(a.index) === simpleName(b.index);
  }
  return false;
}

function isUnpackCall(node) {
  const call = unparen(node);
  return call && call.kind === Kind.Call && (call.args || []).length === 3
    && numberOf(call.args[1]) === 1 && unparen(call.args[2])?.kind === Kind.Index;
}

function classifyHandler(body, registerTable) {
  const assignments = collectNodes(body, Kind.Assignment);
  const returns = collectNodes(body, Kind.Return);
  const numericLoops = collectNodes(body, Kind.NumericFor);
  const genericLoops = collectNodes(body, Kind.GenericFor);

  if (genericLoops.length) return 'ARGS';
  const comparisons = collectNodes(body, Kind.Binary);
  if (comparisons.some((node) => node.operator === '~='
    && sameReference(node.lhs, node.rhs))) return 'FORCHECK';
  if (numericLoops.length) {
    const writesNil = assignments.some((statement) => {
      const target = unparen((statement.targets || [])[0]);
      const value = unparen((statement.expressions || [])[0]);
      return target && target.kind === Kind.Index && value && value.kind === Kind.Nil;
    });
    if (writesNil) return 'CLEARS';
    const expands = assignments.some((statement) => {
      const target = unparen((statement.targets || [])[0]);
      return target && target.kind === Kind.Index
        && unparen(target.base)?.kind === Kind.Index
        && simpleName(unparen(target.base).base) === registerTable;
    });
    if (expands) return 'EXPAND';
    const calls = collectNodes(body, Kind.Call);
    if (calls.length) return 'CLOSURE';
  }
  const allCalls = collectNodes(body, Kind.Call);
  const callsByCallee = new Map();
  for (const call of allCalls) {
    const callee = simpleName(call.base);
    if (callee) {
      const group = callsByCallee.get(callee) || [];
      group.push(call);
      callsByCallee.set(callee, group);
    }
  }
  const repeatedArities = [...callsByCallee.values()]
    .filter((calls) => calls.length >= 3)
    .map((calls) => calls[0].args.length);
  if (repeatedArities.includes(1) && repeatedArities.includes(2)) return 'FORPREP';

  const pcWrite = assignments.find((statement) => {
    const target = unparen((statement.targets || [])[0]);
    const value = unparen((statement.expressions || [])[0]);
    return target && target.kind === Kind.Name && value && value.kind === Kind.Name;
  });
  if (pcWrite) {
    const branch = collectNodes(body, Kind.If).find((node) => {
      const test = unparen(node.condition);
      return test && (test.kind === Kind.Name
        || (test.kind === Kind.Unary && test.operator === 'not'));
    });
    if (branch) {
      const test = unparen(branch.condition);
      return test.kind === Kind.Unary ? 'JFALSE' : 'JTRUE';
    }
    return 'JMP';
  }

  const registerWrites = assignments.flatMap((statement) => {
    const found = [];
    const targets = statement.targets || [];
    const values = statement.expressions || [];
    for (let i = 0; i < Math.min(targets.length, values.length); i += 1) {
      const target = unparen(targets[i]);
      if (target && target.kind === Kind.Index
        && simpleName(target.base) === registerTable
        && simpleName(target.index) !== null) {
        found.push(unparen(values[i]));
      }
    }
    return found;
  }).filter(Boolean);

  const callValue = registerWrites.find((value) =>
    value.kind === Kind.Call || value.kind === Kind.MethodCall);
  if (callValue) {
    let actual = callValue;
    while (actual.args && actual.args.length === 1
      && unparen(actual.args[0])?.kind === Kind.Call
      && !isUnpackCall(actual.args[0])) actual = unparen(actual.args[0]);
    const args = actual.args || [];
    if (args.some((arg) => isUnpackCall(arg))) return 'CALL_VARARG';
    return `CALL${args.length}`;
  }

  const value = registerWrites.find((candidate) => candidate.kind !== Kind.Table)
    || registerWrites[0];
  if (value) {
    if (value.kind === Kind.Binary) return BINARY[value.operator] || 'BINARY';
    if (value.kind === Kind.Unary) {
      return value.operator === 'not' ? 'NOT'
        : value.operator === '-' ? 'NEG'
          : value.operator === '#' ? 'LEN' : 'UNARY';
    }
    if (value.kind === Kind.Table) {
      const entries = value.entries || [];
      const countEntry = entries.some((entry) => entry.key
        && numberOf(entry.key) !== null && numberOf(entry.key) < 0);
      if (countEntry && entries.some((entry) => !entry.key)) return 'CELL';
      return countEntry ? 'PACK' : entries.length === 1 ? 'CELL' : 'TABLE';
    }
    if (value.kind === Kind.Nil) return 'NIL_OR_CLEAR';
    if (value.kind === Kind.Index) {
      const base = unparen(value.base);
      const index = unparen(value.index);
      if (base && base.kind === Kind.Index) {
        const baseName = simpleName(base.base);
        if (baseName === registerTable) {
          if (numberOf(value.index) === 1) return 'GETCELL';
          if (index && index.kind === Kind.Index) return 'GETTABLE';
          return 'TAKE';
        }
        if (numberOf(value.index) === 1) return 'GETUP';
      }
      if (base && base.kind === Kind.Name) {
        if (index && index.kind === Kind.Index) return 'GLOBAL';
        if (base.name === registerTable) return 'MOVE';
        return 'LOAD';
      }
    }
    if (value.kind === Kind.Name) return 'VARARG';
    if (value.kind === Kind.Number || value.kind === Kind.String
      || value.kind === Kind.True || value.kind === Kind.False) return 'LOAD';
  }

  const nestedWrite = assignments.find((statement) => (statement.targets || []).some((target) => {
    const node = unparen(target);
    return node && node.kind === Kind.Index && unparen(node.base)?.kind === Kind.Index;
  }));
  if (nestedWrite) {
    const target = unparen((nestedWrite.targets || [])[0]);
    const base = unparen(target.base);
    const tableName = simpleName(base.base);
    if (tableName === registerTable) {
      return numberOf(target.index) === 1 ? 'SETCELL' : 'SETTABLE';
    }
    return 'SETUP';
  }

  const globalWrite = assignments.some((statement) => (statement.targets || []).some((target) => {
    const node = unparen(target);
    return node && node.kind === Kind.Index && unparen(node.index)?.kind === Kind.Index;
  }));
  if (globalWrite) return 'SETGLOBAL';

  if (returns.length) {
    const expressions = returns.flatMap((statement) => statement.expressions || [])
      .map(unparen).filter(Boolean);
    const callReturn = expressions.find((expression) =>
      expression.kind === Kind.Call || expression.kind === Kind.MethodCall);
    if (callReturn) {
      if (isUnpackCall(callReturn)) return 'RETURN_VARARG';
      if (collectNodes(callReturn, Kind.Call).some((call) => call !== callReturn && isUnpackCall(call))) {
        return 'TAILCALL_VARARG';
      }
      return `TAILCALL${(callReturn.args || []).length}`;
    }
    if (expressions.length === 0) return 'RETURN0';
    const first = expressions[0];
    if (first.kind === Kind.Index && simpleName(first.base) === registerTable) {
      return `RETURN${expressions.length}`;
    }
    return 'RETURN';
  }
  return 'UNKNOWN';
}

function collectOwned(root, kind) {
  const found = [];
  walk(root, {
    enter(node) {
      if (node !== root && node.kind === Kind.Function) return false;
      if (node.kind === kind) found.push(node);
      return undefined;
    },
  });
  return found;
}

function inspectLoop(loop, fnIndex, loopIndex) {
  const branches = [];
  for (const node of collectOwned(loop.body, Kind.If)) {
    branches.push({ condition: node.condition, body: node.body });
    for (const clause of node.elseIfs || []) {
      branches.push({ condition: clause.condition, body: clause.body });
    }
  }
  const groups = new Map();
  for (const branch of branches) {
    for (const operator of ['==', '<=', '>=', '<', '>']) {
      const pair = conditionPair(branch.condition, operator);
      if (!pair) continue;
      const key = keyOf(pair.binding);
      let group = groups.get(key);
      if (!group) {
        group = { binding: pair.binding, equalities: new Map(), ranges: 0 };
        groups.set(key, group);
      }
      if (operator === '==') group.equalities.set(pair.value, branch);
      else group.ranges += 1;
    }
  }

  const ranked = [...groups.values()].sort((a, b) =>
    b.equalities.size - a.equalities.size || b.ranges - a.ranges);
  const dispatch = ranked[0];
  if (!dispatch || dispatch.equalities.size < 8 || dispatch.ranges < 2) return null;

  const statements = loop.body.statements || [];
  const instructionSources = [];
  for (const statement of statements) {
    if (statement.kind !== Kind.LocalDeclaration && statement.kind !== Kind.Assignment) continue;
    const targets = statement.bindings || statement.targets || [];
    const values = statement.expressions || [];
    for (let i = 0; i < Math.min(targets.length, values.length); i += 1) {
      const value = unparen(values[i]);
      if (!value || value.kind !== Kind.Index) continue;
      if (numberOf(value.index) === 1 && targetBinding(statement, targets[i]) === dispatch.binding) {
        instructionSources.push(bindingOf(value.base));
      }
    }
  }
  const instructionRegister = instructionSources.find(Boolean) || null;

  const operandRegisters = [];
  const operandSlots = [];
  if (instructionRegister) {
    for (const statement of statements) {
      if (statement.kind !== Kind.LocalDeclaration && statement.kind !== Kind.Assignment) continue;
      const targets = statement.bindings || statement.targets || [];
      const values = statement.expressions || [];
      for (let i = 0; i < Math.min(targets.length, values.length); i += 1) {
        const value = unparen(values[i]);
        if (!value || value.kind !== Kind.Index || bindingOf(value.base) !== instructionRegister) continue;
        const slot = numberOf(value.index);
        if (slot === null || slot === 1) continue;
        const target = targetBinding(statement, targets[i]);
        operandRegisters.push(String(target && (typeof target === 'object' ? target.name : target)));
        operandSlots.push(slot);
      }
    }
  }

  const tableCounts = new Map();
  for (const branch of dispatch.equalities.values()) {
    walk(branch.body, {
      enter(node) {
        if (node.kind !== Kind.Assignment) return undefined;
        for (const target of node.targets || []) {
          const slot = unparen(target);
          if (slot && slot.kind === Kind.Index
            && simpleName(slot.base) && simpleName(slot.index)) {
            const name = simpleName(slot.base);
            tableCounts.set(name, (tableCounts.get(name) || 0) + 1);
          }
        }
        return undefined;
      },
    });
  }
  const registerTable = [...tableCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const handlers = [...dispatch.equalities.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([id, branch]) => ({ id, operation: classifyHandler(branch.body, registerTable) }));

  return {
    kind: 'register-vm-interpreter',
    functionIndex: fnIndex,
    loopIndex,
    registerTable,
    opcodeRegister: dispatch.binding && typeof dispatch.binding === 'object'
      ? dispatch.binding.name : String(dispatch.binding),
    instructionRegister: instructionRegister && typeof instructionRegister === 'object'
      ? instructionRegister.name : instructionRegister,
    operandRegisters,
    operandSlots,
    opcodeCount: handlers.length,
    opcodeIds: handlers.map((handler) => handler.id),
    handlers,
    confidence: handlers.length >= 16 ? 'high' : 'medium',
  };
}

function analyzeVm(root) {
  const functions = collect(root, (node) => node.kind === Kind.Function);
  const candidates = [];
  functions.forEach((fn, functionIndex) => {
    const loops = collectOwned(fn.body, Kind.While);
    loops.forEach((loop, loopIndex) => {
      const result = inspectLoop(loop, functionIndex, loopIndex);
      if (result) candidates.push(result);
    });
  });
  candidates.sort((a, b) => Number(!!b.instructionRegister) - Number(!!a.instructionRegister)
    || b.operandSlots.length - a.operandSlots.length || b.opcodeCount - a.opcodeCount);
  return {
    detected: candidates.length > 0,
    kind: candidates[0]?.kind || null,
    candidates,
    primary: candidates[0] || null,
  };
}

module.exports = { analyzeVm };
