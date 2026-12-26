/**
 * Export `@deepseek-ai/dsh-course` and `@deepseek-ai/dsh-course-bundle` as a single
 * self-contained standalone DSH plugin bundle ready for git-hosted installation
 * (e.g. `dsh plugin add github:<owner>/<repo>#<commit>`).
 *
 * Prebuilt `lib/` artifacts are copied and all build scripts are omitted so pnpm 11
 * does not reject git-hosted installation under `ERR_PNPM_GIT_DEP_PREPARE_NOT_ALLOWED`.
 * All DSH-host-supplied runtime packages are declared as `peerDependencies` with
 * semver ranges derived from the workspace manifests and matched by `engines.dsh`.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

interface PackageManifest {
  name: string
  version: string
  description?: string
  license?: string
  icon?: string
  engines?: Record<string, string>
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  dsh?: {
    bundle?: { patch: string }
    client?: { platform: string; inject: string[] }
  }
}

interface StandaloneOptions {
  targetDir: string
  repo: string
  version: string
}

const DEFAULT_REPO = 'error1688/dsh-plugin-course'

const REQUIRED_LIB_FILES = [
  'index.js',
  'client.js',
  'typert.host.js',
  'typert.host.d.ts',
  'typert.remote-client.js',
  'typert.remote-client.d.ts',
] as const

const CLIENT_CHUNK_FILE_RE = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/

/** Default version of the standalone plugin package, independent of the DSH host version. */
const DEFAULT_STANDALONE_VERSION = '0.2.0'

const SOURCE_MAP_COMMENT_RE = /\r?\n\/\/# sourceMappingURL=[^\r\n]+\s*$/

/** Parse CLI arguments: `<target-dir> [--repo <owner/repo>] [--version <semver>]`. */
function parseArgs(argv: readonly string[]): StandaloneOptions {
  let targetArg: string | undefined
  let repo = DEFAULT_REPO
  let version = DEFAULT_STANDALONE_VERSION

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === undefined) continue
    if (token === '--repo') {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) {
        throw new Error('Missing value after --repo (expected <owner>/<repo>)')
      }
      repo = value
      i += 1
      continue
    }
    if (token === '--version') {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--') || value.trim().length === 0) {
        throw new Error('Missing value after --version (expected semver string)')
      }
      version = value.trim()
      i += 1
      continue
    }
    if (token.startsWith('--')) {
      throw new Error(`Unknown option: ${token}`)
    }
    if (targetArg !== undefined) {
      throw new Error(`Unexpected extra positional argument: ${token}`)
    }
    targetArg = token
  }

  if (targetArg === undefined || targetArg.trim() === '') {
    throw new Error('Usage: export-standalone.ts <target-dir> [--repo <owner/repo>] [--version <semver>]')
  }

  return {
    targetDir: resolve(targetArg),
    repo,
    version,
  }
}

/** Read and parse a JSON package manifest from disk. */
function readManifest(filePath: string): PackageManifest {
  const raw = readFileSync(filePath, 'utf8')
  const parsed: PackageManifest = JSON.parse(raw)
  if (typeof parsed.name !== 'string' || typeof parsed.version !== 'string') {
    throw new Error(`Invalid package manifest at ${filePath}: missing name or version`)
  }
  return parsed
}

/** Convert a workspace or exact dependency specifier to a standalone semver range. */
function resolveStandaloneRange(
  pkgName: string,
  spec: string,
  dshVersion: string,
  vendorVersions: Readonly<Record<string, string>>,
): string {
  if (spec === 'workspace:*') {
    if (pkgName === '@deepseek-ai/dsh' || pkgName.startsWith('@deepseek-ai/dsh-')) {
      return `^${dshVersion}`
    }
    throw new Error(`Unmapped workspace:* dependency: ${pkgName}`)
  }
  if (spec === 'workspace:~') {
    const version = vendorVersions[pkgName]
    if (version !== undefined) return `~${version}`
    if (pkgName === '@deepseek-ai/dsh' || pkgName.startsWith('@deepseek-ai/dsh-')) {
      return `~${dshVersion}`
    }
    throw new Error(`Unmapped workspace:~ dependency: ${pkgName}`)
  }
  if (spec.startsWith('workspace:')) {
    throw new Error(`Unsupported workspace specifier for ${pkgName}: ${spec}`)
  }
  // Widen an exact semver pin (e.g. "4.6.6") to a caret peer range ("^4.6.6").
  if (/^\d+\.\d+\.\d+/.test(spec)) {
    return `^${spec}`
  }
  return spec
}

