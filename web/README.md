# Web Playground

## Deobfuscator

The playground includes a browser-side Prometheus deobfuscator. It imports the existing engine from `../deobfuscator/src/index.js` inside a module Web Worker, so parsing and deobfuscation do not block the UI.

- Paste Lua source or load a `.lua` / `.txt` file (5 MB maximum).
- Run **Deobfuscate**, then copy or save the readable Lua output.
- **Force mode** skips automatic Prometheus payload detection for compatible forks. Lua parsing and the deobfuscation pipeline still run; this option does not guarantee support for every fork or obfuscator.
- Progress, notes, warnings, errors, and a 90-second timeout are reported in the status panel.

The separately supplied `prostone4-Prometheus-Deobfuscator` reference was compared file-by-file with this repository's `deobfuscator/` directory. All 63 engine/source files match; only `bin/pdeobf.js` differs. The repository's existing CLI was retained because it supports additional flags (`--out`, `--stdout`, `--quiet`) and default output-file naming. No engine files were replaced.
