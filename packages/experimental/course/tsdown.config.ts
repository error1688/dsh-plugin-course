import { join } from 'node:path'
import { Rolldown, type UserConfig } from 'tsdown'
import { clientBundle } from '../../client/tsdown.client.ts'

/** Remove a named plugin before running a nested Rolldown pass. */
function withoutPlugin(option: UserConfig['plugins'], name: string): UserConfig['plugins'] {
  if (Array.isArray(option)) return option.map(item => withoutPlugin(item, name))
  return option !== null && typeof option === 'object' && 'name' in option && option.name === name ? null : option
}

/**
 * Keep CodeMirror 6 and `@codemirror/language-data` in one self-contained lazy chunk
 * (`lib/client.CodeMirrorEditor.js`) so nested grammar dynamic imports do not fragment
 * across CJS client chunks or bloat the main `lib/client.js` entry.
 */
function codeMirrorLazyChunk(config: UserConfig): NonNullable<UserConfig['plugins']> {
  const sourceEntry = join(import.meta.dirname, 'src/client/stage/CodeMirrorEditor.tsx')
  const compiledEntry = join(import.meta.dirname, 'lib/types/client/stage/CodeMirrorEditor.js')
  return [{
    name: 'dsh-course-codemirror-chunk',
    load: {
      order: 'pre',
      async handler(id) {
        if (id !== sourceEntry && id !== compiledEntry) return null
        const parent = this
        const nested = await Rolldown.rolldown({
          ...config.inputOptions,
          input: id,
          platform: 'browser',
          external: config.deps?.neverBundle,
          transform: { define: config.define, jsx: { runtime: 'automatic' } },
          plugins: [{
            name: 'dsh-course-cm-stylesheets',
            resolveId(specifier) { return specifier.endsWith('.css') ? { id: specifier, external: true } : null },
          }, withoutPlugin(config.plugins, 'dsh-client-style-factory'), {
            name: 'dsh-course-cm-dependencies',
            async resolveId(specifier, importer) {
              if (importer !== undefined && !specifier.startsWith('.') && !specifier.startsWith('\0')) {
                await parent.resolve(specifier, importer)
              }
              return null
            },
          }],
        })
        try {
          const result = await nested.generate({ format: 'esm', codeSplitting: false, sourcemap: true, file: id })
          const chunk = result.output[0]
          if (chunk?.type !== 'chunk') throw new Error('Course CodeMirror editor did not emit a JavaScript chunk')
          for (const path of await nested.watchFiles) this.addWatchFile(path)
          return { code: chunk.code, map: chunk.map }
        } finally {
          await nested.close()
        }
      },
    },
  }]
}

export default (options: Parameters<ReturnType<typeof clientBundle>>[0]): UserConfig[] => {
  const bundle = clientBundle(import.meta.dirname, ['lib/types/index.js'], { hostPhase: true })
  return bundle(options).map(config =>
    config.name?.endsWith('/client') === true
      ? { ...config, plugins: [config.plugins, codeMirrorLazyChunk(config)] }
      : config,
  )
}