/** Copy a JavaScript or declaration file while stripping any trailing sourceMappingURL trailer. */
function copyTextArtifact(sourcePath: string, destPath: string): void {
  mkdirSync(dirname(destPath), { recursive: true })
  const content = readFileSync(sourcePath, 'utf8').replace(SOURCE_MAP_COMMENT_RE, '')
  const normalized = content.endsWith('\n') ? content : `${content}\n`
  writeFileSync(destPath, normalized, 'utf8')
}

/** Recursively copy only `.d.ts` files from `sourceDir` to `destDir`, stripping source-map comments. */
function copyDeclarationTree(sourceDir: string, destDir: string): number {
  let count = 0
  for (const entry of readdirSync(sourceDir)) {
    const srcPath = join(sourceDir, entry)
    const dstPath = join(destDir, entry)
    const stat = statSync(srcPath)
    if (stat.isDirectory()) {
      count += copyDeclarationTree(srcPath, dstPath)
    } else if (entry.endsWith('.d.ts')) {
      copyTextArtifact(srcPath, dstPath)
      count += 1
    }
  }
  return count
}

/** Recursively copy every file in `sourceDir` to `destDir`. */
function copyDirectoryAll(sourceDir: string, destDir: string): number {
  let count = 0
  mkdirSync(destDir, { recursive: true })
  for (const entry of readdirSync(sourceDir)) {
    const srcPath = join(sourceDir, entry)
    const dstPath = join(destDir, entry)
    const stat = statSync(srcPath)
    if (stat.isDirectory()) {
      count += copyDirectoryAll(srcPath, dstPath)
    } else {
      copyFileSync(srcPath, dstPath)
      count += 1
    }
  }
  return count
}

/** Render the standalone package README with exact commit-pinned install instructions. */
function buildStandaloneReadme(repo: string, dshRange: string): string {
  return [
    '# @deepseek-ai/dsh-course',
    '',
    'Standalone interactive multi-subject course plugin bundle for DeepSeek Harness (DSH).',
    '',
    'This package combines the course runtime plugin (`@deepseek-ai/dsh-course`), its Web client stage, Learning Hub, pedagogy skills, and Cordis bundle patch (`cordis.patch.yml`) with prebuilt `lib/` artifacts so DSH can install it directly from Git without executing build scripts.',
    '',
    '## Compatibility',
    '',
    `- \`engines.dsh\`: \`${dshRange}\``,
    '- Host services supplied by the running DSH installation via `peerDependencies`: `@deepseek-ai/cordis`, `@deepseek-ai/dsh-*`, `@deepseek-ai/dsh-text-to-speech`, `@deepseek-ai/dsh-text-to-speech-deepseek`, `@deepseek-ai/schemastery`, and `zod`.',
    '',
    '## Install or update in DSH',
    '',
    'Pin a full 40-character commit SHA (DSH 0.4+ in-app Git updates require moving between commit-pinned Git specs, because Git repositories do not expose a registry version list):',
    '',
    '```sh',
    `dsh plugin --profile web add "github:${repo}#<40-char-commit>&path:dist-standalone"`,
    '```',
    '',
    'Or install a release tag (to upgrade a tag install later, remove and re-add with the newer tag or commit SHA):',
    '',
    '```sh',
    `dsh plugin --profile web add "github:${repo}#<tag>&path:dist-standalone"`,
    '```',
    '',
    '## Manage, remove, and clean up learner data',
    '',
    '```sh',
    'dsh plugin --profile web list',
    'dsh plugin --profile web remove @deepseek-ai/dsh-course',
    '```',
    '',
    'Before or after removing the plugin, clear persisted learner data from **Learning Hub -> Profile -> Clear learning brain** (which also cancels plugin-managed review schedules), or manually delete `<DSH_HOME>/storages/course_brain` and check **Schedules** for any remaining review tasks.',
    '',
  ].join('\n')
}

