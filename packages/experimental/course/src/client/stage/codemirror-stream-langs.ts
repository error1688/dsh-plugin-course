/**
 * Lightweight synchronous CodeMirror 6 `StreamLanguage` tokenizers for common
 * teaching languages beyond JavaScript/TypeScript and Python.
 * Replaces `@codemirror/language-data` (~1.5 MB of legacy modes) so the lazy
 * `CodeMirrorEditor` chunk stays compact while still highlighting SQL, Rust,
 * Go, C/C++, Java, Shell, JSON, HTML/XML, CSS, YAML, and Markdown.
 * @module @deepseek-ai/dsh-course/client/stage/codemirror-stream-langs
 */

import type { Extension } from '@codemirror/state'
import { StreamLanguage, type StreamParser } from '@codemirror/language'

interface WordRuleSpec {
  readonly lineComment?: string | undefined
  readonly blockComment?: boolean | undefined
  readonly hashComment?: boolean | undefined
  readonly caseInsensitive?: boolean | undefined
  readonly keywords: ReadonlySet<string>
  readonly atoms: ReadonlySet<string>
}

interface WordParserState {
  inBlockComment: boolean
}

function createWordStreamParser(spec: WordRuleSpec): StreamParser<WordParserState> {
  return {
    startState: () => ({ inBlockComment: false }),
    token(stream, state) {
      if (state.inBlockComment) {
        if (stream.skipTo('*/')) {
          stream.match('*/')
          state.inBlockComment = false
        } else {
          stream.skipToEnd()
        }
        return 'comment'
      }

      if (stream.eatSpace()) return null

      if (spec.blockComment === true && stream.match('/*')) {
        state.inBlockComment = true
        return 'comment'
      }

      if (spec.lineComment !== undefined && stream.match(spec.lineComment)) {
        stream.skipToEnd()
        return 'comment'
      }

      if (spec.hashComment === true && stream.peek() === '#') {
        stream.skipToEnd()
        return 'comment'
      }

      const ch = stream.peek()
      if (ch === '"' || ch === '\'' || ch === '`') {
        const quote = stream.next()
        while (!stream.eol()) {
          const cur = stream.next()
          if (cur === '\\' && quote !== '`') {
            stream.next()
          } else if (cur === quote) {
            break
          }
        }
        return 'string'
      }

      if (stream.match(/^0x[0-9a-fA-F_]+/) || stream.match(/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/)) {
        return 'number'
      }

      if (stream.match(/^[A-Za-z_$][A-Za-z0-9_$-]*/)) {
        const raw = stream.current()
        const lookup = spec.caseInsensitive === true ? raw.toLowerCase() : raw
        if (spec.keywords.has(lookup)) return 'keyword'
        if (spec.atoms.has(lookup)) return 'atom'
        return 'variableName'
      }

      stream.next()
      return 'punctuation'
    },
  }
}

const SQL_PARSER = createWordStreamParser({
  lineComment: '--',
  blockComment: true,
  caseInsensitive: true,
  keywords: new Set([
    'select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set', 'delete',
    'create', 'table', 'index', 'view', 'drop', 'alter', 'join', 'inner', 'left', 'right',
    'outer', 'on', 'group', 'by', 'order', 'asc', 'desc', 'having', 'limit', 'offset',
    'as', 'and', 'or', 'not', 'in', 'is', 'like', 'between', 'case', 'when', 'then',
    'else', 'end', 'distinct', 'union', 'all', 'with', 'primary', 'key', 'foreign', 'references',
  ]),
  atoms: new Set(['null', 'true', 'false', 'current_timestamp', 'current_date']),
})

const RUST_PARSER = createWordStreamParser({
  lineComment: '//',
  blockComment: true,
  keywords: new Set([
    'fn', 'let', 'mut', 'const', 'pub', 'struct', 'enum', 'impl', 'trait', 'for', 'in',
    'while', 'loop', 'if', 'else', 'match', 'return', 'break', 'continue', 'use', 'mod',
    'crate', 'super', 'where', 'async', 'await', 'move', 'ref', 'type', 'unsafe', 'as', 'dyn',
  ]),
  atoms: new Set(['true', 'false', 'self', 'Self', 'Some', 'None', 'Ok', 'Err']),
})

const GO_PARSER = createWordStreamParser({
  lineComment: '//',
  blockComment: true,
  keywords: new Set([
    'package', 'import', 'func', 'var', 'const', 'type', 'struct', 'interface', 'map', 'chan',
    'if', 'else', 'for', 'range', 'switch', 'case', 'default', 'select', 'return', 'defer',
    'go', 'break', 'continue', 'fallthrough',
  ]),
  atoms: new Set(['true', 'false', 'nil', 'iota']),
})

const C_LIKE_PARSER = createWordStreamParser({
  lineComment: '//',
  blockComment: true,
  hashComment: true,
  keywords: new Set([
    'int', 'long', 'short', 'char', 'float', 'double', 'void', 'bool', 'auto', 'const', 'static',
    'struct', 'class', 'enum', 'union', 'typedef', 'namespace', 'using', 'template', 'typename',
    'public', 'private', 'protected', 'virtual', 'override', 'new', 'delete', 'if', 'else',
    'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue', 'return', 'sizeof',
    'package', 'import', 'extends', 'implements', 'interface', 'final', 'try', 'catch', 'finally', 'throw',
  ]),
  atoms: new Set(['true', 'false', 'null', 'nullptr', 'NULL', 'this', 'super']),
})

