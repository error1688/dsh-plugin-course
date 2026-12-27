import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, onTestFinished } from 'vitest'

const courseDir = resolve(fileURLToPath(new URL('..', import.meta.url)))
const exportScript = join(courseDir, 'scripts/export-standalone.ts')

describe('export-standalone.ts CLI', () => {
  it('exports a clean standalone bundle with --version, split client chunks, engines.dsh, and zero workspace: leaks', () => {
    const libDir = join(courseDir, 'lib')
    if (!existsSync(join(libDir, 'client.js')) || !existsSync(join(libDir, 'index.js'))) {
      return
    }
    const targetDir = mkdtempSync(join(tmpdir(), 'dsh-course-standalone-test-'))
    onTestFinished(() => { rmSync(targetDir, { recursive: true, force: true }) })

    const stdout = execFileSync(
      process.execPath,
      ['--import', 'tsx/esm', exportScript, targetDir, '--version', '0.3.0-test.1'],
      { cwd: courseDir, encoding: 'utf8' },
    )
    expect(stdout).toContain('@deepseek-ai/dsh-course@0.3.0-test.1')

    const manifestRaw = readFileSync(join(targetDir, 'package.json'), 'utf8')
    expect(manifestRaw).not.toContain('workspace:')
    const cliManifest = JSON.parse(
      readFileSync(resolve(courseDir, '../../../apps/cli/package.json'), 'utf8'),
    ) as { version: string }
    const manifest = JSON.parse(manifestRaw) as {
      name: string
      version: string
      engines: { dsh: string }
      dsh: { manifestVersion?: number }
      files: string[]
      peerDependencies: Record<string, string>
    }
    expect(manifest.name).toBe('@deepseek-ai/dsh-course')
    expect(manifest.version).toBe('0.3.0-test.1')
    expect(manifest.engines.dsh).toBe(`^${cliManifest.version}`)
    expect(manifest.dsh.manifestVersion).toBe(1)
    expect(manifest.peerDependencies['@deepseek-ai/dsh-user-questions']).toBe(`^${cliManifest.version}`)
    expect(manifest.peerDependencies['@deepseek-ai/dsh-util-values']).toBe(`^${cliManifest.version}`)
    expect(manifest.peerDependencies['@deepseek-ai/dsh-scope']).toBeUndefined()

    // Every split client chunk emitted in lib/ is copied and declared in files[]
    const sourceChunks = readdirSync(libDir).filter(name => /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/.test(name))
    for (const chunk of sourceChunks) {
      expect(existsSync(join(targetDir, 'lib', chunk))).toBe(true)
      expect(manifest.files).toContain(`lib/${chunk}`)
    }
  }, 30_000)
})
