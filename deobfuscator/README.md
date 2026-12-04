# Prometheus Deobfuscator (Fixed + VM analysis integration)

This package provides the Lua parser, Prometheus detection, iterative deobfuscation pipeline, VM analysis, and a static Vmify prototype-shard decoder.

## Usage

```js
const fs = require('node:fs');
const { deobfuscate } = require('./src');
const result = deobfuscate(fs.readFileSync('input.lua', 'utf8'));
fs.writeFileSync('readable.lua', result.code);
console.log(result.vmAnalysis);
console.log(result.prototypeGraph);
```

The returned `prototypeGraph` contains recovered shard/table metadata, prototype code/constants where statically available, instruction disassembly, a basic CFG, and `unresolvedConstants`. It does not execute the obfuscated source.

## Detection fallback

The classic signature detector remains first-line. If it rejects a source, an optional conservative fallback runs the normal pipeline and accepts it only when both the register-VM analyzer and static Vmify shard decoder confirm the structure. Disable this with `{ vmFallback: false }`.

## Known limits

- Two dynamic constants in the included test sample remain unresolved.
- The decoder currently reports the root prototype instruction stream; recursive child-prototype lifting is not yet complete.
- VM analysis and CFG recovery are analysis artifacts; the output Lua is still the pipeline's readable wrapper, not guaranteed original-source reconstruction.

## Test

```bash
node test-integration.js
```
