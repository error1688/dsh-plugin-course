---
description: "Interactive course plugin with explicit teaching state machine, universal multi-module stage tools, Host /course command, and browser interactive studio."
kind: "package-reference"
---

# @deepseek-ai/dsh-course

English | [中文](README.zh.md)

## Summary

This experimental plugin provides an interactive course service (`ctx.course`), a durable `plugin:course/state` Session projection, progressively disclosed lifecycle, stage, and learner-memory tools, a Host `/course [--quick] [topic]` slash command, nine bundled pedagogy skills, dual-voice WSOLA playback with optional Host speech-to-text, five synchronized course views with offline export, a cross-session Personal Learning Brain with FSRS spaced repetition, and a browser interactive studio in the right Sidebar. Raising a hand forks an isolated side Q&A Session so learner questions never alter the main course timeline.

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

Enable this plugin through [`@deepseek-ai/dsh-course-bundle`](../course-bundle/README.md), which mounts an isolated text-to-speech group alongside `@deepseek-ai/dsh-course`. Standalone deployments may also mount `@deepseek-ai/dsh-course` directly when `sessions`, `sessionProjections`, and `tools` are present; `agents`, `textToSpeech`, `speechToText`, `storageDomain`, `schedule`, and `liveshareShares` are optional services resolved dynamically.

Configurable plugin limits in `cordis.yml`:

| Config | Default | Meaning |
| --- | --- | --- |
| `maxLatexBytes` | `8192` | Maximum UTF-8 byte length of one Math Board LaTeX step. |
| `maxCodeBytes` | `262144` | Maximum UTF-8 byte length of one Code Stage or Lab file buffer. |
| `maxSimBundleBytes` | `262144` | Maximum UTF-8 byte length of one Interactive Sim or Studio HTML bundle. |
| `maxSpokenScriptChars` | `600` | Maximum character count of one `speak_beat` narration. |
| `sttMaxWavBytes` | `10485760` | Maximum decoded WAV byte length accepted by `course.transcribeVoice`. |
| `sttMaxDurationSeconds` | `120` | Maximum WAV recording duration in seconds accepted by `course.transcribeVoice`. |
| `sttRateLimitMaxRequests` | `20` | Maximum `course.transcribeVoice` requests permitted per sliding rate-limit window. |
| `sttRateLimitWindowMs` | `60000` | Sliding rate-limit window duration in milliseconds for `course.transcribeVoice`. |
| `labRunTimeoutMs` | `10000` | Execution timeout in milliseconds for Host `ctx.shell` lab runs. |
| `labRunMaxOutputBytes` | `32768` | Maximum captured stdout/stderr bytes for Host `ctx.shell` lab runs. |
| `widgetSnapshotMaxBytes` | `1500000` | Maximum decoded image bytes accepted for widget visual snapshots. |
| `coStudyDefaultTtlMinutes` | `120` | Default time-to-live in minutes for newly created LiveShare co-study links. |
| `enableLegacyStemTools` | `true` | Whether to disclose legacy STEM stage tools (`math_append_step`, `code_apply_patch`, `stage_mount_sim`) alongside universal stage tools during teaching. |
| `customSkillsDir` | *(unset)* | Optional filesystem directory loading custom user Markdown pedagogy skills (`*.md`). |
| `latexCompileTimeoutMs` | `15000` | Execution timeout in milliseconds for Host LuaLaTeX compilation. |
| `maxTikzBytes` | `32768` | Maximum UTF-8 byte length of a single TikZ diagram snippet. |
| `maxLatexOutputBytes` | `5242880` | Maximum byte size of compiled LuaLaTeX SVG or PDF output. |
| `enableLatexCompiler` | `true` | Whether Host LuaLaTeX/TikZ compilation and PDF export are enabled. |

### LiveShare viewer-safe endpoints

