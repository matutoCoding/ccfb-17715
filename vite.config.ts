import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5180,
    open: true,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
