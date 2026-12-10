import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

/** 只按第三方包名分组；页面 chunk 仍由路由动态导入自然拆分。 */
function packageName(id: string): string | undefined {
  const normalized = id.replace(/\\/g, '/');
  const marker = '/node_modules/';
  const index = normalized.lastIndexOf(marker);
  if (index === -1) return undefined;
  const segments = normalized.slice(index + marker.length).split('/');
  if (!segments[0]) return undefined;
  return segments[0].startsWith('@') ? `${segments[0]}/${segments[1]}` : segments[0];
}

function vendorChunk(id: string): string | undefined {
  // CSS/样式模块不能并入 JS vendor 组：静态 `import 'x.css'` 会把整块 JS 提前拉入首屏。
  if (/\.(css|scss|sass|less)(\?|$)/.test(id)) return undefined;
  // Vite 的动态导入 preload helper 被入口和所有 lazy chunk 共用；
  // 不单独固定时 Rollup 会把它并入某个懒加载 vendor 块，导致入口反向静态依赖该块。
  if (id.includes('vite/preload-helper') || id.includes('commonjs-dynamic-modules')) return 'vendor-preload';
  const name = packageName(id);
  if (!name) return undefined;
  if (/^(react|react-dom|react-router|react-router-dom|scheduler)$/.test(name)) return 'vendor-react';
  if (name.startsWith('@radix-ui/')) return 'vendor-radix';
  if (name.startsWith('@tanstack/')) return 'vendor-query';
  if (/^(echarts|zrender)$/.test(name)) return 'vendor-charts';
  if (name === 'pdfjs-dist') return 'vendor-pdf';
  if (name === 'xlsx') return 'vendor-xlsx';
  if (name === 'docx-preview' || name === '@extend-ai/react-docx') return 'vendor-docx';
  if (name === '@aiden0z/pptx-renderer') return 'vendor-pptx';
  if (name === 'three') return 'vendor-three';
  if (name === 'motion') return 'vendor-motion';
  if (/^(react-markdown|remark-.+|rehype-.+|mdast-.+|hast-.+|micromark|micromark-.+|unist-.+|vfile.*|unified|bail|trough|devlop|ccount|longest-streak|markdown-table|zwitch|trim-lines|estree-util-.+|style-to-object|inline-style-parser|property-information|space-separated-tokens|comma-separated-tokens|html-url-attributes|decode-named-character-reference|character-entities.*)$/.test(name)) {
    return 'vendor-markdown';
  }
  return undefined;
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: vendorChunk,
      },
    },
  },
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
