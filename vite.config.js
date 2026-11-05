import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [svelte()],
  preview: {
    // Local-only: loopback interface, fixed port, fail instead of moving ports.
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
})
