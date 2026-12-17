/**
 * Host-side strict Zod v4 schemas and patch validators for Wave 1 declarative
 * Micro-Widgets (`whiteboard`, `mindmap`, `timeline`, `practice_cards`, `roleplay_stage`).
 * Kept Host-only so the browser Client bundle never pulls in Zod runtime overhead.
 * @module @deepseek-ai/dsh-course/widget-schemas
 */
import { z } from 'zod';
import type { JsonValue } from '@deepseek-ai/dsh-util-values';
/** Advisory compact byte budget encouraging concise declarative widget specs. */
export declare const WIDGET_SPEC_ADVISORY_MAX_BYTES = 2048;
/** Strict Zod v4 schema for `whiteboard` widget specs. */
export declare const whiteboardSpecSchema: z.ZodObject<{
    width: z.ZodOptional<z.ZodNumber>;
    height: z.ZodOptional<z.ZodNumber>;
    grid: z.ZodOptional<z.ZodEnum<{
        none: "none";
        dots: "dots";
        square: "square";
        "rule-of-thirds": "rule-of-thirds";
        perspective: "perspective";
        calligraphy: "calligraphy";
    }>>;
    background: z.ZodOptional<z.ZodEnum<{
        light: "light";
        dark: "dark";
        paper: "paper";
    }>>;
    referenceImageUrl: z.ZodOptional<z.ZodString>;
    referenceOpacity: z.ZodOptional<z.ZodNumber>;
    prompt: z.ZodOptional<z.ZodString>;
    strokes: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        kind: z.ZodEnum<{
            path: "path";
            line: "line";
            arrow: "arrow";
            rect: "rect";
            ellipse: "ellipse";
            text: "text";
        }>;
        points: z.ZodOptional<z.ZodArray<z.ZodTuple<[z.ZodNumber, z.ZodNumber], null>>>;
        x: z.ZodOptional<z.ZodNumber>;
        y: z.ZodOptional<z.ZodNumber>;
        x2: z.ZodOptional<z.ZodNumber>;
        y2: z.ZodOptional<z.ZodNumber>;
        width: z.ZodOptional<z.ZodNumber>;
        height: z.ZodOptional<z.ZodNumber>;
        text: z.ZodOptional<z.ZodString>;
        color: z.ZodOptional<z.ZodString>;
        strokeWidth: z.ZodOptional<z.ZodNumber>;
        opacity: z.ZodOptional<z.ZodNumber>;
        step: z.ZodOptional<z.ZodNumber>;
        label: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>>;
    activeStep: z.ZodOptional<z.ZodNumber>;
    allowDrawing: z.ZodOptional<z.ZodBoolean>;
}, z.core.$strict>;
/** Strict Zod v4 schema for `mindmap` widget specs. */
export declare const mindmapSpecSchema: z.ZodObject<{
    rootId: z.ZodString;
    layout: z.ZodOptional<z.ZodEnum<{
        "tree-right": "tree-right";
        "tree-down": "tree-down";
        radial: "radial";
    }>>;
    nodes: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        parentId: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        summary: z.ZodOptional<z.ZodString>;
        color: z.ZodOptional<z.ZodString>;
        badge: z.ZodOptional<z.ZodString>;
        collapsed: z.ZodOptional<z.ZodBoolean>;
        missing: z.ZodOptional<z.ZodBoolean>;
        hint: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>;
    edges: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodOptional<z.ZodString>;
        from: z.ZodString;
        to: z.ZodString;
        label: z.ZodOptional<z.ZodString>;
        dashed: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>>>;
    activeNodeId: z.ZodOptional<z.ZodString>;
    highlightedPath: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$strict>;
/** Strict Zod v4 schema for `timeline` widget specs. */
export declare const timelineSpecSchema: z.ZodObject<{
    orientation: z.ZodOptional<z.ZodEnum<{
        horizontal: "horizontal";
        vertical: "vertical";
    }>>;
    tracks: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        color: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>>;
    eras: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        range: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>>;
    events: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        date: z.ZodString;
        title: z.ZodString;
        summary: z.ZodString;
        detail: z.ZodOptional<z.ZodString>;
        trackId: z.ZodOptional<z.ZodString>;
        eraId: z.ZodOptional<z.ZodString>;
        tags: z.ZodOptional<z.ZodArray<z.ZodString>>;
        order: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>>;
    causalLinks: z.ZodOptional<z.ZodArray<z.ZodObject<{
        fromId: z.ZodString;
        toId: z.ZodString;
        label: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>>;
    activeEventId: z.ZodOptional<z.ZodString>;
    quizMode: z.ZodOptional<z.ZodEnum<{
        explore: "explore";
        sort: "sort";
    }>>;
}, z.core.$strict>;
/** Strict Zod v4 schema for `practice_cards` widget specs. */
export declare const practiceCardsSpecSchema: z.ZodObject<{
    deckTitle: z.ZodOptional<z.ZodString>;
    prompt: z.ZodOptional<z.ZodString>;
    activeCardId: z.ZodOptional<z.ZodString>;
    revealCardId: z.ZodOptional<z.ZodString>;
    cards: z.ZodArray<z.ZodDiscriminatedUnion<[z.ZodObject<{
        id: z.ZodString;
        kind: z.ZodLiteral<"flashcard">;
        front: z.ZodString;
        back: z.ZodString;
        reading: z.ZodOptional<z.ZodString>;
        hint: z.ZodOptional<z.ZodString>;
        tags: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        kind: z.ZodLiteral<"drag_sort">;
        prompt: z.ZodString;
        items: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            label: z.ZodString;
        }, z.core.$strict>>;
        correctOrder: z.ZodArray<z.ZodString>;
        hint: z.ZodOptional<z.ZodString>;
        explanation: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        kind: z.ZodLiteral<"matching">;
        prompt: z.ZodString;
        pairs: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            left: z.ZodString;
            right: z.ZodString;
        }, z.core.$strict>>;
        hint: z.ZodOptional<z.ZodString>;
        explanation: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        kind: z.ZodLiteral<"categorize">;
        prompt: z.ZodString;
        buckets: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            label: z.ZodString;
        }, z.core.$strict>>;
        items: z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            label: z.ZodString;
            bucketId: z.ZodString;
        }, z.core.$strict>>;
        hint: z.ZodOptional<z.ZodString>;
        explanation: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>, z.ZodObject<{
        id: z.ZodString;
        kind: z.ZodLiteral<"cloze_matrix">;
        prompt: z.ZodString;
        template: z.ZodOptional<z.ZodString>;
        blanks: z.ZodOptional<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            answer: z.ZodString;
            accepted: z.ZodOptional<z.ZodArray<z.ZodString>>;
            placeholder: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>>;
        columns: z.ZodOptional<z.ZodArray<z.ZodString>>;
        rows: z.ZodOptional<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            label: z.ZodString;
            cells: z.ZodArray<z.ZodString>;
            blankCols: z.ZodOptional<z.ZodArray<z.ZodNumber>>;
        }, z.core.$strict>>>;
        hint: z.ZodOptional<z.ZodString>;
        explanation: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>], "kind">>;
}, z.core.$strict>;
/** Strict Zod v4 schema for `roleplay_stage` widget specs. */
export declare const roleplaySpecSchema: z.ZodObject<{
    sceneTitle: z.ZodString;
    setting: z.ZodString;
    backdropStyle: z.ZodOptional<z.ZodEnum<{
        cafe: "cafe";
        office: "office";
        airport: "airport";
        clinic: "clinic";
        stage: "stage";
        study: "study";
        custom: "custom";
    }>>;
    backdropImageUrl: z.ZodOptional<z.ZodString>;
    learnerRole: z.ZodObject<{
        name: z.ZodString;
        role: z.ZodString;
        avatarLabel: z.ZodOptional<z.ZodString>;
        goal: z.ZodOptional<z.ZodString>;
        persona: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    partnerRole: z.ZodObject<{
        name: z.ZodString;
        role: z.ZodString;
        avatarLabel: z.ZodOptional<z.ZodString>;
        goal: z.ZodOptional<z.ZodString>;
        persona: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    turns: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        speaker: z.ZodEnum<{
            partner: "partner";
            learner: "learner";
            narrator: "narrator";
        }>;
        text: z.ZodString;
        translation: z.ZodOptional<z.ZodString>;
        reading: z.ZodOptional<z.ZodString>;
        feedback: z.ZodOptional<z.ZodString>;
        highlight: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>>;
    hideTranslations: z.ZodOptional<z.ZodBoolean>;
    phrasebook: z.ZodOptional<z.ZodArray<z.ZodObject<{
        phrase: z.ZodString;
        reading: z.ZodOptional<z.ZodString>;
        meaning: z.ZodString;
        usage: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>>>;
    objectives: z.ZodOptional<z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        label: z.ZodString;
        done: z.ZodOptional<z.ZodBoolean>;
    }, z.core.$strict>>>;
    suggestedReplies: z.ZodOptional<z.ZodArray<z.ZodString>>;
}, z.core.$strict>;
/**
 * Strictly validate a widget specification on the Host when `widgetType` is one of
 * the Wave 1 built-in micro-widgets. Unknown future widget types pass through as valid
 * JSON objects so Wave 2 or custom plugins remain forward-compatible.
 * @param widgetType - declared widget type identifier.
 * @param rawSpec - declarative JSON specification object.
 * @returns validated specification record.
 * @throws {CourseError} with code `COURSE_INVALID_INPUT` when validation fails.
 */
export declare function validateWidgetSpec(widgetType: string, rawSpec: Readonly<Record<string, JsonValue>>): Record<string, JsonValue>;
/**
 * Merge a `stage_patch` `specPatch` into an existing widget spec and validate the result.
 * @param widgetType - widget type identifier.
 * @param existingSpec - prior committed widget spec.
 * @param specPatch - incoming partial patch fields.
 * @returns merged and validated specification record.
 */
export declare function applyAndValidateWidgetPatch(widgetType: string, existingSpec: Readonly<Record<string, JsonValue>>, specPatch: Readonly<Record<string, JsonValue>>): Record<string, JsonValue>;
