import { build } from 'esbuild';
await build({
  entryPoints:{'monaco-workspace':'monaco-entry.mjs','monaco-worker':'monaco-worker.mjs'},
  bundle:true, format:'esm', platform:'browser', outdir:'dist',
  loader:{'.ttf':'file','.woff':'file','.woff2':'file','.svg':'dataurl'},
  assetNames:'monaco-assets/[name]-[hash]', minify:true
});
