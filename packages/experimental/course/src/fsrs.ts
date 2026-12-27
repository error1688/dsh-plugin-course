/**
 * Pure FSRS v4.5 (Free Spaced Repetition Scheduler) math and mastery helpers.
 * Zero Node or DOM dependencies so Host storage and Client Learning Hub share
 * identical interval previews and review scheduling calculations.
 * @module @deepseek-ai/dsh-course/fsrs
 */

/** Learner self-rating scale for FSRS reviews: 1=Again, 2=Hard, 3=Good, 4=Easy. */
export type FsrsRating = 1 | 2 | 3 | 4

/** Lifecycle state of one spaced-repetition card. */
export type FsrsCardState = 'new' | 'learning' | 'review' | 'relearning'

/** Persisted spaced-repetition card scheduled by FSRS v4.5. */
export interface FsrsCard {
  readonly cardId: string
  readonly front: string
  readonly back: string
  readonly reading?: string | undefined
  readonly tags: readonly string[]
  readonly sourceSessionId?: string | undefined
  readonly sourceCourseTitle?: string | undefined
  readonly state: FsrsCardState
  /** Memory stability in days (time for retrievability to decay to 90%). */
  readonly stability: number
  /** Intrinsic card difficulty in `[1, 10]`. */
  readonly difficulty: number
  readonly reps: number
  readonly lapses: number
  /** RFC 3339 UTC timestamp when this card is next due for review. */
  readonly dueAt: string
  /** RFC 3339 UTC timestamp of the most recent review, if reviewed. */
  readonly lastReviewedAt?: string | undefined
}

/** Input fields for creating a fresh {@link FsrsCard}. */
export interface CreateFsrsCardInput {
  readonly cardId: string
  readonly front: string
  readonly back: string
  readonly reading?: string | undefined
  readonly tags?: readonly string[] | undefined
  readonly sourceSessionId?: string | undefined
  readonly sourceCourseTitle?: string | undefined
}

/** Outcome of applying one FSRS review rating to a card. */
export interface FsrsReviewOutcome {
  readonly card: FsrsCard
  /** Scheduled delay until next review in days (fractional for short relearning steps). */
  readonly intervalDays: number
  /** Estimated recall probability at review time in `[0, 1]`. */
  readonly retrievability: number
}

const MS_PER_DAY = 86_400_000
const RELEARN_MINUTES = 10
const TARGET_RETENTION = 0.9

/** FSRS v4.5 default initial stabilities (in days) for ratings 1..4. */
const INITIAL_STABILITY: Readonly<Record<FsrsRating, number>> = {
  1: 0.4,
  2: 1.2,
  3: 3.1,
  4: 7.5,
}

/** FSRS v4.5 default initial difficulties for ratings 1..4. */
const INITIAL_DIFFICULTY: Readonly<Record<FsrsRating, number>> = {
  1: 7.2,
  2: 6.1,
  3: 5.0,
  4: 3.4,
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * Compute estimated recall probability `R(t, S)` under the FSRS v4.5 power-law forgetting curve.
 * Returns `1` for newly created cards or non-positive elapsed time, and `0.9` when `elapsedDays === stability`.
 * @param elapsedDays - days since the last review.
 * @param stability - current memory stability in days.
 * @returns retrievability in `(0, 1]`.
 */
export function computeFsrsRetrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0 || elapsedDays <= 0) return 1
  // FSRS v4.5 forgetting curve: (1 + (19/81) * t / S)^(-0.5) => exactly 0.9 at t = S
  const factor = 19 / 81
  return clamp(Math.pow(1 + (factor * elapsedDays) / stability, -0.5), 0.01, 1)
}

/**
 * Compute the next review interval in days targeting {@link TARGET_RETENTION} (`90%`).
 * @param stability - updated memory stability in days.
 * @param targetRetention - target recall probability in `(0.5, 0.99)`.
 * @returns interval in whole days (`>= 1`).
 */
export function computeFsrsIntervalDays(
  stability: number,
  targetRetention: number = TARGET_RETENTION,
): number {
  if (stability <= 0) return 1
  const factor = 19 / 81
  const raw = (stability / factor) * (Math.pow(targetRetention, -2) - 1)
  return Math.max(1, Math.min(3650, Math.round(raw)))
}

/**
 * Create a new {@link FsrsCard} ready for immediate first review.
 * @param input - card content and optional source course metadata.
 * @param nowMs - clock epoch milliseconds (defaults to `Date.now()`).
 * @returns initialized card in `'new'` state.
 */
export function createFsrsCard(input: CreateFsrsCardInput, nowMs: number = Date.now()): FsrsCard {
  const reading = input.reading?.trim()
  return {
    cardId: input.cardId.trim(),
    front: input.front.trim(),
    back: input.back.trim(),
    ...(reading === undefined || reading.length === 0 ? {} : { reading }),
    tags: input.tags === undefined ? ['course'] : [...new Set(input.tags.filter(t => t.trim().length > 0))],
    ...(input.sourceSessionId === undefined ? {} : { sourceSessionId: input.sourceSessionId }),
    ...(input.sourceCourseTitle === undefined ? {} : { sourceCourseTitle: input.sourceCourseTitle }),
    state: 'new',
    stability: 0,
    difficulty: 5,
    reps: 0,
    lapses: 0,
    dueAt: new Date(nowMs).toISOString(),
  }
}

