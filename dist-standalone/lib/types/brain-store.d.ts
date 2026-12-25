/**
 * Personal Learning Brain (`course-brain` storage domain):
 * persists learner profile & personal analogy library, cross-session mastery concept
 * graph (`mastery_nodes`, `mastery_edges`), historical `course_library` index, and
 * FSRS v4.5 spaced-repetition `fsrs_cards` across sessions via `ctx.storageDomain`
 * (falling back cleanly to in-memory storage in minimal/test Host compositions).
 * @module @deepseek-ai/dsh-course/brain-store
 */
import type { Context } from '@deepseek-ai/cordis';
import type { SessionId } from '@deepseek-ai/dsh-session/types';
import { z } from 'zod';
import { CourseError } from './errors.ts';
import { type CourseStudyCard } from './export.ts';
import { type CreateFsrsCardInput, type FsrsCard, type FsrsRating, type FsrsReviewOutcome } from './fsrs.ts';
import type { CourseBrainSnapshot, CourseLibraryEntry, CourseState, LearnerProfile, MasteryEdge, MasteryNode } from './types.ts';
/** Default empty learner profile used before the first profile edit. */
export declare function createDefaultLearnerProfile(nowIso?: string): LearnerProfile;
/**
 * StorageDomain declaration (`course_brain` v1) validated by Zod at the durable boundary.
 * Structurally satisfies `DomainSpec` from `@deepseek-ai/dsh-storage-domain` without
 * introducing a runtime dependency on `@deepseek-ai/dsh-storage-domain`.
 * Domain name uses underscores to satisfy `UNIT_NAME_RE` (`/^[a-z][a-z0-9_]*$/`).
 */
export declare const COURSE_BRAIN_DOMAIN_SPEC: {
    readonly name: "course_brain";
    readonly version: 1;
    readonly layout: "per-record";
    readonly invalidRecords: "backup-and-skip";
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
        readonly fsrs_cards: {
            readonly valueSchema: z.ZodType<FsrsCard, unknown, z.core.$ZodTypeInternals<FsrsCard, unknown>>;
        };
    };
};
/**
 * Cross-session Personal Learning Brain store managing learner profile, mastery
 * knowledge graph, course library index, and FSRS v4.5 review cards.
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
    private readonly fsrsCards;
    private readonly listeners;
    private writeChain;
    private logger;
    private lastPersistError;
    /** Most recent durable write failure, or `null` when all writes succeeded. */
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
    /** Subscribe to brain mutations (library, mastery, profile, or FSRS changes). */
    subscribe(listener: () => void): () => void;
    /** Produce a complete JSON-safe snapshot sorted for deterministic UI rendering. */
    getSnapshot(nowMs?: number): CourseBrainSnapshot;
    /** Update the persisted learner profile and personal analogy preferences. */
    updateProfile(patch: Partial<Omit<LearnerProfile, 'updatedAt'>>): Promise<LearnerProfile>;
    /** Add one personal analogy domain (e.g. `"music theory"`, `"cooking"`) if not already present. */
    addAnalogy(analogy: string): Promise<LearnerProfile>;
    /** Upsert one mastery concept node into the cross-session knowledge star map. */
    upsertMasteryNode(input: {
        readonly conceptId?: string | undefined;
        readonly label: string;
        readonly domain?: string | undefined;
        readonly score: number;
        readonly notes?: string | undefined;
        readonly sourceSessionId?: string | undefined;
        readonly prerequisiteIds?: readonly string[] | undefined;
    }): Promise<MasteryNode>;
    /** Upsert one directed edge connecting two concepts in the knowledge star map. */
    upsertMasteryEdge(edge: MasteryEdge): Promise<MasteryEdge>;
    /** Add or replace one FSRS flashcard in the learner's spaced-repetition deck. */
    upsertCard(input: CreateFsrsCardInput, nowMs?: number): Promise<FsrsCard>;
    /** Apply an FSRS v4.5 review rating (`1..4`) to an existing flashcard and persist its next due date. */
    reviewCard(cardId: string, rating: FsrsRating, nowMs?: number): Promise<FsrsReviewOutcome>;
    /** Record a stuck point / misconception note attached to the latest course entry in a session. */
    recordErrorNote(sessionId: SessionId | string, note: string): Promise<void>;
    /**
     * Synchronize a Session's live {@link CourseState} into `course_library`, keying
     * entries by `(sessionId, courseId)` so multiple courses inside one Session do not
     * overwrite each other. Automatically extracts flashcards into `fsrs_cards` and
     * records a mastery node on `COMPLETE_COURSE`.
     * @param sessionId - active Session identifier.
     * @param state - post-transition CourseState.
     * @param eventType - triggering state-machine event.
     */
    syncCourseState(sessionId: SessionId | string, state: CourseState, eventType: string): void;
    /**
     * Build a concise `[Learner Memory & Preferences]` prompt snippet injected into
     * active courses (`PLANNING` / `TEACHING`) so tutors personalize pacing and analogies
     * without inflating non-course chats. Returns `''` when no memory is recorded yet.
     * @param currentTopic - optional active lesson topic to surface relevant prior concepts.
     * @returns compact prompt snippet, or `''` if empty.
     */
    buildLearnerPromptContext(currentTopic?: string | null): string;
    /** Return study flashcards stored in `course-brain` associated with one Session. */
    getCardsForSession(sessionId: string): readonly CourseStudyCard[];
    /** Return all currently due FSRS cards sorted earliest-due first. */
    getDueCards(nowMs?: number): readonly FsrsCard[];
    /** Return recent error/stuck notes across the learner's course library (or one session). */
    getErrorNotes(sessionId?: string): readonly string[];
    private latestLibraryEntryForSession;
    /** Wait for all queued durable writes to flush (useful for tests). */
    flush(): Promise<void>;
    private persist;
    private emit;
}
