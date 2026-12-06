---
description: "启用实验性的互动数理与编程课程，并附带独立隔离的语音合成服务组。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-course-bundle

[English](README.md) | 中文

## 概述

这个可选 Bundle 在隔离的 `textToSpeech` 分组中组合了[互动课程插件](../course/README.zh.md)、[合成注册表](../text-to-speech/README.zh.md)和[DeepSeek 云端合成](../text-to-speech-deepseek/README.zh.md)。云端语音合成共享用户的 DeepSeek 账号登录或 API Key，按提交字符计费；无云端凭据时，舞台自动降级为浏览器语音合成或静音节奏播放。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

在 **插件** 页面启用该 Bundle，或将其添加到 profile 中。该 Bundle 会挂载互动课程服务（`ctx.course`）、五个教学工具、右侧栏 `course-stage` 标签页，以及配置了 `defaultProvider: deepseek-tts` 的隔离语音合成组。即使与 [`@deepseek-ai/dsh-read-aloud-bundle`](../read-aloud-bundle/README.zh.md) 同时开启，也不会出现 entry ID 重复或语音 Provider 注册冲突。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>维护者细节 — 点击展开</summary>

[`cordis.patch.yml`](cordis.patch.yml) 插入一个带 `isolate: { textToSpeech: true }` 的 `cordis:group` 行（`optional-course`），内含三个子条目：`course-text-to-speech`（`@deepseek-ai/dsh-text-to-speech`，`defaultProvider: deepseek-tts`）、`course-text-to-speech-deepseek`（`@deepseek-ai/dsh-text-to-speech-deepseek`）与 `course`（`@deepseek-ai/dsh-course`）。仅隔离 `textToSpeech` 既避免了与 `read-aloud-bundle` 冲突，又能共享根上下文的 `deepseekAuth`、`sessions`、`sessionProjections`、`tools`、`agents`，并把 `ctx.course` 发布到根上下文。包入口在运行时不导出任何内容。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [互动课程插件](../course/README.zh.md) — 状态机、五个教学工具与浏览器舞台实现。
- [语音朗读 Bundle](../read-aloud-bundle/README.zh.md) — 同样使用 DeepSeek 云端合成的实验 Bundle。

-----

<a id="model-experience"></a>
## 模型体验

### 组合的教学工具

#### 模型可见内容

全部面向模型的工具声明（`math_append_step`、`code_apply_patch`、`stage_mount_sim`、`speak_beat`、`checkpoint_prompt`）及 `course` 来源的后续消息均委托给 [`@deepseek-ai/dsh-course`](../course/README.zh.md#model-experience)。组合的语音合成行只返回临时音频，不进入模型请求。

#### Token 影响

与 [`@deepseek-ai/dsh-course`](../course/README.zh.md#model-experience) 一致；语音合成行不增加任何 Token。

#### KV 缓存影响

与 [`@deepseek-ai/dsh-course`](../course/README.zh.md#model-experience) 一致；语音合成行不修改模型请求。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **远程 RPC 与流式语音待接线** — 浏览器到宿主的流式 PCM 传输、实时子会话答疑嵌入以及 `/course` 生命周期工具安排在后续阶段完成。
- **独立音色配置** — 由于 `course-text-to-speech` 与 `read-aloud-bundle` 相互隔离，在语音朗读中保存的音色偏好不会自动同步到 `course-text-to-speech`。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者细节 — 点击展开</summary>

完整 Web 端到端测试与发布打包计划见 [`../course/PLAN-NEXT.md`](../course/PLAN-NEXT.md)。

</details>
