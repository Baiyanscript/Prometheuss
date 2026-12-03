'use strict';

const { parse } = require('./lua/parser');
const { unparse } = require('./lua/unparse');
const { Context, STEPS, run } = require('./pipeline');
const { identify } = require('./detect/prometheus');
const { analyzeVm } = require('./vm/analyze');
const { decodePrototypeGraph } = require('./vm/prototypes');

class NotPrometheusError extends Error {
  constructor(report) {
    super(`unsupported Prometheus payload: ${report.reasons.join('; ')}`);
    this.name = 'NotPrometheusError';
    this.report = report;
  }
}

function inspectVm(chunk) {
  const vmAnalysis = analyzeVm(chunk);
  const prototypeGraph = decodePrototypeGraph(chunk, vmAnalysis.primary);
  return { vmAnalysis, prototypeGraph };
}

function deobfuscate(source, options = {}) {
  const name = options.name || 'chunk';
  const chunk = parse(source, { name });
  let report = options.detect === false ? null : identify(source, chunk);
  let context = null;
  let vm = null;

  // Some Prometheus Vmify builds lose the classic string-cipher/wrapper signals
  // after preprocessing. Use the VM analyzer + static shard decoder as a
  // conservative fallback instead of accepting a weak token-only match.
  if (report && !report.prometheus && options.vmFallback !== false) {
    context = run(chunk, options);
    vm = inspectVm(context.chunk);
    const confirmed = vm.vmAnalysis.detected && vm.prototypeGraph.detected;
    if (!confirmed) throw new NotPrometheusError(report);
    report = {
      ...report,
      prometheus: true,
      fallback: 'register-vm + Vmify prototype shards',
      reasons: [],
      evidence: [...report.evidence, {
        weight: 5,
        label: `Vmify prototype shards and ${vm.vmAnalysis.primary.opcodeCount} VM opcode handlers`,
      }],
    };
  } else if (report && !report.prometheus) {
    throw new NotPrometheusError(report);
  }

  if (!context) context = run(chunk, options);
  if (!vm) vm = inspectVm(context.chunk);
  return {
    code: context.source(),
    chunk: context.chunk,
    notes: context.notes,
    warnings: context.warnings,
    stats: context.stats,
    context,
    detected: report,
    vmAnalysis: vm.vmAnalysis,
    prototypeGraph: vm.prototypeGraph,
  };
}

module.exports = {
  deobfuscate,
  NotPrometheusError,
  identify,
  parse,
  unparse,
  run,
  Context,
  STEPS,
  ast: require('./lua/ast'),
  detect: require('./vm/detect').detect,
  analyzeVm,
  decodePrototypeGraph,
  liftVm: require('./vm/lift').liftVm,
};