/**
 * Apply one FSRS v4.5 review rating (`1=Again, 2=Hard, 3=Good, 4=Easy`) to a card
 * and compute its updated stability, difficulty, state, and next due timestamp.
 * @param card - current persisted FSRS card.
 * @param rating - learner self-rating.
 * @param nowMs - review timestamp in epoch milliseconds (defaults to `Date.now()`).
 * @returns updated card, interval in days, and retrievability at review time.
 */
export function scheduleFsrsReview(
  card: FsrsCard,
  rating: FsrsRating,
  nowMs: number = Date.now(),
): FsrsReviewOutcome {
  const lastMs = card.lastReviewedAt === undefined ? nowMs : Date.parse(card.lastReviewedAt)
  const elapsedDays = Number.isFinite(lastMs) ? Math.max(0, (nowMs - lastMs) / MS_PER_DAY) : 0
  const retrievability = card.state === 'new'
    ? 1
    : computeFsrsRetrievability(elapsedDays, Math.max(0.1, card.stability))

  let nextStability: number
  let nextDifficulty: number
  let nextState: FsrsCardState
  let intervalDays: number
  let nextLapses = card.lapses

  if (card.state === 'new' || card.stability <= 0) {
    nextStability = INITIAL_STABILITY[rating]
    nextDifficulty = INITIAL_DIFFICULTY[rating]
    if (rating === 1) {
      nextState = 'learning'
      nextLapses += 1
      intervalDays = RELEARN_MINUTES / (24 * 60)
    } else {
      nextState = 'review'
      intervalDays = Math.max(1, Math.round(nextStability))
    }
  } else {
    // Difficulty update with mean reversion toward 5.0
    const deltaD = -(rating - 3) * 0.72
    const meanReverted = 0.08 * (5.0 - card.difficulty) + card.difficulty + deltaD
    nextDifficulty = round2(clamp(meanReverted, 1, 10))

    if (rating === 1) {
      // Lapse: drop stability smoothly based on difficulty & prior retrievability
      nextLapses += 1
      nextState = 'relearning'
      const forgottenS = 0.28
        * Math.pow(nextDifficulty, -0.25)
        * Math.pow(Math.max(1, card.stability), 0.35)
        * Math.exp(0.6 * (1 - retrievability))
      nextStability = round2(clamp(forgottenS, 0.25, Math.max(0.5, card.stability * 0.6)))
      intervalDays = RELEARN_MINUTES / (24 * 60)
    } else {
      // Successful recall: FSRS growth factor scales with difficulty, stability, and forgetting gap
      const hardPenalty = rating === 2 ? 0.65 : 1
      const easyBonus = rating === 4 ? 1.35 : 1
      const growth = 1
        + 1.9
        * (11 - nextDifficulty)
        * Math.pow(Math.max(0.5, card.stability), -0.18)
        * (Math.exp(1.1 * (1 - retrievability)) - 1 + 0.18)
        * hardPenalty
        * easyBonus
      nextStability = round2(clamp(card.stability * Math.max(1.05, growth), 0.5, 3650))
      nextState = 'review'
      intervalDays = computeFsrsIntervalDays(nextStability)
    }
  }

  const dueMs = rating === 1
    ? nowMs + RELEARN_MINUTES * 60_000
    : nowMs + Math.round(intervalDays * MS_PER_DAY)

  const updated: FsrsCard = {
    ...card,
    state: nextState,
    stability: nextStability,
    difficulty: nextDifficulty,
    reps: card.reps + 1,
    lapses: nextLapses,
    dueAt: new Date(dueMs).toISOString(),
    lastReviewedAt: new Date(nowMs).toISOString(),
  }

  return {
    card: updated,
    intervalDays: round2(intervalDays),
    retrievability: round2(retrievability),
  }
}

/**
 * Check whether a card's `dueAt` instant is at or before `nowMs`.
 * @param card - flashcard whose `dueAt` timestamp is evaluated.
 * @param nowMs - epoch millisecond reference instant.
 * @returns `true` when `card.dueAt` is invalid or at or before `nowMs`.
 */
export function isFsrsCardDue(card: FsrsCard, nowMs: number = Date.now()): boolean {
  const dueMs = Date.parse(card.dueAt)
  return !Number.isFinite(dueMs) || dueMs <= nowMs
}

/**
 * Classify a mastery score (`0..1`) into a semantic tier for Knowledge Star Map rendering.
 * @param score - normalized mastery score in `0..1`.
 * @returns `'mastered'` (`>= 0.8`), `'learning'` (`>= 0.45`), or `'needs_review'`.
 */
export function masteryTierOfScore(score: number): 'mastered' | 'learning' | 'needs_review' {
  if (score >= 0.8) return 'mastered'
  if (score >= 0.45) return 'learning'
  return 'needs_review'
}
