# Web Playground

## Deobfuscator engines

The Deobfuscator panel has an engine selector:

- **Prometheus** — browser-side engine in a module Web Worker. Force mode applies only to this engine.
- **Luraph v15.1** — local Node API wrapper around the bundled `luraph-engine/` analysis tool. It uses an offline Luau sandbox, live constant recovery, and Python lifting. It is not browser-only.

### Run both engines locally

Luraph requirements: **Node.js 18+** and **Python 3.10+**. Luau binaries are bundled; no npm/pip dependencies are required by the Luraph engine.

```bash
pnpm install
pnpm run web:dev:with-luraph
```

This starts a local API bound to `127.0.0.1:4179` and the Vite playground. Or use separate terminals: `pnpm run luraph:server` and `pnpm run web:dev`.

Select the engine, paste or load `.lua` / `.luau`, then press Deobfuscate. Luraph may take several minutes; API timeout is 10 minutes and input size is capped at 5 MB.

### Deployment note

The Vite `/api` proxy is development-only. Production static hosting supports the browser-side Prometheus engine, but Luraph needs a separate backend and proxy. Do not expose the local API publicly without authentication, resource limits, and sandboxing.

## Prometheus notes

- Input `.lua` / `.txt` files are limited to 5 MB.
- Force mode bypasses automatic Prometheus payload detection for compatible forks, but does not promise support for every obfuscator.
- Progress, notes, warnings, errors, and a 90-second worker timeout are reported.

The included Prometheus engine source was retained as-is.
