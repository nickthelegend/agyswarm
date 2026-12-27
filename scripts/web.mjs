import { build } from 'esbuild'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
mkdirSync('dist/public', { recursive: true })
await build({
  stdin: {
    contents: `import '@fontsource-variable/geist';import '@fontsource-variable/geist-mono';import './web/main.tsx'`,
    resolveDir: process.cwd(),
  },
  tsconfig: 'tsconfig.json',
  bundle: true,
  target: 'es2022',
  format: 'esm',
  minify: true,
  outfile: 'dist/public/app.js',
  loader: { '.woff2': 'file' },
  legalComments: 'eof',
})
writeFileSync(
  'dist/public/index.html',
  `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AgySwarm</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css"></head>
<body><div id="root"></div><script type="module" src="/app.js"></script></body></html>`,
)
chmodSync('dist/src/cli.js', 0o755)