When sharing a course Session via LiveShare, co-study links default to `sessionMode: 'view'`, `allowsFork: false` (explicit opt-in), and a 120-minute TTL. Only the read and playback endpoints (`course/getLatexStatus`, `course/getCoStudyStatus`, `course/synthesizeBeat`, `course/followTtsStatus`, `course/followSttStatus`, and `course/exportCourse` for `markdown`, `anki_csv`, `offline_html`, and `latex_tex`) are viewer-safe; `course/exportCourse` with `format: 'latex_pdf'` spawns `lualatex` on the Host and is owner-only alongside every mutating, lab execution, personal-brain, review-schedule, and billable speech endpoint (`runLabCode`, `scheduleReview`, `getBrainSnapshot`, `followBrain`, `clearBrain`, `deleteBrainEntry`, `transcribeVoice`, `startCourse`, `raiseHand`, `nudgeStalledCourse`, etc.), enforced with `course/owner-only`. Never expose owner-only endpoints to LiveShare viewers.

### Learner data storage and cleanup

Personal Learning Brain data (profile, mastery graph, course library, compact historical course snapshots, FSRS flashcards, and plugin-managed review schedule IDs) is stored in plaintext with `0700`/`0600` permissions under `<DSH_HOME>/storages/course_brain`. Browser audio and reminder UI preferences are stored in `localStorage` (`dsh-course:*`), per-session state lives in Session logs (`plugin:course/state`), and scheduled daily reviews live in `ctx.schedule`. Delete individual items or erase all data in **Learning Hub -> Profile** (`course.deleteBrainEntry` / `course.clearBrain`, which also cancels plugin-managed review schedules) and **Learning Hub -> Reviews** (`course.cancelReviewSchedule`). Because `dsh plugin remove` does not wipe plugin storage domains or external Host schedules, manually remove `<DSH_HOME>/storages/course_brain` and check **Schedules** after uninstalling if you want zero residual data.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Maintainer details — click to expand</summary>

[`src/index.ts`](src/index.ts) registers `CourseService` (`ctx.course`), the `course` Session projection ([`src/projection.ts`](src/projection.ts)), the cross-session Personal Learning Brain (`course-brain`, [`src/brain-store.ts`](src/brain-store.ts)) and FSRS v4.5 scheduler ([`src/fsrs.ts`](src/fsrs.ts)), course exporters including LuaLaTeX `.tex` and PDF handouts ([`src/export.ts`](src/export.ts), [`src/latex-export.ts`](src/latex-export.ts)), the sandboxed Host LuaLaTeX/TikZ compiler ([`src/latex-compiler.ts`](src/latex-compiler.ts)), the Host `/course [--quick] [topic]` command ([`src/command.ts`](src/command.ts)), the sandboxed multi-language lab runner ([`src/lab-runner.ts`](src/lab-runner.ts)), dual-voice TTS and optional `ctx.speechToText` transcription bridges ([`src/tts-host.ts`](src/tts-host.ts)), Wave 1 declarative widget protocol, Zod validators, and visual snapshot attachment persistence ([`src/widget-protocol.ts`](src/widget-protocol.ts), [`src/widget-schemas.ts`](src/widget-schemas.ts), [`src/widget-vision.ts`](src/widget-vision.ts)), nine bundled skills plus optional `customSkillsDir` ([`src/prompts.ts`](src/prompts.ts)), and progressively disclosed tools on `AgentToolRegistry` ([`src/tools.ts`](src/tools.ts)). Every transition is validated by the pure state machine (`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT | COMPLETED`, [`src/state-machine.ts`](src/state-machine.ts)) and committed as a compact `plugin:course/state` record. Raising a hand calls `forkCourseQaSession` ([`src/qa-fork.ts`](src/qa-fork.ts)) via `ReadonlySessionData.fork` + `ctx.agents.createFromData`, clears inherited inbox and session control state (`todos`, `plan`, `goal`), inherits model/reasoning effort and `agentPreset`, attaches the child to the source Workspace, and guards all course tools at `tools/pre-execute`. The browser entry ([`src/client/index.ts`](src/client/index.ts)) mounts the Typert `course` Remote with reconnecting `ctx.remote.$stream` status/brain mirrors, registers eight-language `course` dictionaries, decorates `/course` to unlock audio, wires the WSOLA player, opaque-origin sandboxed JS lab runner, microphone capture, plugin settings card, global Learning Hub, and [`CourseStageTab`](src/client/stage/CourseStage.tsx).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Interactive course bundle](../course-bundle/README.md) — optional bundle composition and service isolation.
- [Experimental packages](../README.md) — publication and isolation policy.

