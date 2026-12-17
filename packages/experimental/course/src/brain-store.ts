/**
 * Personal Learning Brain (`course-brain` storage domain):
 * persists learner profile & personal analogy library, cross-session mastery concept
 * graph (`mastery_nodes`, `mastery_edges`), historical `course_library` index, and
 * FSRS v4.5 spaced-repetition `fsrs_cards` across sessions via `ctx.storageDomain`
 * (falling back cleanly to in-memory storage in minimal/test Host compositions).
 * @module @deepseek-ai/dsh-course/brain-store
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { Domain, DomainSpec } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'
import { CourseError } from './errors.ts'
import { extractCourseFlashcards } from './export.ts'
import {
  createFsrsCard,
  isFsrsCardDue,
  scheduleFsrsReview,
  type CreateFsrsCardInput,
  type FsrsCard,
  type FsrsRating,
  type FsrsReviewOutcome,
} from './fsrs.ts'
import type {
  CourseBrainSnapshot,
  CourseLibraryEntry,
  CourseState,
  LearnerProfile,
  MasteryEdge,
  MasteryNode,
} from './types.ts'

const pedagogyModeSchema = z.enum([
  'lecture',
  'socratic',
  'workshop',
  'feynman',
  'roleplay',
  'podcast',
  'deep_read',
  'drill',
])

const learnerProfileSchema: z.ZodType<LearnerProfile> = z.object({
  displayName: z.string(),
  background: z.string(),
  preferredLanguage: z.string(),
  defaultPedagogyMode: pedagogyModeSchema,
  analogies: z.array(z.string()),
  updatedAt: z.string(),
})

const masteryNodeSchema: z.ZodType<MasteryNode> = z.object({
  conceptId: z.string().min(1),
  label: z.string().min(1),
  domain: z.string().min(1),
  score: z.number().min(0).max(1),
  attempts: z.number().int().nonnegative(),
  lastReviewedAt: z.string(),
  notes: z.string().optional(),
  sourceSessionId: z.string().optional(),
})

const masteryEdgeSchema: z.ZodType<MasteryEdge> = z.object({
  edgeId: z.string().min(1),
  fromConceptId: z.string().min(1),
  toConceptId: z.string().min(1),
  relation: z.enum(['prerequisite', 'related', 'part_of']),
})

const courseLibraryEntrySchema: z.ZodType<CourseLibraryEntry> = z.object({
  sessionId: z.string().min(1),
  courseId: z.string().min(1),
  title: z.string().min(1),
  topic: z.string().min(1),
  phase: z.enum(['IDLE', 'PLANNING', 'TEACHING', 'PAUSED_QA', 'CHECKPOINT', 'COMPLETED']),
  pedagogyMode: pedagogyModeSchema.optional(),
  beatsCompleted: z.number().int().nonnegative(),
  totalBeats: z.number().int().nonnegative(),
  summary: z.string().optional(),
  errorNotes: z.array(z.string()),
  updatedAt: z.string(),
})

const fsrsCardSchema: z.ZodType<FsrsCard> = z.object({
  cardId: z.string().min(1),
  front: z.string().min(1),
  back: z.string().min(1),
  reading: z.string().optional(),
  tags: z.array(z.string()),
  sourceSessionId: z.string().optional(),
  sourceCourseTitle: z.string().optional(),
  state: z.enum(['new', 'learning', 'review', 'relearning']),
  stability: z.number().nonnegative(),
  difficulty: z.number().min(1).max(10),
  reps: z.number().int().nonnegative(),
  lapses: z.number().int().nonnegative(),
  dueAt: z.string(),
  lastReviewedAt: z.string().optional(),
})

/** Default empty learner profile used before the first profile edit. */
export function createDefaultLearnerProfile(nowIso: string = new Date().toISOString()): LearnerProfile {
  return {
    displayName: '',
    background: '',
    preferredLanguage: 'zh',
    defaultPedagogyMode: 'lecture',
    analogies: [],
    updatedAt: nowIso,
  }
}

/**
 * StorageDomain declaration (`course-brain` v1) validated by Zod at the durable boundary.
 * Structurally satisfies `DomainSpec` from `@deepseek-ai/dsh-storage-domain` without
 * introducing a runtime dependency on `@deepseek-ai/dsh-storage-domain`.
 */
