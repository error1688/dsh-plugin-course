/**
 * Shared deterministic helpers reused across interactive course micro-widgets.
 * @module @deepseek-ai/dsh-course/client/widgets/widget-shared
 */

/**
 * Deterministically swap adjacent item pairs so initial quiz orders never trivially
 * match the canonical answer while staying reproducible across SSR/tests.
 * @param items - source ordered list.
 * @returns new array with adjacent pairs swapped (or the original array when length <= 1).
 */
export function deterministicPairSwap<T>(items: readonly T[]): readonly T[] {
  if (items.length <= 1) return items
  const copy = [...items]
  for (let i = 0; i < copy.length - 1; i += 2) {
    const a = copy[i]
    const b = copy[i + 1]
    if (a !== undefined && b !== undefined) {
      copy[i] = b
      copy[i + 1] = a
    }
  }
  return copy
}
