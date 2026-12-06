---
description: "互动数理与编程课程插件，提供显式教学状态机、五个舞台工具与浏览器三合一课程舞台。"
kind: "package-reference"
---

# @deepseek-ai/dsh-course

[English](README.md) | 中文

## 概述

这个实验插件提供互动课程服务（`ctx.course`）、持久化 `plugin:course/state` 会话投影、五个教学工具（`math_append_step`、`code_apply_patch`、`stage_mount_sim`、`speak_beat`、`checkpoint_prompt`），以及右侧栏中的浏览器三合一课程舞台（公式黑板、代码演练场、交互仿真）。课堂举手会分支出独立的侧栏答疑子会话，避免学生提问污染主课时间线。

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

建议通过 [`@deepseek-ai/dsh-course-bundle`](../course-bundle/README.zh.md) 启用此插件，该 Bundle 会在隔离分组中同时挂载语音合成服务与 `@deepseek-ai/dsh-course`。在独立部署中，只要存在 `sessions`、`sessionProjections` 与 `tools`，也可直接挂载 `@deepseek-ai/dsh-course`；`agents` 与 `textToSpeech` 为按需动态解析的可选服务。

`cordis.yml` 中的可配置上限：

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `maxLatexBytes` | `16384` | 单个公式黑板 LaTeX 步骤的最大 UTF-8 字节数。 |
| `maxCodeBytes` | `65536` | 单个代码演练场文件缓冲区的最大 UTF-8 字节数。 |
| `maxSimBundleBytes` | `131072` | 单个交互仿真 HTML 包的最大 UTF-8 字节数。 |
| `maxSpokenScriptChars` | `600` | 单条 `speak_beat` 口语讲稿的最大字符数。 |

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>维护者细节 — 点击展开</summary>

[`src/index.ts`](src/index.ts) 注册 `CourseService`（`ctx.course`）、`course` 会话投影（[`src/projection.ts`](src/projection.ts)）与五个教学工具（[`src/tools.ts`](src/tools.ts)）。每次状态转移都经由纯函数状态机（`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT`，[`src/state-machine.ts`](src/state-machine.ts)）校验，并向会话日志追加一条 `plugin:course/state` 记录。举手提问调用 `forkCourseQaSession`（[`src/qa-fork.ts`](src/qa-fork.ts)），通过 `ReadonlySessionData.fork` 与 `ctx.agents.createFromData` 创建 `side` 子会话，清空继承收件箱并将圈选上下文作为首条问题入队。浏览器入口（[`src/client/index.ts`](src/client/index.ts)）注册八种语言的 `course` 词典、右侧栏 `course-stage` 标签类型（`keepMounted: true`）以及 [`CourseStageTab`](src/client/stage/CourseStage.tsx)，后者订阅 `useProjection('course')` 并在无后端课程激活时回退到本地 Mock 节拍播放器。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [互动课程 Bundle](../course-bundle/README.zh.md) — 可选 Bundle 编排与服务隔离方式。
- [实验包](../README.zh.md) — 发布与隔离策略。

-----

<a id="model-experience"></a>
## 模型体验

### 教学工具与课程消息

#### 模型可见内容

加载 `@deepseek-ai/dsh-course` 后，五个教学工具（`math_append_step`、`code_apply_patch`、`stage_mount_sim`、`speak_beat`、`checkpoint_prompt`）会进入工具声明目录。在 `TEACHING` 之外调用任意工具都会返回 `COURSE_TOOL_FORBIDDEN_IN_STATE` 工具错误。在 `TEACHING` 阶段，各工具返回简短确认文本，`checkpoint_prompt` 会结束当前回合以等待学生作答。检查点回答与可选的答疑摘要以 `course` 来源的用户消息进入会话；`plugin:course/state` 记录不进入派生模型消息。

#### Token 影响

启用插件后，每次模型请求会增加五个工具的 Schema 开销，并在 `TEACHING` 期间增加简短工具结果，以及检查点作答或答疑摘要对应的短用户消息。

#### KV 缓存影响

工具 Schema 在插件加载期间保持不变，不影响跨轮提示前缀缓存；`plugin:course/state` 记录不进入派生消息。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **远程 RPC 接线待完成** — `CourseService` 尚未暴露 Typert `@Remote` 端点，实时模式下浏览器操作还不能直接触发宿主 `raiseHand`、`submitCheckpoint` 或流式 PCM 音频播放。
- **生命周期工具与教学提示词待接入** — 从聊天直接进入 `PLANNING` 与 `TEACHING` 所需的 `/course` 命令与生命周期工具安排在后续阶段实现。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者细节 — 点击展开</summary>

`tests/` 下的单元测试覆盖状态机、五个工具、Cordis Loader 生命周期、CodeMirror 增量补丁、沙盒 iframe `dsh-course-sim/v1` 协议、`N+1` TTS 预取队列以及基于真实 `ReadonlySessionData.fork` + `ctx.agents.createFromData` 的答疑隔离。

</details>
