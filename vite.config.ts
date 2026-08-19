import { defineConfig } from 'vite'

export default defineConfig({
  server: { port: 5802, host: true },
  // Pinned empty, or Vite walks up out of the project and finds an unrelated
  // postcss.config.js in the home directory that wants Tailwind. This project
  // has one hand-written stylesheet and needs no CSS pipeline at all.
  css: { postcss: {} },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
