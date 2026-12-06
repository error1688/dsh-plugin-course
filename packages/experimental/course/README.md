---
description: "Interactive math and programming course plugin with explicit teaching state machine, five stage tools, and browser tri-pane stage."
kind: "package-reference"
---

# @deepseek-ai/dsh-course

English | [中文](README.zh.md)

## Summary

This experimental plugin adds an interactive course service (`ctx.course`), a durable `plugin:course/state` Session projection, five teaching tools (`math_append_step`, `code_apply_patch`, `stage_mount_sim`, `speak_beat`, `checkpoint_prompt`), and a browser tri-pane stage (Math Board, Code Stage, Interactive Sim) in the right Sidebar. Course pauses fork an isolated side Q&A Session so learner questions do not pollute the main course timeline.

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

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Maintainer details — click to expand</summary>

[`src/index.ts`](src/index.ts) registers `CourseService` (`ctx.course`), the `course` Session projection ([`src/projection.ts`](src/projection.ts)), and the five teaching tools ([`src/tools.ts`](src/tools.ts)). Every transition runs through the pure state machine (`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT`, [`src/state-machine.ts`](src/state-machine.ts)) and appends one `plugin:course/state` record. Raising a hand calls `forkCourseQaSession` ([`src/qa-fork.ts`](src/qa-fork.ts)), which uses `ReadonlySessionData.fork` and `ctx.agents.createFromData` to create a `side` child Session with its inbox cleared and the circled context enqueued as its first question. The browser entry ([`src/client/index.ts`](src/client/index.ts)) registers the `course` locale dictionaries across eight languages, the `course-stage` right-Sidebar tab (`keepMounted: true`), and [`CourseStageTab`](src/client/stage/CourseStage.tsx), which subscribes to `useProjection('course')` and falls back to a local mock beat player when no course is active.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Interactive course bundle](../course-bundle/README.md) — optional bundle composition and isolation.
- [Experimental packages](../README.md) — publication and isolation policy.

-----

<a id="model-experience"></a>
## Model Experience

### Teaching tools and course messages

#### What the model sees

While `@deepseek-ai/dsh-course` is loaded, five teaching tools (`math_append_step`, `code_apply_patch`, `stage_mount_sim`, `speak_beat`, `checkpoint_prompt`) appear in the tool schema catalog. Calling any of them outside `TEACHING` returns a `COURSE_TOOL_FORBIDDEN_IN_STATE` tool error. In `TEACHING`, each tool returns a short confirmation message, and `checkpoint_prompt` concludes the current turn until the learner responds. Checkpoint answers and optional post-Q&A summaries enter the Session as `course`-sourced user messages; `plugin:course/state` records remain outside derived model messages.

#### Token effect

Adds the five tool schemas to each model request when the plugin is enabled, plus brief tool results during `TEACHING` and short `course`-sourced user messages after checkpoints or Q&A summaries.

#### KV Cache effect

Tool schemas stay constant for the life of the loaded plugin, preserving prompt-prefix caching across turns; `plugin:course/state` records do not enter derived messages.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Remote RPC wiring pending** — `CourseService` does not yet expose Typert `@Remote` endpoints, so browser actions in Live mode do not yet invoke Host `raiseHand`, `submitCheckpoint`, or streaming PCM audio directly.
- **Lifecycle tools and teaching prompt pending** — entering `PLANNING` and `TEACHING` from chat requires `/course` and lifecycle tools planned for later phases.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer details — click to expand</summary>

Unit tests under `tests/` cover the state machine, five tools, Cordis loader lifecycle, CodeMirror patching, sandbox iframe `dsh-course-sim/v1` protocol, `N+1` TTS prefetch queue, and real `ReadonlySessionData.fork` + `ctx.agents.createFromData` Q&A isolation.

</details>
