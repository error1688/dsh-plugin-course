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
export declare function deterministicPairSwap<T>(items: readonly T[]): readonly T[];
