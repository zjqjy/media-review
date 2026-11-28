import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 单文件交付：CSS 经 ?inline 注入运行时，dist 只产出 client.js 一个 IIFE。
// 浏览器里没有 process 全局，构建期把依赖里的 NODE_ENV 判定替换成 production。
export default defineConfig({
  plugins: [react()],
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    lib: {
      entry: 'client/entry.js',
      name: 'dsh_studio_client',
      formats: ['iife'],
      fileName: () => 'client.js',
    },
    rollupOptions: {
      treeshake: { moduleLevelDirectives: false },
    },
  },
})
