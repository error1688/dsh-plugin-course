import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { viteSingleFile } from 'vite-plugin-singlefile'
import tsconfigPaths from '/workspace/work/deepseek-harness/node_modules/vite-tsconfig-paths/dist/index.js'

const harnessRoot = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = '/workspace/work/deepseek-harness'

export default {
  root: harnessRoot,
  plugins: [
    tsconfigPaths({ projects: [`${repoRoot}/tsconfig.base.json`] }),
    viteSingleFile({ removeViteModuleLoader: true }),
  ],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [
      {
        find: '@deepseek-ai/dsh-client-ui-primitives/client',
        replacement: path.join(harnessRoot, 'primitives-shim.tsx'),
      },
      {
        find: /^react$/,
        replacement: path.join(repoRoot, 'packages/experimental/course/node_modules/react'),
      },
      {
        find: /^react\/jsx-runtime$/,
        replacement: path.join(repoRoot, 'packages/experimental/course/node_modules/react/jsx-runtime.js'),
      },
      {
        find: /^react-dom$/,
        replacement: path.join(repoRoot, 'packages/experimental/course/node_modules/react-dom'),
      },
      {
        find: /^react-dom\/client$/,
        replacement: path.join(repoRoot, 'packages/experimental/course/node_modules/react-dom/client.js'),
      },
      {
        find: /^katex$/,
        replacement: path.join(repoRoot, 'node_modules/.pnpm/katex@0.18.7/node_modules/katex'),
      },
    ],
  },
  build: {
    outDir: path.join(harnessRoot, 'dist'),
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    minify: true,
  },
  server: {
    host: '127.0.0.1',
    fs: {
      allow: [harnessRoot, repoRoot],
    },
  },
}
