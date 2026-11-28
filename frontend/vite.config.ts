import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'jsdom',
    // 与 `npm run dev`（--host 127.0.0.1）保持同一页面来源，避免 API host 对齐逻辑影响断言。
    environmentOptions: { jsdom: { url: 'http://127.0.0.1:5173/' } },
    setupFiles: './src/test/setup.ts',
    css: true,
    globals: true,
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
  },
});
