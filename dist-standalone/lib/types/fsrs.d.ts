/**
 * Pure FSRS v4.5 (Free Spaced Repetition Scheduler) math and mastery helpers.
 * Zero Node or DOM dependencies so Host storage and Client Learning Hub share
 * identical interval previews and review scheduling calculations.
 * @module @deepseek-ai/dsh-course/fsrs
 */
/** Learner self-rating scale for FSRS reviews: 1=Again, 2=Hard, 3=Good, 4=Easy. */
export type FsrsRating = 1 | 2 | 3 | 4;
/** Lifecycle state of one spaced-repetition card. */
export type FsrsCardState = 'new' | 'learning' | 'review' | 'relearning';
/** Persisted spaced-repetition card scheduled by FSRS v4.5. */
export interface FsrsCard {
    readonly cardId: string;
    readonly front: string;
    readonly back: string;
    readonly reading?: string | undefined;
    readonly tags: readonly string[];
    readonly sourceSessionId?: string | undefined;
    readonly sourceCourseTitle?: string | undefined;
    readonly state: FsrsCardState;
    /** Memory stability in days (time for retrievability to decay to 90%). */
    readonly stability: number;
    /** Intrinsic card difficulty in `[1, 10]`. */
    readonly difficulty: number;
    readonly reps: number;
    readonly lapses: number;
    /** RFC 3339 UTC timestamp when this card is next due for review. */
    readonly dueAt: string;
    /** RFC 3339 UTC timestamp of the most recent review, if reviewed. */
    readonly lastReviewedAt?: string | undefined;
}
/** Input fields for creating a fresh {@link FsrsCard}. */
export interface CreateFsrsCardInput {
    readonly cardId: string;
    readonly front: string;
    readonly back: string;
    readonly reading?: string | undefined;
    readonly tags?: readonly string[] | undefined;
    readonly sourceSessionId?: string | undefined;
    readonly sourceCourseTitle?: string | undefined;
}
/** Outcome of applying one FSRS review rating to a card. */
export interface FsrsReviewOutcome {
    readonly card: FsrsCard;
    /** Scheduled delay until next review in days (fractional for short relearning steps). */
    readonly intervalDays: number;
    /** Estimated recall probability at review time in `[0, 1]`. */
    readonly retrievability: number;
}
/**
 * Compute estimated recall probability `R(t, S)` under the FSRS v4.5 power-law forgetting curve.
 * Returns `1` for newly created cards or non-positive elapsed time, and `0.9` when `elapsedDays === stability`.
 * @param elapsedDays - days since the last review.
 * @param stability - current memory stability in days.
 * @returns retrievability in `(0, 1]`.
 */
export declare function computeFsrsRetrievability(elapsedDays: number, stability: number): number;
/**
 * Compute the next review interval in days targeting {@link TARGET_RETENTION} (`90%`).
 * @param stability - updated memory stability in days.
 * @param targetRetention - target recall probability in `(0.5, 0.99)`.
 * @returns interval in whole days (`>= 1`).
 */
export declare function computeFsrsIntervalDays(stability: number, targetRetention?: number): number;
/**
 * Create a new {@link FsrsCard} ready for immediate first review.
 * @param input - card content and optional source course metadata.
 * @param nowMs - clock epoch milliseconds (defaults to `Date.now()`).
 * @returns initialized card in `'new'` state.
 */
export declare function createFsrsCard(input: CreateFsrsCardInput, nowMs?: number): FsrsCard;
/**
 * Apply one FSRS v4.5 review rating (`1=Again, 2=Hard, 3=Good, 4=Easy`) to a card
 * and compute its updated stability, difficulty, state, and next due timestamp.
 * @param card - current persisted FSRS card.
 * @param rating - learner self-rating.
 * @param nowMs - review timestamp in epoch milliseconds (defaults to `Date.now()`).
 * @returns updated card, interval in days, and retrievability at review time.
 */
export declare function scheduleFsrsReview(card: FsrsCard, rating: FsrsRating, nowMs?: number): FsrsReviewOutcome;
/**
 * Check whether a card's `dueAt` instant is at or before `nowMs`.
 * @param card - flashcard whose `dueAt` timestamp is evaluated.
 * @param nowMs - epoch millisecond reference instant.
 * @returns `true` when `card.dueAt` is invalid or at or before `nowMs`.
 */
export declare function isFsrsCardDue(card: FsrsCard, nowMs?: number): boolean;
/**
 * Classify a mastery score (`0..1`) into a semantic tier for Knowledge Star Map rendering.
 * @param score - normalized mastery score in `0..1`.
 * @returns `'mastered'` (`>= 0.8`), `'learning'` (`>= 0.45`), or `'needs_review'`.
 */
export declare function masteryTierOfScore(score: number): 'mastered' | 'learning' | 'needs_review';
