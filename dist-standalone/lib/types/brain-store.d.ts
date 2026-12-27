/**
 * Personal Learning Brain (`course-brain` storage domain):
 * persists learner profile & personal analogy library, cross-session mastery concept
 * graph (`mastery_nodes`, `mastery_edges`), historical `course_library` index,
 * compact `course_snapshots` for multi-course review, and FSRS v4.5 spaced-repetition
 * `fsrs_cards` across sessions via `ctx.storageDomain` (falling back cleanly to
 * in-memory storage in minimal/test Host compositions).
 * @module @deepseek-ai/dsh-course/brain-store
 */
import type { Context } from '@deepseek-ai/cordis';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { z } from 'zod';
import { CourseError } from './errors.ts';
import { type CourseStudyCard } from './export.ts';
import { type CreateFsrsCardInput, type FsrsCard, type FsrsRating, type FsrsReviewOutcome } from './fsrs.ts';
import type { CourseBrainSnapshot, CourseDeleteBrainEntryRequest, CourseDeleteBrainEntryValue, CourseLibraryEntry, CourseSnapshotFlashcard, CourseState, LearnerProfile, MasteryEdge, MasteryNode } from './types.ts';
/** Security and storage ceilings enforced on every persisted `course-brain` string and collection. */
export declare const BRAIN_LIMITS: {
    readonly maxDisplayNameChars: 80;
    readonly maxBackgroundChars: 400;
    readonly maxPreferredLanguageChars: 32;
    readonly maxAnalogyChars: 64;
    readonly maxAnalogies: 24;
    readonly maxConceptIdChars: 80;
    readonly maxConceptLabelChars: 80;
    readonly maxConceptDomainChars: 64;
    readonly maxConceptNotesChars: 280;
    readonly maxErrorNoteChars: 280;
    readonly maxErrorNotesPerCourse: 12;
    readonly maxFlashcardFrontChars: 400;
    readonly maxFlashcardBackChars: 1200;
    readonly maxFlashcardReadingChars: 160;
    readonly maxFlashcardTagChars: 48;
    readonly maxFlashcardTags: 12;
    readonly maxCourseTitleChars: 160;
    readonly maxCourseTopicChars: 160;
    readonly maxCourseSummaryChars: 600;
    readonly maxScheduleIdChars: 128;
    readonly maxScheduleIds: 20;
    readonly maxSessionIdChars: 128;
    readonly maxMasteryNodes: 200;
    readonly maxMasteryEdges: 500;
    readonly maxCourseLibrary: 100;
    readonly maxFsrsCards: 500;
};
interface PersistedCourseSnapshot {
    readonly sessionId: SessionId;
    readonly courseId: string;
    readonly state: CourseState;
    readonly savedAt: string;
}
/**
 * Default empty learner profile used before the first profile edit.
 * @param nowIso - ISO-8601 timestamp recorded as `updatedAt`.
 * @returns blank {@link LearnerProfile} initialized to lecture mode.
 */
export declare function createDefaultLearnerProfile(nowIso?: string): LearnerProfile;
/**
 * StorageDomain declaration (`course_brain` v1) validated by Zod at the durable boundary.
 * Structurally satisfies `DomainSpec` from `@deepseek-ai/dsh-storage-domain` without
 * introducing a runtime dependency on `@deepseek-ai/dsh-storage-domain`.
 * Domain name uses underscores to satisfy `UNIT_NAME_RE` (`/^[a-z][a-z0-9_]*$/`).
 */
export declare const COURSE_BRAIN_DOMAIN_SPEC: {
    readonly name: 'course_brain';
    readonly version: 1;
    readonly layout: 'per-record';
    readonly invalidRecords: 'backup-and-skip';
    readonly global: {
        readonly schema: z.ZodType<LearnerProfile, unknown, z.core.$ZodTypeInternals<LearnerProfile, unknown>>;
        readonly initial: LearnerProfile;
    };
    readonly tables: {
        readonly mastery_nodes: {
            readonly valueSchema: z.ZodType<MasteryNode, unknown, z.core.$ZodTypeInternals<MasteryNode, unknown>>;
        };
        readonly mastery_edges: {
            readonly valueSchema: z.ZodType<MasteryEdge, unknown, z.core.$ZodTypeInternals<MasteryEdge, unknown>>;
        };
        readonly course_library: {
            readonly valueSchema: z.ZodType<CourseLibraryEntry, unknown, z.core.$ZodTypeInternals<CourseLibraryEntry, unknown>>;
        };
        readonly course_snapshots: {
            readonly valueSchema: z.ZodType<PersistedCourseSnapshot, unknown, z.core.$ZodTypeInternals<PersistedCourseSnapshot, unknown>>;
        };
        readonly fsrs_cards: {
            readonly valueSchema: z.ZodType<FsrsCard, unknown, z.core.$ZodTypeInternals<FsrsCard, unknown>>;
        };
    };
};
/**
 * Cross-session Personal Learning Brain store managing learner profile, mastery
 * knowledge graph, course library index, historical course snapshots, and FSRS v4.5 review cards.
 */