function main(): void {
  const { targetDir, repo, version } = parseArgs(process.argv.slice(2))

  const scriptDir = dirname(fileURLToPath(import.meta.url))
  const courseDir = resolve(scriptDir, '..')
  const repoRoot = resolve(courseDir, '../../..')
  const bundleDir = resolve(repoRoot, 'packages/experimental/course-bundle')
  const cliManifestPath = resolve(repoRoot, 'apps/cli/package.json')

  // Guard against writing into the source packages themselves.
  for (const protectedDir of [courseDir, bundleDir]) {
    const rel = relative(protectedDir, targetDir)
    if (rel === '' || (!rel.startsWith('..') && rel !== '..')) {
      throw new Error(`Refusing to export inside source package directory: ${targetDir}`)
    }
  }

  // Verify required prebuilt artifacts exist before modifying targetDir.
  const courseLibDir = join(courseDir, 'lib')
  const missingArtifacts: string[] = []
  for (const file of REQUIRED_LIB_FILES) {
    if (!existsSync(join(courseLibDir, file))) {
      missingArtifacts.push(`lib/${file}`)
    }
  }
  const courseTypesDir = join(courseLibDir, 'types')
  if (!existsSync(join(courseTypesDir, 'index.d.ts')) || !existsSync(join(courseTypesDir, 'client/index.d.ts'))) {
    missingArtifacts.push('lib/types/**/*.d.ts')
  }
  if (missingArtifacts.length > 0) {
    throw new Error(
      `Missing prebuilt artifacts in ${courseDir}: ${missingArtifacts.join(', ')}. `
      + 'Run `pnpm --filter @deepseek-ai/dsh-course run bundle` and build declarations first.',
    )
  }

  const cliManifest = readManifest(cliManifestPath)
  const courseManifest = readManifest(join(courseDir, 'package.json'))
  const bundleManifest = readManifest(join(bundleDir, 'package.json'))
  const cordisManifest = readManifest(resolve(repoRoot, 'vendor/cordis/package.json'))
  const schemasteryManifest = readManifest(resolve(repoRoot, 'vendor/schemastery/package.json'))

  const dshVersion = cliManifest.version
  const dshRange = `^${dshVersion}`
  const nodeEngine = cliManifest.engines?.node ?? '^24.22.3 || >=26.13.1'
  const vendorVersions: Record<string, string> = {
    '@deepseek-ai/cordis': cordisManifest.version,
    '@deepseek-ai/schemastery': schemasteryManifest.version,
  }

  // Merge runtime peers from both packages into peerDependencies (excluding self).
  // DSH profiles set autoInstallPeers: false and resolve host-supplied packages
  // from the running DSH installation via app-boot runtime resolution.
  const mergedSpecs = new Map<string, string>()
  const sources: ReadonlyArray<Record<string, string> | undefined> = [
    courseManifest.peerDependencies,
    courseManifest.dependencies,
    bundleManifest.peerDependencies,
    bundleManifest.dependencies,
  ]
  for (const table of sources) {
    if (table === undefined) continue
    for (const [name, spec] of Object.entries(table)) {
      if (name === courseManifest.name) continue
      const resolved = resolveStandaloneRange(name, spec, dshVersion, vendorVersions)
      const existing = mergedSpecs.get(name)
      if (existing !== undefined && existing !== resolved) {
        throw new Error(`Conflicting resolved version for ${name}: ${existing} vs ${resolved}`)
      }
      mergedSpecs.set(name, resolved)
    }
  }

  const sortedPeers: Record<string, string> = {}
  for (const name of [...mergedSpecs.keys()].sort()) {
    const spec = mergedSpecs.get(name)
    if (spec !== undefined) {
      sortedPeers[name] = spec
    }
  }

  const clientChunkFiles = readdirSync(courseLibDir)
    .filter(name => CLIENT_CHUNK_FILE_RE.test(name))
    .sort()
  const standaloneManifest = {
    name: courseManifest.name,
    version,
    description: bundleManifest.description ?? courseManifest.description,
    license: courseManifest.license ?? 'MIT',
    icon: bundleManifest.icon ?? './icon.svg',
    repository: {
      type: 'git',
      url: `git+https://github.com/${repo}.git`,
    },
    type: 'module',
    main: 'lib/index.js',
    types: 'lib/types/index.d.ts',
    engines: {
      dsh: dshRange,
      node: nodeEngine,
    },
    exports: {
      '.': {
        types: './lib/types/index.d.ts',
        default: './lib/index.js',
      },
      './client': {
        types: './lib/types/client/index.d.ts',
        default: './lib/client.js',
      },
      './remote': {
        types: './lib/typert.remote-client.d.ts',
        default: './lib/typert.remote-client.js',
      },
      './typert': {
        types: './lib/typert.host.d.ts',
        default: './lib/typert.host.js',
      },
      './types': {
        types: './lib/types/types.d.ts',
      },
      './cordis.patch.yml': './cordis.patch.yml',
      './locale/*.json': './locale/*.json',
      './package.json': './package.json',
    },
    files: [
      'icon.svg',
      'cordis.patch.yml',
      'locale/*.json',
      'docs',
      'skills',
      'lib/index.js',
      'lib/client.js',
      ...clientChunkFiles.map(file => `lib/${file}`),
      'lib/typert.host.js',
      'lib/typert.host.d.ts',
      'lib/typert.remote-client.js',
      'lib/typert.remote-client.d.ts',
      'lib/types/**/*.d.ts',
    ],
    dsh: {
      manifestVersion: 1,
      bundle: bundleManifest.dsh?.bundle ?? { patch: './cordis.patch.yml' },
      ...(courseManifest.dsh?.client === undefined ? {} : { client: courseManifest.dsh.client }),
    },
    peerDependencies: sortedPeers,
  }

  const manifestText = `${JSON.stringify(standaloneManifest, null, 2)}\n`
  if (manifestText.includes('workspace:')) {
    throw new Error('Generated standalone package.json still contains a workspace: specifier')
  }

  // Recreate targetDir cleanly so deleted/stale files never leak into the export.
  rmSync(targetDir, { recursive: true, force: true })
  mkdirSync(targetDir, { recursive: true })

  writeFileSync(join(targetDir, 'package.json'), manifestText, 'utf8')
  writeFileSync(join(targetDir, 'README.md'), buildStandaloneReadme(repo, dshRange), 'utf8')

  copyFileSync(join(bundleDir, 'cordis.patch.yml'), join(targetDir, 'cordis.patch.yml'))
  copyFileSync(join(bundleDir, 'icon.svg'), join(targetDir, 'icon.svg'))
  const localeCount = copyDirectoryAll(join(bundleDir, 'locale'), join(targetDir, 'locale'))
  const docsCount = copyDirectoryAll(join(bundleDir, 'docs'), join(targetDir, 'docs'))
  const skillsCount = copyDirectoryAll(join(courseDir, 'skills'), join(targetDir, 'skills'))

  for (const file of [...REQUIRED_LIB_FILES, ...clientChunkFiles]) {
    copyTextArtifact(join(courseLibDir, file), join(targetDir, 'lib', file))
  }
  const dtsCount = copyDeclarationTree(courseTypesDir, join(targetDir, 'lib/types'))

  console.log(
    `Exported standalone ${standaloneManifest.name}@${standaloneManifest.version} `
    + `(engines.dsh=${dshRange}, peers=${String(Object.keys(sortedPeers).length)}, `
    + `lib=${String(REQUIRED_LIB_FILES.length + clientChunkFiles.length)}, chunks=${String(clientChunkFiles.length)}, dts=${String(dtsCount)}, `
    + `locale=${String(localeCount)}, docs=${String(docsCount)}, skills=${String(skillsCount)}) `
    + `-> ${targetDir}`,
  )
}

main()
