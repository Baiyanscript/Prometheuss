# Prometheus Deobfuscator

prometheus deobfuscator — supports wearedevs fork + latest version · MIT
I won't update it anymore since I see people completely taking credit for my deobfuscator

by **LeakD** · [https://leakd.fr](https://leakd.fr)

---

```bash
git clone https://github.com/prostone4/Prometheus-Deobfuscator
```

```bash
node bin/pdeobf.js script.lua
node bin/pdeobf.js script.lua -o out.lua
```

> requires node 16+



## VM analysis

The API result includes `vmAnalysis`. After the ordinary cleanup passes, it looks
for register-based interpreters with numeric opcode dispatch and reports the
opcode IDs, the instruction/opcode registers, shuffled operand slots, and
best-effort handler classifications.

This is analysis, not full devirtualization: reconstructing original Lua still
requires decoding the serialized prototype/constant tables and translating the
resulting bytecode control flow. The engine does not claim to recover original
local variable names or exact source formatting.


## VM prototype recovery

The engine now includes a static Vmify shard decoder. After normal cleanup it can
reassemble literal table shards into prototype tables, recover the instruction
stream, map opcodes to handler names, and build a basic-block CFG. It does not
execute the input chunk.

Dynamic constant expressions are retained as unresolved expressions rather than
being guessed. Full source reconstruction still requires resolving those
expressions and lifting the instruction stream into Lua AST.
