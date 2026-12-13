---
description: "Interactive course plugin with explicit teaching state machine, universal multi-module stage tools, Host /course command, and browser interactive studio."
kind: "package-reference"
---

# @deepseek-ai/dsh-course

English | [中文](README.zh.md)

## Summary

This experimental plugin adds an interactive course service (`ctx.course`), a durable `plugin:course/state` Session projection, twelve lifecycle, stage, and learner-memory tools (`course_start_planning`, `course_commit_outline`, `course_complete`, `math_append_step`, `code_apply_patch`, `stage_mount_sim`, `stage_present`, `stage_patch`, `stage_layout`, `speak_beat`, `checkpoint_prompt`, `learner_memory`), a Host `/course [--quick] [topic]` slash command with attachment support, nine bundled pedagogy skills (core `interactive-course` plus eight domain skills and optional `customSkillsDir`), eight switchable pedagogy modes, dual-voice WSOLA speech playback and `ctx.speechToText` voice input, five synchronized course views (`Theater`, `Notes`, `Mindmap`, `Audio`, `Flashcards`) with offline Markdown/Anki CSV/HTML export, a cross-session Personal Learning Brain (`course-brain` via optional `ctx.storageDomain`) with FSRS spaced repetition and a global left-sidebar Learning Hub, optional Host `ctx.schedule` review reminders and `liveshare` co-study sharing, and a browser interactive stage in the right Sidebar supporting Annotated Canvas, Editable Multi-Language Lab, five lazy-loaded declarative Micro-Widgets (`whiteboard`, `mindmap`, `timeline`, `practice_cards`, `roleplay_stage`), Open Creative Studio, Source-Grounded Stage, and legacy STEM panes. Course pauses fork an isolated side Q&A Session so learner questions do not pollute the main course timeline.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Enable this plugin through [`@deepseek-ai/dsh-course-bundle`](../course-bundle/README.md), which mounts an isolated text-to-speech group alongside `@deepseek-ai/dsh-course`. Standalone deployments may also mount `@deepseek-ai/dsh-course` directly when `sessions`, `sessionProjections`, and `tools` are present; `agents` and `textToSpeech` are optional services resolved dynamically.

Configurable plugin limits in `cordis.yml`:

| Config | Default | Meaning |
| --- | --- | --- |
| `maxLatexBytes` | `16384` | Maximum UTF-8 byte length of one Math Board LaTeX step. |
| `maxCodeBytes` | `65536` | Maximum UTF-8 byte length of one Code Stage file buffer. |
| `maxSimBundleBytes` | `131072` | Maximum UTF-8 byte length of one Interactive Sim HTML bundle. |
| `maxSpokenScriptChars` | `600` | Maximum character count of one `speak_beat` narration. |
| `customSkillsDir` | *(unset)* | Optional filesystem directory loading custom user Markdown pedagogy skills (`*.md`). |

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Maintainer details — click to expand</summary>

[`src/index.ts`](src/index.ts) registers `CourseService` (`ctx.course`), the `course` Session projection ([`src/projection.ts`](src/projection.ts)), the cross-session Personal Learning Brain (`course-brain`, [`src/brain-store.ts`](src/brain-store.ts)) and FSRS v4.5 scheduler ([`src/fsrs.ts`](src/fsrs.ts)), take-away exporters ([`src/export.ts`](src/export.ts)), the Host `/course [--quick] [topic]` command ([`src/command.ts`](src/command.ts)), the sandboxed multi-language lab runner ([`src/lab-runner.ts`](src/lab-runner.ts)), dual-voice TTS and optional `ctx.speechToText` helpers ([`src/tts-host.ts`](src/tts-host.ts)), the Wave 1 Micro-Widget protocol, Zod schemas, and vision snapshot attachment helper ([`src/widget-protocol.ts`](src/widget-protocol.ts), [`src/widget-schemas.ts`](src/widget-schemas.ts), [`src/widget-vision.ts`](src/widget-vision.ts)), nine bundled skills plus optional `customSkillsDir` ([`src/prompts.ts`](src/prompts.ts)), and the twelve lifecycle, teaching, and learner-memory tools ([`src/tools.ts`](src/tools.ts)). Every transition runs through the pure state machine (`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT | COMPLETED`, [`src/state-machine.ts`](src/state-machine.ts)), supports instant fast-launch (`IDLE -> TEACHING`), collaborative outline chapters during `PLANNING`, 8 pedagogy modes, ambient steering cues, 3-level progressive checkpoint hints, and `WIDGET_USER_ACTION` learner updates, and appends one compact `plugin:course/state` record. Raising a hand opens an intent popover ([`CourseRaiseHandPopover`](src/client/stage/CoursePanels.tsx)) and invokes `forkCourseQaSession` ([`src/qa-fork.ts`](src/qa-fork.ts)), which uses `ReadonlySessionData.fork` and `ctx.agents.createFromData` to create a `side` child Session with its inbox cleared and the circled context enqueued as its first question. The browser entry ([`src/client/index.ts`](src/client/index.ts)) mounts the Typert `course` Remote, registers eight-language `course` dictionaries, decorates `/course` for synchronous audio unlock, mounts WSOLA pitch-preserving playback ([`src/client/audio/wsola.ts`](src/client/audio/wsola.ts)), microphone voice capture ([`src/client/audio/voice-recorder.ts`](src/client/audio/voice-recorder.ts)), `plugins.bundle.config` audio preferences ([`CourseBundleSettings`](src/client/stage/CourseBundleSettings.tsx)), the global left-sidebar Learning Hub (`main`, `sidebar.panellist`, `sidebar.panellist.trailing`, [`LearningHubPage`](src/client/hub/LearningHub.tsx)), compact `tool.call.toolview` cards, a `conversation.input.dock` status strip, a `conversation.chat.selection-actions` button, and a `course.openStage` shortcut, and renders [`CourseStageTab`](src/client/stage/CourseStage.tsx) with 5 synchronized views ([`CourseMultiView`](src/client/stage/CourseMultiView.tsx)), [`DynamicStageSurface`](src/client/stage/DynamicStageSurface.tsx) (`AnnotatedCanvas`, editable/diff `CodeStage`, lazy-loaded [`WidgetRegistry`](src/client/widgets/WidgetRegistry.tsx) chunks, Open Creative Studio `SimStage`, and `SourceStage`), live beat scrubbing, searchable transcript drawer, fullscreen/floating toggles, and optional LiveShare co-study sharing.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Interactive course bundle](../course-bundle/README.md) — optional bundle composition and isolation.
- [Evolution roadmap](ROADMAP.md) — staged plan toward a universal multi-discipline learning studio.
- [Experimental packages](../README.md) — publication and isolation policy.

