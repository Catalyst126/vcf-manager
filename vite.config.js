import { readFileSync } from 'node:fs'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

const DEV_PORT = 5173
const CSP_BASE =
  "default-src 'none'; script-src 'self'; worker-src 'self'; img-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'"

// Virtual rows set their position with style attributes.
const PRODUCTION_CSP = `${CSP_BASE}; style-src 'self'; style-src-attr 'unsafe-inline'; connect-src 'none'`

function productionCspPlugin() {
  return {
    name: 'production-csp',
    transformIndexHtml(html, { server }) {
      if (server) return html
      // Keep the fallback before the built script and stylesheet.
      return html.replace('<!-- Production CSP -->', `<meta http-equiv="Content-Security-Policy" content="${PRODUCTION_CSP}" />`)
    },
  }
}

function buildNoticesPlugin() {
  return {
    name: 'build-notices',
    apply: 'build',
    generateBundle() {
      for (const fileName of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(new URL(fileName, import.meta.url), 'utf8') })
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte(), productionCspPlugin(), buildNoticesPlugin()],
  server: {
    // Local-only: loopback interface, fixed port, fail instead of moving ports.
    host: '127.0.0.1',
    port: DEV_PORT,
    strictPort: true,
    headers: {
      // Vite injects style elements and uses a WebSocket for hot updates.
      'Content-Security-Policy': `${CSP_BASE}; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:${DEV_PORT}`,
    },
  },
  preview: {
    // Local-only: loopback interface, fixed port, fail instead of moving ports.
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    headers: {
      'Content-Security-Policy': `${PRODUCTION_CSP}; frame-ancestors 'none'`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  },
})