export const COURSE_BRAIN_DOMAIN_SPEC = {
  name: 'course-brain',
  version: 1,
  layout: 'per-record',
  invalidRecords: 'backup-and-skip',
  global: {
    schema: learnerProfileSchema,
    initial: createDefaultLearnerProfile('1970-01-01T00:00:00.000Z'),
  },
  tables: {
    mastery_nodes: { valueSchema: masteryNodeSchema },
    mastery_edges: { valueSchema: masteryEdgeSchema },
    course_library: { valueSchema: courseLibraryEntrySchema },
    fsrs_cards: { valueSchema: fsrsCardSchema },
  },
} as const satisfies DomainSpec

type CourseBrainDomain = Domain<typeof COURSE_BRAIN_DOMAIN_SPEC>

function slugConceptId(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/gu, '-').replace(/^-+|-+$/gu, '')
  return cleaned.length > 0 ? cleaned.slice(0, 64) : `concept-${Date.now()}`
}

/**
 * Cross-session Personal Learning Brain store managing learner profile, mastery
 * knowledge graph, course library index, and FSRS v4.5 review cards.
 */
export class CourseBrainStore {
  private domain: CourseBrainDomain | null = null
  private profile: LearnerProfile = createDefaultLearnerProfile()
  private readonly masteryNodes = new Map<string, MasteryNode>()
  private readonly masteryEdges = new Map<string, MasteryEdge>()
  private readonly courseLibrary = new Map<string, CourseLibraryEntry>()
  private readonly fsrsCards = new Map<string, FsrsCard>()
  private readonly listeners = new Set<() => void>()
  private writeChain: Promise<void> = Promise.resolve()
  private logger: Context['logger'] | null = null
  private lastPersistError: CourseError | null = null

  /** Most recent durable write failure, or `null` when all writes succeeded. */
  getLastPersistError(): CourseError | null {
    return this.lastPersistError
  }

  /**
   * Bind to Host `ctx.storageDomain` when mounted, loading all persisted records.
   * When `ctx.storageDomain` is unavailable, operates smoothly in memory.
   * @param ctx - Host Cordis context.
   */
  async open(ctx: Context): Promise<void> {
    this.logger = ctx.logger
    const facility = ctx.get('storageDomain')
    if (facility === undefined) return
    try {
      const opened = await facility.open(COURSE_BRAIN_DOMAIN_SPEC)
      this.domain = opened
      this.profile = opened.global.get()
      this.masteryNodes.clear()
      for (const [k, v] of opened.table('mastery_nodes').entries()) {
        this.masteryNodes.set(k, v)
      }
      this.masteryEdges.clear()
      for (const [k, v] of opened.table('mastery_edges').entries()) {
        this.masteryEdges.set(k, v)
      }
      this.courseLibrary.clear()
      for (const [k, v] of opened.table('course_library').entries()) {
        this.courseLibrary.set(k, v)
      }
      this.fsrsCards.clear()
      for (const [k, v] of opened.table('fsrs_cards').entries()) {
        this.fsrsCards.set(k, v)
      }
      this.emit()
    } catch (error) {
      ctx.logger.warn(`course: failed to open storage domain "course-brain"; falling back to in-memory brain: ${String(error)}`)
      this.domain = null
    }
  }

  /** Close the underlying storage domain cleanly on service teardown. */
  async close(): Promise<void> {
    await this.writeChain
    const current = this.domain
    this.domain = null
    this.listeners.clear()
    if (current !== null) {
      await current.close()
    }
  }

