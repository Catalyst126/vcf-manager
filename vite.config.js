import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

const CSP_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

/** Send the production CSP and hardening headers from the preview server.
 * index.html keeps a meta CSP as the fallback for hosts that cannot set
 * headers; only the header can carry frame-ancestors. */
function securityHeadersPlugin() {
  return {
    name: 'security-headers',
    configurePreviewServer(server) {
      server.middlewares.use((_req, res, next) => {
        res.setHeader('Content-Security-Policy', `${CSP_POLICY}; frame-ancestors 'none'`)
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader('Referrer-Policy', 'no-referrer')
        next()
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte(), securityHeadersPlugin()],
  server: {
    // Local-only: loopback interface, fixed port, fail instead of moving ports.
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    // Local-only: loopback interface, fixed port, fail instead of moving ports.
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
})
