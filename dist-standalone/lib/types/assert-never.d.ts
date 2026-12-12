/**
 * Local exhaustiveness guard for closed discriminated unions without pulling in
 * the full `@deepseek-ai/dsh-util-values` package into the client bundle.
 * @module @deepseek-ai/dsh-course/assert-never
 */
/**
 * Throw at runtime if an exhaustively narrowed discriminated union receives an unexpected value.
 * @param value - statically unreachable discriminant value.
 * @param label - optional union name included in the error message.
 * @returns never returns; always throws.
 */
export declare function assertNever(value: never, label?: string): never;