-----

<a id="model-experience"></a>
## Model Experience

### Teaching tools and course messages

#### What the model sees

Tools are disclosed progressively per Agent through `AgentToolRegistry`. In `IDLE`, normal Sessions see only the compact `course_start_planning` entry tool, and `side`/`subagent` Sessions see zero course tools. Once a Session enters `PLANNING` or `TEACHING`, the remaining lifecycle, universal stage (`stage_present`, `stage_patch`, `stage_layout`, `speak_beat`, `checkpoint_prompt`), `learner_memory`, `course_review_due`, and optional legacy STEM tools are disclosed and retained for the rest of the course Session to preserve prompt prefix caching. Tool mutations enforce per-call `exec.callId` idempotency and phase guards (`COURSE_TOOL_FORBIDDEN_IN_STATE`). During `PLANNING` and `TEACHING`, the `course:phase-guidance` prompt section injects active pedagogy guidance, recent steering cues, and `course-brain` profile/analogy context wrapped in an untrusted-data boundary notice while remaining empty in `IDLE` and `COMPLETED`.

#### Token effect

Idle non-course chats pay only the single compact `course_start_planning` declaration; `side` and `subagent` Sessions pay zero tokens. Active course Sessions add the disclosed stage tool schemas, short phase guidance, and compact tool confirmations or learner follow-ups.

#### KV Cache effect

Idle Sessions keep a stable single-tool prefix; once a Session enters a course, the disclosed tool set remains fixed across `PLANNING`, `TEACHING`, `CHECKPOINT`, `PAUSED_QA`, and `COMPLETED` so cross-turn prompt prefix caches are preserved. `plugin:course/state` records do not enter derived model messages.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Optional Wave 2 vertical widgets** — Wave 1 covers `whiteboard`, `mindmap`, `timeline`, `practice_cards`, `roleplay_stage`, and `tikz_diagram`; additional domain widgets such as `music_studio` and `board_game` can be rendered via `studio` or added incrementally.
- **Optional Host service and TeX Live degradation** — `ctx.speechToText`, `ctx.storageDomain`, `ctx.schedule`, and `ctx.liveshareShares` resolve dynamically; when absent, voice capture falls back to browser `SpeechRecognition`, `course-brain` runs in memory, scheduling returns `schedule-unavailable`, and co-study sharing stays hidden. Compiling `tikz_diagram` vector SVGs and `latex_pdf` handouts requires `lualatex`, `txfonts`, `tikz`, and `pdftocairo`/`dvisvgm` (plus `pgfplots` for plots and `ctex` for Chinese); when unavailable or disabled (`enableLatexCompiler: false`), `tikz_diagram` degrades to `source-only`, `latex_tex` export remains available, and `latex_pdf` returns `course/latex-failed`.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer details — click to expand</summary>

Unit tests under `tests/` cover the state machine, progressive tool disclosure and `callId` idempotency, Host `/course` command, sandboxed lab execution (Host `ctx.shell` and opaque-origin browser iframe), Wave 1 widget schemas and visual PNG/JPEG/WebP snapshot validation, dual-voice Host-owned sample synthesis and WAV container validation, WSOLA time-scaling, `CourseBundleSettings`, multi-view switching and localized exports, FSRS v4.5 scheduling, `CourseBrainStore` persistence, `LearningHubPage`, reconnecting client streams, and isolated Q&A Session forking with handle disposal.

</details>
