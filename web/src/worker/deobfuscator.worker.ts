// Runs the bundled Prometheus deobfuscator off the UI thread.
// @ts-expect-error The deobfuscator is maintained as CommonJS source in the repository.
import { deobfuscate, NotPrometheusError } from "../../../deobfuscator/src/index.js"

self.onmessage = (event: MessageEvent<{ source: string; force?: boolean }>) => {
  const { source, force = false } = event.data
  try {
    if (typeof source !== "string" || source.length === 0) {
      throw new Error("No Lua source was received by the deobfuscation worker.")
    }
    self.postMessage({
      type: "progress",
      event: "start",
      step: `worker received ${source.length.toLocaleString()} characters`,
    })
    const result = deobfuscate(source, {
      name: "playground-input.lua",
      detect: !force,
      onProgress: (progressEvent: string, data: { step?: string }) => {
        self.postMessage({ type: "progress", event: progressEvent, step: data.step || "processing" })
      },
    })
    self.postMessage({
      type: "result",
      result: {
        ok: true,
        code: result.code,
        notes: [
          ...(force ? ["Automatic Prometheus detection was bypassed (Force mode)."] : []),
          ...result.notes.map((note: { step?: string; message: string; count?: number }) =>
            `${note.step || "deobfuscator"}: ${note.message}${note.count ? ` (${note.count})` : ""}`,
          ),
        ],
        warnings: result.warnings.map((warning: { step?: string; message: string }) =>
          `${warning.step || "deobfuscator"}: ${warning.message}`,
        ),
      },
    })
  } catch (error) {
    const isUnsupported = error instanceof NotPrometheusError
    self.postMessage({
      type: "result",
      result: {
        ok: false,
        error: isUnsupported
          ? "This input was not recognized as a supported Prometheus payload."
          : error instanceof Error ? error.message : String(error),
      },
    })
  }
}
