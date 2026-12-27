---
description: "Enable experimental interactive learning courses with an isolated speech synthesis group."
kind: "package-bundle"
---

# @deepseek-ai/dsh-course-bundle

English | [中文](README.zh.md)

## Summary

This optional bundle composes the [interactive course plugin](../course/README.md) with the [synthesis registry](../text-to-speech/README.md) and the [DeepSeek cloud synthesizer](../text-to-speech-deepseek/README.md) inside an isolated `textToSpeech` group. Cloud speech synthesis shares the user's DeepSeek account sign-in or API key and is billed per submitted character; without cloud credentials, the stage falls back to browser speech synthesis or silent cadence playback.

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

Enable the bundle in **Plugins** or attach it to a profile. The bundle mounts the interactive course service (`ctx.course`), progressively disclosed teaching and learner-memory tools, the `/course` slash command, the right-Sidebar `course-stage` studio and global Learning Hub, and an isolated speech synthesis group configured with `defaultProvider: deepseek-tts`. Enabling this bundle alongside [`@deepseek-ai/dsh-read-aloud-bundle`](../read-aloud-bundle/README.md) causes no entry-ID or synthesis-provider collision.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Maintainer details — click to expand</summary>

[`cordis.patch.yml`](cordis.patch.yml) inserts one `cordis:group` row (`optional-course`) with `isolate: { textToSpeech: true }` containing three child entries: `course-text-to-speech` (`@deepseek-ai/dsh-text-to-speech`, `defaultProvider: deepseek-tts`), `course-text-to-speech-deepseek` (`@deepseek-ai/dsh-text-to-speech-deepseek`), and `course` (`@deepseek-ai/dsh-course`). Isolating only `textToSpeech` prevents collisions with `read-aloud-bundle` while still sharing root `deepseekAuth`, `sessions`, `sessionProjections`, `tools`, `agents`, and publishing `ctx.course` on the root context. The package entry exports nothing at runtime.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Interactive course plugin](../course/README.md) — state machine, universal stage tools, Personal Learning Brain, and browser studio.
- [Read-aloud bundle](../read-aloud-bundle/README.md) — sibling experimental bundle using DeepSeek cloud synthesis.

-----

<a id="model-experience"></a>
## Model Experience

### Bundled teaching tools

#### What the model sees

Delegates all model-visible progressive tool declarations (`course_start_planning`, `course_commit_outline`, `course_complete`, `stage_present`, `stage_patch`, `stage_layout`, `speak_beat`, `checkpoint_prompt`, `learner_memory`, `course_review_due`, and optional legacy STEM tools) and `course`-sourced follow-up messages to [`@deepseek-ai/dsh-course`](../course/README.md#model-experience). The bundled synthesis rows return transient audio outside model requests.

#### Token effect

Matches [`@deepseek-ai/dsh-course`](../course/README.md#model-experience); the synthesis rows add zero tokens.

#### KV Cache effect

Matches [`@deepseek-ai/dsh-course`](../course/README.md#model-experience); the synthesis rows do not modify model requests.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Standalone voice setting** — because `course-text-to-speech` is isolated from `read-aloud-bundle`, voice selection saved on `read-aloud` does not automatically synchronize with `course-text-to-speech`.
- **Optional Host services and TeX Live** — `ctx.speechToText`, `ctx.storageDomain`, `ctx.schedule`, and `ctx.liveshareShares` are not bundled here and activate automatically when mounted by the profile. Compiling `tikz_diagram` SVGs and `latex_pdf` handouts optionally uses host TeX Live (`lualatex`, `ctex`, `txfonts`, `tikz`, `pgfplots`, and `pdftocairo`/`dvisvgm`), degrading to `source-only` and `.tex` export when absent.

-----

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer details — click to expand</summary>

See [`@deepseek-ai/dsh-course`](../course/README.md#understand-the-implementation) for service architecture and configuration limits.

</details>