const SHELL_PARSER = createWordStreamParser({
  hashComment: true,
  keywords: new Set([
    'if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while', 'until',
    'case', 'esac', 'function', 'local', 'export', 'unset', 'readonly', 'return', 'exit',
    'set', 'shift', 'source', 'echo', 'cd', 'pwd', 'test',
  ]),
  atoms: new Set(['true', 'false']),
})

const JSON_PARSER = createWordStreamParser({
  keywords: new Set(),
  atoms: new Set(['true', 'false', 'null']),
})

const YAML_PARSER = createWordStreamParser({
  hashComment: true,
  keywords: new Set(),
  atoms: new Set(['true', 'false', 'null', 'yes', 'no']),
})

const CSS_PARSER = createWordStreamParser({
  blockComment: true,
  keywords: new Set([
    'important', 'from', 'to', 'and', 'not', 'only', 'screen', 'print', 'media',
    'keyframes', 'import', 'layer', 'supports', 'var', 'calc', 'min', 'max', 'clamp',
  ]),
  atoms: new Set(['none', 'auto', 'inherit', 'initial', 'unset', 'transparent', 'currentColor']),
})

const MARKUP_PARSER: StreamParser<WordParserState> = {
  startState: () => ({ inBlockComment: false }),
  token(stream, state) {
    if (state.inBlockComment) {
      if (stream.skipTo('-->')) {
        stream.match('-->')
        state.inBlockComment = false
      } else {
        stream.skipToEnd()
      }
      return 'comment'
    }
    if (stream.eatSpace()) return null
    if (stream.match('<!--')) {
      state.inBlockComment = true
      return 'comment'
    }
    if (stream.match(/^<\/?[A-Za-z][A-Za-z0-9:_-]*/)) return 'tagName'
    if (stream.match(/^\/?>/)) return 'punctuation'
    if (stream.peek() === '"' || stream.peek() === '\'') {
      const q = stream.next()
      while (!stream.eol() && stream.next() !== q) {
        // Consume quoted attribute string
      }
      return 'string'
    }
    if (stream.match(/^[A-Za-z_:][A-Za-z0-9_.:-]*(?=\s*=)/)) return 'attributeName'
    stream.next()
    return null
  },
}

const MARKDOWN_PARSER: StreamParser<null> = {
  startState: () => null,
  token(stream) {
    if (stream.sol()) {
      if (stream.match(/^#{1,6}\s.*/)) return 'keyword'
      if (stream.match(/^```.*/)) return 'meta'
    }
    if (stream.match(/^`[^`]+`/)) return 'string'
    if (stream.match(/^\*\*[^*]+\*\*/)) return 'keyword'
    if (stream.match(/^\[[^\]]+\]\([^)]+\)/)) return 'link'
    stream.next()
    return null
  },
}

const EXTENSION_BY_LANGUAGE: Readonly<Record<string, () => Extension>> = {
  sql: () => StreamLanguage.define(SQL_PARSER),
  sqlite: () => StreamLanguage.define(SQL_PARSER),
  rust: () => StreamLanguage.define(RUST_PARSER),
  go: () => StreamLanguage.define(GO_PARSER),
  golang: () => StreamLanguage.define(GO_PARSER),
  c: () => StreamLanguage.define(C_LIKE_PARSER),
  cpp: () => StreamLanguage.define(C_LIKE_PARSER),
  'c++': () => StreamLanguage.define(C_LIKE_PARSER),
  java: () => StreamLanguage.define(C_LIKE_PARSER),
  shell: () => StreamLanguage.define(SHELL_PARSER),
  json: () => StreamLanguage.define(JSON_PARSER),
  yaml: () => StreamLanguage.define(YAML_PARSER),
  yml: () => StreamLanguage.define(YAML_PARSER),
  css: () => StreamLanguage.define(CSS_PARSER),
  html: () => StreamLanguage.define(MARKUP_PARSER),
  xml: () => StreamLanguage.define(MARKUP_PARSER),
  svg: () => StreamLanguage.define(MARKUP_PARSER),
  markdown: () => StreamLanguage.define(MARKDOWN_PARSER),
  md: () => StreamLanguage.define(MARKDOWN_PARSER),
}

const FILENAME_EXT_TO_LANG: Readonly<Record<string, string>> = {
  '.sql': 'sql',
  '.rs': 'rust',
  '.go': 'go',
  '.c': 'c',
  '.h': 'c',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.hpp': 'cpp',
  '.java': 'java',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.json': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.css': 'css',
  '.html': 'html',
  '.htm': 'html',
  '.xml': 'xml',
  '.svg': 'svg',
  '.md': 'markdown',
}

/**
 * Resolve a lightweight synchronous `StreamLanguage` extension for a normalized
 * language key or file extension.
 * @param languageKey - normalized lowercase language name.
 * @param filePath - active file path used as extension fallback.
 * @returns CodeMirror extension or `null` when no stream grammar matches.
 */
export function createStreamLanguageExtension(
  languageKey: string,
  filePath: string,
): Extension | null {
  const direct = EXTENSION_BY_LANGUAGE[languageKey]
  if (direct !== undefined) return direct()
  const dot = filePath.lastIndexOf('.')
  if (dot >= 0) {
    const extKey = FILENAME_EXT_TO_LANG[filePath.slice(dot).toLowerCase()]
    if (extKey !== undefined) {
      const factory = EXTENSION_BY_LANGUAGE[extKey]
      if (factory !== undefined) return factory()
    }
  }
  return null
}
