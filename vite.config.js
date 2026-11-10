import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

const CSP_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"

/** Add the Content-Security-Policy meta tag to the built index.html only.
 * The dev server and the source index.html are left untouched. */
function cspPlugin() {
  return {
    name: 'inject-csp-meta',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP_POLICY },
          injectTo: 'head',
        },
      ]
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte(), cspPlugin()],
  preview: {
    // Local-only: loopback interface, fixed port, fail instead of moving ports.
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
})
