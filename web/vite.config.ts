import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

import { prometheusLuaPlugin } from "./src/vite/prometheusLuaPlugin"

export default defineConfig(({ command }) => {
  const isDevServer = command === "serve"
  const docsPathRegex = /^\/(?:Prometheus\/)?docs\/?$/
  const rewriteDocsRequest = (url: string) => {
    const [pathname, search = ""] = url.split("?", 2)
    if (!pathname || !docsPathRegex.test(pathname)) {
      return url
    }
    return `/docs/index.html${search ? `?${search}` : ""}`
  }

  return {
    server: { proxy: { "/api": { target: "http://127.0.0.1:4179", changeOrigin: false } } },
    // Use repo base path for production/preview, but root path for local dev.
    // This keeps runtime asset URLs (including Wasm files loaded by dependencies)
    // valid in both environments.
    base: isDevServer ? "/" : "/Prometheuss/",
    plugins: [
      {
        name: "serve-docs-index-directly",
        configureServer(server) {
          server.middlewares.use((req, _res, next) => {
            if (req.url) {
              req.url = rewriteDocsRequest(req.url)
            }
            next()
          })
        },
        configurePreviewServer(server) {
          server.middlewares.use((req, _res, next) => {
            if (req.url) {
              req.url = rewriteDocsRequest(req.url)
            }
            next()
          })
        },
      },
      react(),
      tailwindcss(),
      prometheusLuaPlugin(),
    ],
    worker: {
      format: "es",
      plugins: () => [prometheusLuaPlugin()],
    },
    build: {
      commonjsOptions: {
        include: [/deobfuscator\/src/, /node_modules/],
      },
    },
    resolve: {
      alias: {
        "@": new URL("./src", import.meta.url).pathname,
      },
    },
    optimizeDeps: {
      exclude: ["wasmoon"],
    },
    test: {
      environment: "node",
      setupFiles: "./src/test/setup.ts",
      exclude: ["src/e2e/**", "node_modules/**", "dist/**"],
    },
  }
})
