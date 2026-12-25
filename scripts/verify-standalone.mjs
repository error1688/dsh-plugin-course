#!/usr/bin/env node
/**
 * Self-contained repository and standalone-bundle integrity verifier for
 * `dsh-plugin-course` (`@deepseek-ai/dsh-course`).
 *
 * Runs with zero third-party dependencies on Node 22+ / 24+:
 *   node scripts/verify-standalone.mjs [--standalone-dir <path>]
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const EXPECTED_LOCALES = ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh']
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const CLIENT_CHUNK_RE = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/
const SOURCE_MAP_COMMENT_RE = /\/\/# sourceMappingURL=/

const scriptDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptDir, '..')

function parseArgs(argv) {
  let standaloneDir = join(repoRoot, 'dist-standalone')
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--standalone-dir') {
      const next = argv[i + 1]
      if (!next || next.startsWith('--')) {
        throw new Error('Missing path after --standalone-dir')
      }
      standaloneDir = resolve(next)
      i += 1
      continue
    }
    throw new Error(`Unknown argument: ${token}`)
  }
  return { standaloneDir }
}

const failures = []
const checks = []

function pass(message) {
  checks.push(message)
}

function fail(message) {
  failures.push(message)
}

function assert(condition, passMessage, failMessage) {
  if (condition) {
    pass(passMessage)
  } else {
    fail(failMessage)
  }
}

function listFilesRecursive(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full))
    } else {
      out.push(full)
    }
  }
  return out.sort()
}

function verifyExactFileMatch(pathA, pathB, label) {
  if (!existsSync(pathA)) {
    fail(`${label}: missing ${pathA}`)
    return
  }
  if (!existsSync(pathB)) {
    fail(`${label}: missing ${pathB}`)
    return
  }
  const bufA = readFileSync(pathA)
  const bufB = readFileSync(pathB)
  if (bufA.equals(bufB)) {
    pass(`${label} matches source`)
  } else {
    fail(`${label} drifted between ${pathA} and ${pathB}`)
  }
}

function verifyExactDirMatch(dirA, dirB, label) {
  if (!existsSync(dirA) || !existsSync(dirB)) {
    fail(`${label}: missing directory (${dirA} or ${dirB})`)
    return
  }
  const filesA = listFilesRecursive(dirA).map(p => relative(dirA, p))
  const filesB = listFilesRecursive(dirB).map(p => relative(dirB, p))
  if (JSON.stringify(filesA) !== JSON.stringify(filesB)) {
    fail(`${label}: file list mismatch (${filesA.join(', ')} vs ${filesB.join(', ')})`)
    return
  }
  let ok = true
  for (const rel of filesA) {
    const a = readFileSync(join(dirA, rel))
    const b = readFileSync(join(dirB, rel))
    if (!a.equals(b)) {
      fail(`${label}: content mismatch in ${rel}`)
      ok = false
    }
  }
  if (ok) {
    pass(`${label} matches source (${filesA.length} files)`)
  }
}

function verifyRepoMetadata(standaloneVersion) {
  // 1. Root LICENSE
  const licensePath = join(repoRoot, 'LICENSE')
  if (!existsSync(licensePath)) {
    fail('Root LICENSE file is missing')
  } else {
    const text = readFileSync(licensePath, 'utf8')
    assert(
      text.includes('MIT License') && text.includes('Permission is hereby granted, free of charge'),
      'Root LICENSE is a valid MIT license',
      'Root LICENSE does not contain expected MIT License text',
    )
  }

  // 2. Root CHANGELOG.md
  const changelogPath = join(repoRoot, 'CHANGELOG.md')
  if (!existsSync(changelogPath)) {
    fail('Root CHANGELOG.md is missing')
  } else {
    const changelog = readFileSync(changelogPath, 'utf8')
    const versionHeading = `## [${standaloneVersion}]`
    assert(
      changelog.includes(versionHeading),
      `CHANGELOG.md documents current version ${standaloneVersion}`,
      `CHANGELOG.md is missing section "${versionHeading}"`,
    )
  }

  // 3. Release notes for current version (including prereleases)
  const releaseNotePath = join(repoRoot, 'docs/releases', `v${standaloneVersion}.md`)
  if (!existsSync(releaseNotePath)) {
    fail(`Release notes missing: docs/releases/v${standaloneVersion}.md`)
  } else {
    const note = readFileSync(releaseNotePath, 'utf8')
    assert(
      note.includes(`v${standaloneVersion}`),
      `docs/releases/v${standaloneVersion}.md present and references v${standaloneVersion}`,
      `docs/releases/v${standaloneVersion}.md does not mention v${standaloneVersion}`,
    )
  }

  // 4. DSH integration patch
  const patchesDir = join(repoRoot, 'repo-patches')
  const requestedDshRef = process.env.DSH_REF?.trim()
  if (requestedDshRef) {
    const patchPath = join(patchesDir, `deepseek-harness-${requestedDshRef}.patch`)
    if (!existsSync(patchPath)) {
      fail(`Missing repo-patches/deepseek-harness-${requestedDshRef}.patch`)
    } else {
      const patch = readFileSync(patchPath, 'utf8')
      assert(
        patch.startsWith('diff --git ') && patch.length > 0,
        `DSH integration patch (deepseek-harness-${requestedDshRef}.patch) exists and has valid git diff header`,
        `DSH integration patch (deepseek-harness-${requestedDshRef}.patch) is empty or malformed`,
      )
    }
  } else if (!existsSync(patchesDir)) {
    fail('Missing repo-patches directory')
  } else {
    const patches = readdirSync(patchesDir)
      .filter(name => /^deepseek-harness-.+\.patch$/.test(name))
      .sort()
    if (patches.length !== 1) {
      fail(`Expected exactly 1 deepseek-harness-*.patch file in repo-patches/, found ${patches.length}: ${patches.join(', ')}`)
    } else {
      const patchName = patches[0]
      const patch = readFileSync(join(patchesDir, patchName), 'utf8')
      assert(
        patch.startsWith('diff --git ') && patch.length > 0,
        `DSH integration patch (${patchName}) exists and has valid git diff header`,
        `DSH integration patch (${patchName}) is empty or malformed`,
      )
    }
  }

  // 5. All strict JSON files in repo parse cleanly
  const jsonFiles = []
  const walkJson = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walkJson(full)
      } else if (entry.name.endsWith('.json')) {
        jsonFiles.push(full)
      }
    }
  }
  walkJson(repoRoot)
  let jsonErrors = 0
  for (const file of jsonFiles) {
    try {
      JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      fail(`Invalid JSON in ${relative(repoRoot, file)}: ${String(error)}`)
      jsonErrors += 1
    }
  }
  if (jsonErrors === 0) {
    pass(`All ${jsonFiles.length} repository JSON files parse cleanly`)
  }
}

function verifyStandaloneDir(standaloneDir) {
  const manifestPath = join(standaloneDir, 'package.json')
  if (!existsSync(manifestPath)) {
    fail(`Missing standalone package.json at ${manifestPath}`)
    return null
  }

  const rawManifest = readFileSync(manifestPath, 'utf8')
  let manifest
  try {
    manifest = JSON.parse(rawManifest)
  } catch (error) {
    fail(`Invalid JSON in ${manifestPath}: ${String(error)}`)
    return null
  }

  assert(
    manifest.name === '@deepseek-ai/dsh-course',
    'Standalone package name is @deepseek-ai/dsh-course',
    `Unexpected standalone package name: ${String(manifest.name)}`,
  )
  assert(
    typeof manifest.version === 'string' && SEMVER_RE.test(manifest.version),
    `Standalone version is valid semver (${manifest.version})`,
    `Invalid standalone version: ${String(manifest.version)}`,
  )
  assert(
    manifest.license === 'MIT',
    'Standalone package.json declares MIT license',
    `Unexpected standalone license: ${String(manifest.license)}`,
  )
  assert(
    !rawManifest.includes('workspace:'),
    'Standalone package.json has zero workspace: specifiers',
    'Standalone package.json contains a forbidden workspace: specifier',
  )
  assert(
    manifest.scripts === undefined || Object.keys(manifest.scripts).length === 0,
    'Standalone package.json omits build/prepare scripts (pnpm 11 git-dep safe)',
    'Standalone package.json must not declare scripts (pnpm 11 rejects git-dep prepare scripts)',
  )
  assert(
    typeof manifest.engines?.dsh === 'string' && manifest.engines.dsh.length > 0
      && typeof manifest.engines?.node === 'string' && manifest.engines.node.length > 0,
    `Standalone engines declared (dsh=${manifest.engines?.dsh}, node=${manifest.engines?.node})`,
    'Standalone package.json is missing engines.dsh or engines.node',
  )
  assert(
    manifest.dsh?.bundle?.patch === './cordis.patch.yml'
      && manifest.dsh?.client?.platform === 'web'
      && Array.isArray(manifest.dsh?.client?.inject)
      && manifest.dsh.client.inject.length > 0,
    'Standalone dsh bundle & web client metadata present',
    'Standalone package.json is missing required dsh.bundle or dsh.client metadata',
  )
  assert(
    manifest.peerDependencies && Object.keys(manifest.peerDependencies).length > 0,
    `Standalone peerDependencies declared (${Object.keys(manifest.peerDependencies ?? {}).length} entries)`,
    'Standalone package.json is missing peerDependencies',
  )
  if (manifest.peerDependencies && typeof manifest.engines?.dsh === 'string') {
    const mismatchedDshPeers = Object.entries(manifest.peerDependencies)
      .filter(([name, spec]) => name.startsWith('@deepseek-ai/dsh-') && spec !== manifest.engines.dsh)
      .map(([name, spec]) => `${name}=${spec}`)
    assert(
      mismatchedDshPeers.length === 0,
      `All @deepseek-ai/dsh-* peerDependencies match engines.dsh (${manifest.engines.dsh})`,
      `Mismatched @deepseek-ai/dsh-* peerDependencies (expected ${manifest.engines.dsh}): ${mismatchedDshPeers.join(', ')}`,
    )
  }

  // Verify every concrete file referenced in manifest fields exists
  const expectedPaths = new Set()
  for (const field of ['main', 'types', 'icon']) {
    if (typeof manifest[field] === 'string') {
      expectedPaths.add(manifest[field])
    }
  }
  if (typeof manifest.dsh?.bundle?.patch === 'string') {
    expectedPaths.add(manifest.dsh.bundle.patch)
  }
  if (manifest.exports && typeof manifest.exports === 'object') {
    for (const target of Object.values(manifest.exports)) {
      if (typeof target === 'string' && !target.includes('*')) {
        expectedPaths.add(target)
      } else if (target && typeof target === 'object') {
        for (const subTarget of Object.values(target)) {
          if (typeof subTarget === 'string' && !subTarget.includes('*')) {
            expectedPaths.add(subTarget)
          }
        }
      }
    }
  }
  if (Array.isArray(manifest.files)) {
    for (const entry of manifest.files) {
      if (typeof entry === 'string' && !entry.includes('*')) {
        expectedPaths.add(entry)
      }
    }
  }

  let missingCount = 0
  for (const relPath of expectedPaths) {
    const resolved = join(standaloneDir, relPath)
    if (!existsSync(resolved)) {
      fail(`Standalone manifest references missing path: ${relPath}`)
      missingCount += 1
    }
  }
  if (missingCount === 0) {
    pass(`All ${expectedPaths.size} concrete paths declared in standalone manifest exist`)
  }

  // Verify split client chunks are declared in files[]
  const libDir = join(standaloneDir, 'lib')
  if (!existsSync(libDir)) {
    fail('Missing dist-standalone/lib directory')
  } else {
    const chunks = readdirSync(libDir).filter(name => CLIENT_CHUNK_RE.test(name)).sort()
    const declaredFiles = new Set(Array.isArray(manifest.files) ? manifest.files : [])
    const undeclaredChunks = chunks.filter(chunk => !declaredFiles.has(`lib/${chunk}`))
    assert(
      undeclaredChunks.length === 0,
      `All ${chunks.length} split client chunk(s) declared in package.json files[]`,
      `Undeclared client chunk(s) in lib/: ${undeclaredChunks.join(', ')}`,
    )

    // Syntax-check all .js artifacts and verify no dangling sourceMappingURL trailers
    const libFiles = listFilesRecursive(libDir)
    let jsCount = 0
    let textCount = 0
    let syntaxFailed = false
    let sourceMapFailed = false
    for (const file of libFiles) {
      if (file.endsWith('.js') || file.endsWith('.d.ts')) {
        textCount += 1
        const content = readFileSync(file, 'utf8')
        if (SOURCE_MAP_COMMENT_RE.test(content)) {
          fail(`Dangling sourceMappingURL comment found in ${relative(standaloneDir, file)}`)
          sourceMapFailed = true
        }
      }
      if (file.endsWith('.js')) {
        jsCount += 1
        try {
          execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' })
        } catch (error) {
          fail(`JS syntax check failed for ${relative(standaloneDir, file)}: ${String(error)}`)
          syntaxFailed = true
        }
      }
    }
    if (!syntaxFailed) {
      pass(`All ${jsCount} standalone JS artifact(s) pass node --check`)
    }
    if (!sourceMapFailed) {
      pass(`All ${textCount} standalone JS/d.ts artifacts are free of sourceMappingURL trailers`)
    }
  }

  // Verify sync between source packages and standalone package
  const courseDir = join(repoRoot, 'packages/experimental/course')
  const bundleDir = join(repoRoot, 'packages/experimental/course-bundle')

  verifyExactFileMatch(
    join(standaloneDir, 'cordis.patch.yml'),
    join(bundleDir, 'cordis.patch.yml'),
    'cordis.patch.yml',
  )
  verifyExactFileMatch(
    join(standaloneDir, 'icon.svg'),
    join(bundleDir, 'icon.svg'),
    'icon.svg',
  )
  verifyExactDirMatch(join(standaloneDir, 'skills'), join(courseDir, 'skills'), 'skills/')
  verifyExactDirMatch(join(standaloneDir, 'docs'), join(bundleDir, 'docs'), 'docs/')
  verifyExactDirMatch(join(standaloneDir, 'locale'), join(bundleDir, 'locale'), 'locale/')

  // Verify all 8 locales exist in course, course-bundle, and standalone
  const localeDirs = [
    ['packages/experimental/course/locale', join(courseDir, 'locale')],
    ['packages/experimental/course-bundle/locale', join(bundleDir, 'locale')],
    ['standalone/locale', join(standaloneDir, 'locale')],
  ]
  for (const [label, dir] of localeDirs) {
    const missing = EXPECTED_LOCALES.filter(loc => !existsSync(join(dir, `${loc}.json`)))
    assert(
      missing.length === 0,
      `${label} contains all ${EXPECTED_LOCALES.length} locales`,
      `${label} is missing locales: ${missing.join(', ')}`,
    )
    for (const loc of EXPECTED_LOCALES) {
      const file = join(dir, `${loc}.json`)
      if (existsSync(file) && statSync(file).size === 0) {
        fail(`${label}/${loc}.json is empty`)
      }
    }
  }

  return typeof manifest.version === 'string' ? manifest.version : null
}

function main() {
  const { standaloneDir } = parseArgs(process.argv.slice(2))
  const version = verifyStandaloneDir(standaloneDir)
  if (version !== null) {
    verifyRepoMetadata(version)
  }

  for (const line of checks) {
    console.log(`PASS: ${line}`)
  }
  if (failures.length > 0) {
    for (const line of failures) {
      console.error(`FAIL: ${line}`)
    }
    console.error(`\nVerification failed with ${failures.length} error(s).`)
    process.exit(1)
  }
  console.log(`\nAll ${checks.length} standalone & repository checks passed.`)
}

main()
