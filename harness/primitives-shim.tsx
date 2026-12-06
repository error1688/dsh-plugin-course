import type { ReactNode } from 'react'
import { renderTexToReact } from '/workspace/work/deepseek-harness/packages/client/ui-primitives/src/client/markdown/katex.tsx'

/**
 * Harness-only tree-shake shim for `@deepseek-ai/dsh-client-ui-primitives/client`:
 * exposes the real KaTeX `FenceMathBlock` directly without pulling unused Shiki
 * grammar chunks from the full primitives barrel into the single-file HTML bundle.
 */
export function FenceMathBlock({ code }: { code: string }): ReactNode {
  return <>{renderTexToReact(`${code}\n`, true)}</>
}
