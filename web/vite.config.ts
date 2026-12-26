import { defineConfig } from 'vite'

export default defineConfig({
  // Browsers that know light-dark(), so the colours of the prototype are built as written.
  build: { cssTarget: ['chrome123', 'edge123', 'firefox120', 'safari17.5'] },
})
