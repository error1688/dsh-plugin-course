#!/usr/bin/env node
/**
 * Resolve release notes markdown for a given Git tag (e.g. `v0.3.1`).
 *
 * Resolution order:
 * 1. `docs/releases/<tag>.md` if present.
 * 2. Matching `## [<version>]` section extracted from `CHANGELOG.md`.
 *
 * Exits with code 0 and prints markdown to stdout when found, or exits with code 2
 * when neither source has notes for the tag (allowing callers to fall back to
 * `gh release create --generate-notes`).
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptDir, '..')

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function extractFromChangelog(changelogPath, version) {
  if (!existsSync(changelogPath)) return null
  const content = readFileSync(changelogPath, 'utf8')
  const headingRe = new RegExp(`^## \\[${escapeRegExp(version)}\\][^\\n]*\\n`, 'm')
  const match = headingRe.exec(content)
  if (!match) return null

  const start = match.index + match[0].length
  const rest = content.slice(start)
  const nextSectionRe = /^(?:## \[|\[[^\]]+\]:\s+https?:\/\/)/m
  const nextMatch = nextSectionRe.exec(rest)
  const body = (nextMatch ? rest.slice(0, nextMatch.index) : rest).trim()
  if (!body) return null
  return `# dsh-plugin-course v${version}\n\n${body}\n`
}

function main() {
  const tag = process.argv[2]?.trim()
  if (!tag) {
    console.error('Usage: node scripts/extract-release-notes.mjs <tag>')
    process.exit(1)
  }

  const releaseNotePath = join(repoRoot, 'docs/releases', `${tag}.md`)
  if (existsSync(releaseNotePath)) {
    process.stdout.write(readFileSync(releaseNotePath, 'utf8'))
    return
  }

  const version = tag.startsWith('v') ? tag.slice(1) : tag
  const fromChangelog = extractFromChangelog(join(repoRoot, 'CHANGELOG.md'), version)
  if (fromChangelog !== null) {
    process.stdout.write(fromChangelog)
    return
  }

  process.exit(2)
}

main()
