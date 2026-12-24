import { defineConfig } from 'vite'

// Relative paths, so the built site works from any folder or host.
export default defineConfig({ base: './', build: { chunkSizeWarningLimit: 700, assetsInlineLimit: 0 } })
