import { build } from 'esbuild'
await build({
  entryPoints: { main: 'desktop/main.ts', preload: 'desktop/preload.ts', server: 'server/start.ts' },
  platform: 'node',
  packages: 'external',
  bundle: true,
  format: 'cjs',
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  target: 'node22',
  logLevel: 'info'
})