  /** Subscribe to brain mutations (library, mastery, profile, or FSRS changes). */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Produce a complete JSON-safe snapshot sorted for deterministic UI rendering. */
  getSnapshot(nowMs: number = Date.now()): CourseBrainSnapshot {
    const courses = [...this.courseLibrary.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const masteryNodes = [...this.masteryNodes.values()].sort((a, b) => a.label.localeCompare(b.label))
    const masteryEdges = [...this.masteryEdges.values()]
    const cards = [...this.fsrsCards.values()].sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    const dueCount = cards.filter(card => isFsrsCardDue(card, nowMs)).length
    return {
      profile: this.profile,
      masteryNodes,
      masteryEdges,
      courses,
      cards,
      dueCount,
    }
  }

  /** Update the persisted learner profile and personal analogy preferences. */
  async updateProfile(patch: Partial<Omit<LearnerProfile, 'updatedAt'>>): Promise<LearnerProfile> {
    const analogies = patch.analogies === undefined
      ? this.profile.analogies
      : [...new Set(patch.analogies.map(a => a.trim()).filter(a => a.length > 0))].slice(0, 24)
    const next: LearnerProfile = {
      displayName: patch.displayName === undefined ? this.profile.displayName : patch.displayName.trim(),
      background: patch.background === undefined ? this.profile.background : patch.background.trim(),
      preferredLanguage: patch.preferredLanguage === undefined
        ? this.profile.preferredLanguage
        : (patch.preferredLanguage.trim() || 'zh'),
      defaultPedagogyMode: patch.defaultPedagogyMode ?? this.profile.defaultPedagogyMode,
      analogies,
      updatedAt: new Date().toISOString(),
    }
    this.profile = next
    this.emit()
    await this.persist(async () => {
      await this.domain?.global.set(next)
    })
    return next
  }

  /** Add one personal analogy domain (e.g. `"music theory"`, `"cooking"`) if not already present. */
  async addAnalogy(analogy: string): Promise<LearnerProfile> {
    const trimmed = analogy.trim()
    if (trimmed.length === 0) return this.profile
    return await this.updateProfile({
      analogies: [...this.profile.analogies, trimmed],
    })
  }

  /** Upsert one mastery concept node into the cross-session knowledge star map. */
  async upsertMasteryNode(input: {
    readonly conceptId?: string | undefined
    readonly label: string
    readonly domain?: string | undefined
    readonly score: number
    readonly notes?: string | undefined
    readonly sourceSessionId?: string | undefined
    readonly prerequisiteIds?: readonly string[] | undefined
  }): Promise<MasteryNode> {
    const label = input.label.trim()
    const conceptId = input.conceptId?.trim() || slugConceptId(label)
    const existing = this.masteryNodes.get(conceptId)
    const clampedScore = Math.max(0, Math.min(1, Math.round(input.score * 100) / 100))
    const notes = input.notes?.trim()
    const node: MasteryNode = {
      conceptId,
      label,
      domain: input.domain?.trim() || existing?.domain || 'general',
      score: clampedScore,
      attempts: (existing?.attempts ?? 0) + 1,
      lastReviewedAt: new Date().toISOString(),
      ...(notes !== undefined && notes.length > 0
        ? { notes }
        : (existing?.notes === undefined ? {} : { notes: existing.notes })),
      ...(input.sourceSessionId !== undefined
        ? { sourceSessionId: input.sourceSessionId }
        : (existing?.sourceSessionId === undefined ? {} : { sourceSessionId: existing.sourceSessionId })),
    }
    this.masteryNodes.set(conceptId, node)
    const newEdges: MasteryEdge[] = []
    for (const prereq of input.prerequisiteIds ?? []) {
      const fromId = prereq.trim()
      if (fromId.length === 0 || fromId === conceptId) continue
      const edgeId = `${fromId}->${conceptId}`
      const edge: MasteryEdge = {
        edgeId,
        fromConceptId: fromId,
        toConceptId: conceptId,
        relation: 'prerequisite',
      }
      this.masteryEdges.set(edgeId, edge)
      newEdges.push(edge)
    }
    this.emit()
    await this.persist(async () => {
      if (this.domain === null) return
      await this.domain.table('mastery_nodes').put(conceptId, node)
      for (const edge of newEdges) {
        await this.domain.table('mastery_edges').put(edge.edgeId, edge)
      }
    })
    return node
  }

  /** Upsert one directed edge connecting two concepts in the knowledge star map. */
  async upsertMasteryEdge(edge: MasteryEdge): Promise<MasteryEdge> {
    this.masteryEdges.set(edge.edgeId, edge)
    this.emit()
    await this.persist(async () => {
      await this.domain?.table('mastery_edges').put(edge.edgeId, edge)
    })
    return edge
  }

  /** Add or replace one FSRS flashcard in the learner's spaced-repetition deck. */
  async upsertCard(input: CreateFsrsCardInput, nowMs: number = Date.now()): Promise<FsrsCard> {
    const existing = this.fsrsCards.get(input.cardId)
    const card: FsrsCard = existing === undefined
      ? createFsrsCard(input, nowMs)
      : {
        ...existing,
        front: input.front.trim(),
        back: input.back.trim(),
        ...(input.reading === undefined ? {} : { reading: input.reading.trim() }),
        ...(input.tags === undefined ? {} : { tags: [...input.tags] }),
      }
    this.fsrsCards.set(card.cardId, card)
    this.emit()
    await this.persist(async () => {
      await this.domain?.table('fsrs_cards').put(card.cardId, card)
    })
    return card
  }

  /** Apply an FSRS v4.5 review rating (`1..4`) to an existing flashcard and persist its next due date. */
  async reviewCard(cardId: string, rating: FsrsRating, nowMs: number = Date.now()): Promise<FsrsReviewOutcome> {
    const existing = this.fsrsCards.get(cardId)
    if (existing === undefined) {
      throw new CourseError(`FSRS card "${cardId}" not found`, 'COURSE_INVALID_INPUT')
    }
    const outcome = scheduleFsrsReview(existing, rating, nowMs)
    this.fsrsCards.set(cardId, outcome.card)
    this.emit()
    await this.persist(async () => {
      await this.domain?.table('fsrs_cards').put(cardId, outcome.card)
    })
    return outcome
  }

  /** Record a stuck point / misconception note attached to a course session for future micro-reviews. */
  async recordErrorNote(sessionId: SessionId | string, note: string): Promise<void> {
    const trimmed = note.trim()
    if (trimmed.length === 0) return
    const existing = this.courseLibrary.get(sessionId)
    if (existing === undefined) return
    const errorNotes = [...new Set([...existing.errorNotes, trimmed])].slice(-12)
    const updated: CourseLibraryEntry = {
      ...existing,
      errorNotes,
      updatedAt: new Date().toISOString(),
    }
    this.courseLibrary.set(sessionId, updated)
    this.emit()
    await this.persist(async () => {
      await this.domain?.table('course_library').put(sessionId, updated)
    })
  }

  /**
   * Synchronize a Session's live {@link CourseState} into `course_library`, and on
   * completion automatically extract flashcards into `fsrs_cards` and record a mastery node.
   * @param sessionId - active Session identifier.
   * @param state - post-transition CourseState.
   * @param eventType - triggering state-machine event.
   */
  syncCourseState(sessionId: SessionId | string, state: CourseState, eventType: string): void {
    if (state.phase === 'IDLE') return
    const title = state.outline?.title ?? state.planningTopic
    if (title === null || title.trim().length === 0) return

    const existing = this.courseLibrary.get(sessionId)
    const nowIso = new Date().toISOString()
    const entry: CourseLibraryEntry = {
      sessionId,
      courseId: state.outline?.courseId ?? existing?.courseId ?? `course-${sessionId.slice(0, 8)}`,
      title: title.trim(),
      topic: (state.outline?.topic ?? state.planningTopic ?? title).trim(),
      phase: state.phase,
      ...(state.pedagogyMode === undefined ? {} : { pedagogyMode: state.pedagogyMode }),
      beatsCompleted: state.beats.length,
      totalBeats: state.outline?.beatsCount ?? state.planningBeatsCount ?? state.beats.length,
      ...(state.lastSummary !== null && state.lastSummary.trim().length > 0
        ? { summary: state.lastSummary.trim() }
        : (existing?.summary === undefined ? {} : { summary: existing.summary })),
      errorNotes: existing?.errorNotes ?? [],
      updatedAt: nowIso,
    }
    this.courseLibrary.set(sessionId, entry)

    const newCards: FsrsCard[] = []
    let completedConcept: MasteryNode | null = null
    if (eventType === 'COMPLETE_COURSE') {
      const extracted = extractCourseFlashcards(state)
      for (const item of extracted) {
        const cardId = `${entry.courseId}:${item.id}`
        if (!this.fsrsCards.has(cardId)) {
          const card = createFsrsCard({
            cardId,
            front: item.front,
            back: item.back,
            reading: item.reading,
            tags: [...item.tags, entry.topic],
            sourceSessionId: sessionId,
            sourceCourseTitle: entry.title,
          })
          this.fsrsCards.set(cardId, card)
          newCards.push(card)
        }
      }
      const conceptId = slugConceptId(entry.topic)
      const prevNode = this.masteryNodes.get(conceptId)
      const completedScore = Math.min(1, Math.max(prevNode?.score ?? 0, 0.75))
      completedConcept = {
        conceptId,
        label: entry.title,
        domain: state.pedagogyMode ?? prevNode?.domain ?? 'general',
        score: completedScore,
        attempts: (prevNode?.attempts ?? 0) + 1,
        lastReviewedAt: nowIso,
        ...(entry.summary === undefined ? {} : { notes: entry.summary }),
        sourceSessionId: sessionId,
      }
      this.masteryNodes.set(conceptId, completedConcept)
    }

    this.emit()
    void this.persist(async () => {
      if (this.domain === null) return
      await this.domain.table('course_library').put(sessionId, entry)
      for (const card of newCards) {
        await this.domain.table('fsrs_cards').put(card.cardId, card)
      }
      if (completedConcept !== null) {
        await this.domain.table('mastery_nodes').put(completedConcept.conceptId, completedConcept)
      }
    })
  }

  /**
   * Build a concise `[Learner Memory & Preferences]` prompt snippet injected into
   * active courses (`PLANNING` / `TEACHING`) so tutors personalize pacing and analogies
   * without inflating non-course chats. Returns `''` when no memory is recorded yet.
   * @param currentTopic - optional active lesson topic to surface relevant prior concepts.
   * @returns compact prompt snippet, or `''` if empty.
   */
  buildLearnerPromptContext(currentTopic?: string | null): string {
    const lines: string[] = []
    if (this.profile.background.length > 0) {
      lines.push(`- Learner background: ${this.profile.background}`)
    }
    if (this.profile.analogies.length > 0) {
      lines.push(`- Preferred analogy domains: ${this.profile.analogies.join(', ')}`)
    }
    const nodes = [...this.masteryNodes.values()]
    if (nodes.length > 0) {
      const topicLower = currentTopic?.trim().toLowerCase() ?? ''
      const sorted = nodes
        .sort((a, b) => {
          const aMatch = topicLower.length > 0 && a.label.toLowerCase().includes(topicLower) ? 1 : 0
          const bMatch = topicLower.length > 0 && b.label.toLowerCase().includes(topicLower) ? 1 : 0
          if (aMatch !== bMatch) return bMatch - aMatch
          return b.lastReviewedAt.localeCompare(a.lastReviewedAt)
        })
        .slice(0, 6)
      const summary = sorted.map(n => `${n.label} (${Math.round(n.score * 100)}%)`).join(', ')
      lines.push(`- Recorded concept mastery: ${summary}`)
    }
    const dueCards = [...this.fsrsCards.values()].filter(c => isFsrsCardDue(c))
    if (dueCards.length > 0) {
      lines.push(`- Spaced-repetition cards currently due: ${dueCards.length}`)
    }
    if (lines.length === 0) return ''
    return ['[Learner Memory & Preferences]', ...lines].join('\n')
  }

  /** Return all currently due FSRS cards sorted earliest-due first. */
  getDueCards(nowMs: number = Date.now()): readonly FsrsCard[] {
    return [...this.fsrsCards.values()]
      .filter(card => isFsrsCardDue(card, nowMs))
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
  }

  /** Return recent error/stuck notes across the learner's course library (or one session). */
  getErrorNotes(sessionId?: string): readonly string[] {
    if (sessionId !== undefined) {
      return this.courseLibrary.get(sessionId)?.errorNotes ?? []
    }
    const notes: string[] = []
    for (const entry of this.courseLibrary.values()) {
      for (const note of entry.errorNotes) {
        notes.push(`${entry.title}: ${note}`)
      }
    }
    return notes.slice(-8)
  }

  /** Wait for all queued durable writes to flush (useful for tests). */
  flush(): Promise<void> {
    return this.writeChain
  }

  private persist(op: () => Promise<void>): Promise<void> {
    const run = this.writeChain.then(
      async () => {
        await op()
        this.lastPersistError = null
      },
      async () => {
        await op()
        this.lastPersistError = null
      },
    )
    this.writeChain = run.catch((error: unknown) => {
      const wrapped = error instanceof CourseError
        ? error
        : new CourseError(
          `course-brain durable write failed: ${error instanceof Error ? error.message : String(error)}`,
          'COURSE_BRAIN_IO_ERROR',
          { cause: error },
        )
      this.lastPersistError = wrapped
      this.logger?.warn(wrapped.message)
    })
    return run
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}