-----

<a id="model-experience"></a>
## Model Experience

### Teaching tools and course messages

#### What the model sees

While `@deepseek-ai/dsh-course` is loaded, three lifecycle tools (`course_start_planning`, `course_commit_outline`, `course_complete`), eight teaching tools (`math_append_step`, `code_apply_patch`, `stage_mount_sim`, `stage_present`, `stage_patch`, `stage_layout`, `speak_beat`, `checkpoint_prompt`), and one cross-session learner-memory tool (`learner_memory`) appear in the tool schema catalog. Calling any teaching tool outside `TEACHING` returns a `COURSE_TOOL_FORBIDDEN_IN_STATE` tool error. In `TEACHING`, each tool returns a short confirmation message, and `checkpoint_prompt` concludes the current turn until the learner responds; `course_complete` transitions to `COMPLETED`, extracts FSRS review cards into `course-brain`, and keeps the stage reviewable with zero additional system-prompt cost. During `PLANNING` and `TEACHING`, compact pedagogy-mode guidance, recent learner steering cues, and `course-brain` profile/analogy summaries are injected on `agent/pre-step` (remaining empty in `IDLE`). Checkpoint answers, lab submissions, outline confirmations, and optional post-Q&A summaries enter the Session as `course`-sourced user messages; `plugin:course/state` records remain outside derived model messages.

#### Token effect

Adds the twelve tool schemas to each model request when the plugin is enabled, plus brief phase instructions, active pedagogy/steering cues, and learner-memory summaries during `PLANNING`/`TEACHING`/`CHECKPOINT`/`PAUSED_QA`, brief tool results during `TEACHING`, and short `course`-sourced user messages after checkpoints, outline confirmations, lab submissions, or Q&A summaries.

#### KV Cache effect

Tool schemas stay constant for the life of the loaded plugin, preserving prompt-prefix caching across turns; `plugin:course/state` records do not enter derived messages.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Wave 2 specialized widgets remain optional future work** — Wave 1 micro-widgets (`whiteboard`, `mindmap`, `timeline`, `practice_cards`, `roleplay_stage`), full-duplex voice, dual-voice WSOLA playback, 8 pedagogy modes, 5 synchronized views, offline export, Personal Learning Brain (`course-brain`), FSRS spaced repetition, and Learning Hub are live; specialized Wave 2 widgets (`music_studio`, `board_game`) can be composed on demand via Open Creative Studio (`studio`) or added later.
- **Optional Host services degrade gracefully** — `ctx.speechToText`, `ctx.storageDomain`, `ctx.schedule`, and `ctx.liveshareShares` are dynamically resolved; when absent, microphone capture falls back to browser `SpeechRecognition`, `course-brain` runs in memory, scheduling reports `schedule-unavailable`, and the Co-Study button stays hidden.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer details — click to expand</summary>

Unit tests under `tests/` cover the state machine, twelve lifecycle, universal stage, and learner-memory tools, Host `/course` command, sandboxed multi-language lab runner, Wave 1 Micro-Widget Zod validation, incremental `stage_patch` merging, vision-channel PNG snapshot attachments, lazy client widget suites, nine bundled pedagogy skills plus custom skill directories, dual-voice routing, WSOLA pitch-preserving time scaling, WAV microphone capture, `CourseBundleSettings`, 5 synchronized views, offline Markdown/Anki CSV/HTML export, FSRS v4.5 scheduling, `CourseBrainStore` persistence, `LearningHubPage`, Host `ctx.schedule` & `liveshareShares` integration, Cordis loader lifecycle, CodeMirror patching and diff/editable modes, sandbox iframe `dsh-course-sim/v1` protocol and Creative Studio controls, Annotated Canvas and Source Stage, `N+1` TTS prefetch queue, live beat scrubbing, workspace slot views, and real `ReadonlySessionData.fork` + `ctx.agents.createFromData` Q&A isolation.

</details>
