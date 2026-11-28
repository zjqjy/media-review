import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 单文件交付：CSS 经 ?inline 注入运行时，dist 只产出 client.js 一个 IIFE。
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    lib: {
      entry: 'client/entry.js',
      name: 'dsh_studio_client',
      formats: ['iife'],
      fileName: () => 'client.js',
    },
  },
})
