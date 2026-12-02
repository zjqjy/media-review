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
      // rc.5 对第三方 dsh.client 插件=PendingScript 裸脚本直接执行（console 实锤 exports is not defined），
      // 必须自执行 IIFE 幂等形态；CJS 产物反而炸（exports 未定义）。
      formats: ['iife'],
      fileName: () => 'client.js',
    },
    rollupOptions: {
      treeshake: { moduleLevelDirectives: false },
    },
  },
})