export declare class CourseBrainStore {
    private domain;
    private boundFacility;
    private openingPromise;
    private closingPromise;
    private profile;
    private readonly masteryNodes;
    private readonly masteryEdges;
    private readonly courseLibrary;
    private readonly courseSnapshots;
    private readonly fsrsCards;
    private readonly listeners;
    private snapshotVersion;
    private writeChain;
    private logger;
    private lastPersistError;
    /**
     * Most recent durable write failure, or `null` when all writes succeeded.
     * @returns latest persisted {@link CourseError}, or `null`.
     */
    getLastPersistError(): CourseError | null;
    /**
     * Bind to Host `ctx.storageDomain` when mounted, loading all persisted records
     * and merging any pre-open in-memory writes. Safe to call repeatedly when the
     * same `storageDomain` service is already attached.
     * @param ctx - Host Cordis context.
     */
    open(ctx: Context): Promise<void>;
    private openInternal;
    /** Detach the active storage domain without dropping subscribers (for dynamic service rebinds). */
    detachDomain(): Promise<void>;
    private detachDomainInternal;
    /** Close the underlying storage domain cleanly on service teardown. */
    close(): Promise<void>;
    /**
     * Subscribe to brain mutations (library, mastery, profile, or FSRS changes).
     * @param listener - callback invoked after each state change.
     * @returns disposer that unregisters `listener`.
     */
    subscribe(listener: () => void): () => void;
    /**
     * Produce a complete JSON-safe snapshot sorted for deterministic UI rendering.
     * @param nowMs - epoch millisecond reference used to compute `dueCount`.
     * @returns sorted {@link CourseBrainSnapshot}.
     */
    getSnapshot(nowMs?: number): CourseBrainSnapshot;
    /**
     * Read the persisted Host schedule ID of the plugin-managed daily review reminder.
     * @returns stored daily schedule ID, or `undefined` when unset.
     */
    getReviewScheduleId(): string | undefined;
    /**
     * Read all persisted Host schedule IDs created by this plugin.
     * @returns deduplicated list of tracked schedule IDs.
     */
    getTrackedScheduleIds(): readonly string[];
    /**
     * Whether `scheduleId` is a persisted plugin-managed review schedule.
     * @param scheduleId - Host schedule identifier to check.
     * @returns `true` when tracked by this plugin.
     */
    hasTrackedScheduleId(scheduleId: string): boolean;
    /**
     * Persist a newly created or updated plugin-managed review schedule ID in `global`.
     * @param scheduleId - Host schedule identifier to record.
     * @param isDaily - when `true`, also updates the active daily reminder slot.
     */
    recordReviewScheduleId(scheduleId: string, isDaily: boolean): Promise<void>;
    /**
     * Remove a deleted or missing plugin-managed schedule ID from persisted `global` state.
     * @param scheduleId - Host schedule identifier to drop.
     */
    removeReviewScheduleId(scheduleId: string): Promise<void>;
    /**
     * Update the persisted learner profile and personal analogy preferences.
     * @param patch - partial profile fields to merge and persist.
     * @returns updated {@link LearnerProfile}.
     */
    updateProfile(patch: Partial<Omit<LearnerProfile, 'updatedAt' | 'reviewScheduleId' | 'reviewScheduleIds'>>): Promise<LearnerProfile>;
    /**
     * Add one personal analogy domain (e.g. `"music theory"`, `"cooking"`) if not already present.
     * @param analogy - analogy domain label to sanitize and append.
     * @returns updated {@link LearnerProfile} (or the current profile when empty after sanitization).
     */
    addAnalogy(analogy: string): Promise<LearnerProfile>;
    /**
     * Upsert one mastery concept node into the cross-session knowledge star map.
     * @param input - concept identity, label, score, optional metadata, and prerequisite IDs.
     * @returns persisted {@link MasteryNode}.
     */
    upsertMasteryNode(input: {
        readonly conceptId?: string | undefined;
        readonly label: string;
        readonly domain?: string | undefined;
        readonly kind?: 'concept' | 'course' | undefined;
        readonly score: number;
        readonly notes?: string | undefined;
        readonly sourceSessionId?: SessionId | undefined;
        readonly prerequisiteIds?: readonly string[] | undefined;
    }): Promise<MasteryNode>;
    /**
     * Upsert one directed edge connecting two concepts in the knowledge star map.
     * @param edge - directed concept edge to sanitize and store.
     * @returns persisted {@link MasteryEdge}.
     */
    upsertMasteryEdge(edge: MasteryEdge): Promise<MasteryEdge>;
    /**
     * Add or replace one FSRS flashcard in the learner's spaced-repetition deck.
     * @param input - flashcard content and optional source metadata.
     * @param nowMs - epoch millisecond timestamp used when initializing a new card.
     * @returns persisted {@link FsrsCard}.
     */
    upsertCard(input: CreateFsrsCardInput, nowMs?: number): Promise<FsrsCard>;
    /**
     * Apply an FSRS v4.5 review rating (`1..4`) to an existing flashcard and persist its next due date.
     * @param cardId - target flashcard identifier.
     * @param rating - learner recall rating (`1..4`).
     * @param nowMs - epoch millisecond review timestamp.
     * @returns scheduled {@link FsrsReviewOutcome}.
     */
    reviewCard(cardId: string, rating: FsrsRating, nowMs?: number): Promise<FsrsReviewOutcome>;
    /**
     * Record a stuck point / misconception note attached to the latest course entry in a session.
     * @param sessionId - course session identifier.
     * @param note - raw misconception note to sanitize and append.
     */
    recordErrorNote(sessionId: SessionId, note: string): Promise<void>;
    /**
     * Persist a compact historical after-class snapshot for a completed or superseded course.
     * @param sessionId - owning session identifier.
     * @param state - course state to compact and persist under `state.outline.courseId`.
     */
    saveCourseSnapshot(sessionId: SessionId, state: CourseState): void;
    /**
     * Read a persisted compact historical {@link CourseState} snapshot for `(sessionId, courseId)`.
     * @param sessionId - owning session identifier.
     * @param courseId - course identifier within the session.
     * @returns stored snapshot state, or `undefined` if absent.
     */
    getCourseSnapshot(sessionId: SessionId, courseId: string): CourseState | undefined;
    /**
     * Read one indexed {@link CourseLibraryEntry} by `(sessionId, courseId)`.
     * @param sessionId - owning session identifier.
     * @param courseId - course identifier within the session.
     * @returns library entry, or `undefined` if absent.
     */
    getLibraryEntry(sessionId: SessionId, courseId: string): CourseLibraryEntry | undefined;
    /**
     * Delete a single learner memory entry (`analogy`, `errorNote`, `flashcard`, `masteryNode`, or `course`)
     * from both in-memory state and durable `course_brain` storage.
     * @param request - discriminated deletion target.
     * @returns whether a matching record was deleted.
     */
    deleteEntry(request: CourseDeleteBrainEntryRequest): Promise<CourseDeleteBrainEntryValue>;
    /**
     * Erase all persisted Personal Learning Brain data (profile, mastery graph, course library,
     * historical course snapshots, and FSRS cards), returning any previously tracked schedule IDs
     * so the caller can cancel them in `ctx.schedule`.
     * @returns previously tracked review schedule IDs.
     */
    clearAll(): Promise<{
        readonly trackedScheduleIds: readonly string[];
    }>;
    /**
     * Synchronize a Session's live {@link CourseState} into `course_library`, keying
     * entries by `(sessionId, courseId)` so multiple courses inside one Session do not
     * overwrite each other. Automatically extracts flashcards, derives real concept
     * mastery nodes (never fabricating a `domain: 'course'` course-title node), and
     * persists a compact historical snapshot on `COMPLETE_COURSE`.
     * Emits snapshot notifications only on meaningful course/phase/completion updates
     * to avoid pushing the full brain payload on every stage mutation or mid-lesson beat.
     * @param sessionId - active Session identifier.
     * @param state - post-transition CourseState.
     * @param eventType - triggering state-machine event.
     */
    syncCourseState(sessionId: SessionId, state: CourseState, eventType: string): void;
    /**
     * Build a concise `[Learner Memory & Preferences]` prompt snippet wrapped in an
     * explicit untrusted-data boundary notice so stored learner fields cannot override
     * system instructions. Returns `''` when no memory is recorded yet.
     * @param currentTopic - optional active lesson topic to surface relevant prior concepts.
     * @returns compact untrusted-data prompt block, or `''` if empty.
     */
    buildLearnerPromptContext(currentTopic?: string | null): string;
    /**
     * Return study flashcards stored in `course-brain` associated with one Session.
     * @param sessionId - session identifier to match against card metadata.
     * @returns flashcards belonging to `sessionId`.
     */
    getCardsForSession(sessionId: SessionId): readonly CourseStudyCard[];
    /**
     * Return study flashcards stored in `course-brain` associated with one specific `(sessionId, courseId)`.
     * @param sessionId - owning session identifier.
     * @param courseId - course identifier within the session.
     * @returns flashcards matching the course ID prefix or library title.
     */
    getCardsForCourse(sessionId: SessionId, courseId: string): readonly CourseSnapshotFlashcard[];
    /**
     * Return all currently due FSRS cards sorted earliest-due first.
     * @param nowMs - epoch millisecond reference instant.
     * @returns due {@link FsrsCard} entries in ascending `dueAt` order.
     */
    getDueCards(nowMs?: number): readonly FsrsCard[];
    /**
     * Return recent error/stuck notes across the learner's course library (or one session).
     * @param sessionId - optional session filter; omit to collect notes across all courses.
     * @returns up to the 8 most recent notes.
     */
    getErrorNotes(sessionId?: SessionId): readonly string[];
    private latestLibraryEntryForSession;
    private evictExcessMasteryNodes;
    private evictExcessMasteryEdges;
    private evictExcessCourseLibrary;
    private evictExcessFsrsCards;
    /** Wait for all queued durable writes to flush (useful for tests). */
    flush(): Promise<void>;
    private persist;
    private emit;
}
export {};
