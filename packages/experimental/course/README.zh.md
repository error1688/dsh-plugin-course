---
description: "互动课程插件，提供显式教学状态机、通用多模块舞台工具、宿主 /course 命令与浏览器互动学习剧场。"
kind: "package-reference"
---

# @deepseek-ai/dsh-course

[English](README.md) | 中文

## 概述

这个实验插件提供互动课程服务（`ctx.course`）、持久化 `plugin:course/state` 会话投影、十二个生命周期、教学舞台与学习者记忆工具（`course_start_planning`、`course_commit_outline`、`course_complete`、`math_append_step`、`code_apply_patch`、`stage_mount_sim`、`stage_present`、`stage_patch`、`stage_layout`、`speak_beat`、`checkpoint_prompt`、`learner_memory`）、支持附件与极速开课的宿主 `/course [--quick] [topic]` 命令、九个内置教学法 Skill（核心 `interactive-course`、八个学科教学法 Skill 及可选 `customSkillsDir`）、八种可切换教学法模式、双声线 WSOLA 保调倍速播报与 `ctx.speechToText` 语音输入、五视图同课切换（剧场、讲义、导图、双人音频、闪卡）与 Markdown/Anki CSV/离线 HTML 导出、基于可选 `ctx.storageDomain` 的跨会话个人学习大脑（`course-brain`）与 FSRS 间隔重复、左侧全局学习中心、可选宿主 `ctx.schedule` 复习调度与 `liveshare` 共学共享，以及右侧栏中支持精读批注板、多语言可编辑代码工坊、五个按需懒加载声明式微组件（`whiteboard`、`mindmap`、`timeline`、`practice_cards`、`roleplay_stage`）、开放式创意工坊、真实资料同台与经典数理面板的浏览器互动舞台。课堂举手会分支出独立的侧栏答疑子会话，避免学生提问污染主课时间线。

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
| `customSkillsDir` | *（未设置）* | 可选本地目录，自动加载用户自定义的 Markdown 学科教学法 Skill（`*.md`）。 |

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>维护者细节 — 点击展开</summary>

[`src/index.ts`](src/index.ts) 注册 `CourseService`（`ctx.course`）、`course` 会话投影（[`src/projection.ts`](src/projection.ts)）、跨会话个人学习大脑（`course-brain`，[`src/brain-store.ts`](src/brain-store.ts)）与 FSRS v4.5 间隔重复调度器（[`src/fsrs.ts`](src/fsrs.ts)）、课件导出器（[`src/export.ts`](src/export.ts)）、宿主 `/course [--quick] [topic]` 命令（[`src/command.ts`](src/command.ts)）、沙盒多语言实操运行器（[`src/lab-runner.ts`](src/lab-runner.ts)）、双声线 TTS 与可选 `ctx.speechToText` 转写桥接（[`src/tts-host.ts`](src/tts-host.ts)）、首批声明式微组件协议、Zod 校验与视觉快照附件通道（[`src/widget-protocol.ts`](src/widget-protocol.ts)、[`src/widget-schemas.ts`](src/widget-schemas.ts)、[`src/widget-vision.ts`](src/widget-vision.ts)）、九个内置 Skill 与可选 `customSkillsDir`（[`src/prompts.ts`](src/prompts.ts)）以及十二个生命周期、教学及学习记忆工具（[`src/tools.ts`](src/tools.ts)）。每次状态转移都经由纯函数状态机（`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT | COMPLETED`，[`src/state-machine.ts`](src/state-machine.ts)）校验，支持极速直达授课（`IDLE -> TEACHING`）、`PLANNING` 阶段协作式章节大纲勾选、八种教学法模式、体感实时调节信号、三级渐进检查点提示与 `WIDGET_USER_ACTION` 学习者互动更新，并向会话日志追加一条紧凑的 `plugin:course/state` 记录。举手提问会弹出快捷意图浮层（[`CourseRaiseHandPopover`](src/client/stage/CoursePanels.tsx)）并调用 `forkCourseQaSession`（[`src/qa-fork.ts`](src/qa-fork.ts)），通过 `ReadonlySessionData.fork` 与 `ctx.agents.createFromData` 创建 `side` 子会话，清空继承收件箱并将圈选上下文作为首条问题入队。浏览器入口（[`src/client/index.ts`](src/client/index.ts)）挂载 Typert `course` Remote，注册八种语言的 `course` 词典，装饰 `/course` 以同步解锁音频，接入 WSOLA 保调倍速播放器（[`src/client/audio/wsola.ts`](src/client/audio/wsola.ts)）、麦克风语音采集（[`src/client/audio/voice-recorder.ts`](src/client/audio/voice-recorder.ts)）、`plugins.bundle.config` 语音设置卡（[`CourseBundleSettings`](src/client/stage/CourseBundleSettings.tsx)）、左侧全局学习中心（`main`、`sidebar.panellist`、`sidebar.panellist.trailing`，[`LearningHubPage`](src/client/hub/LearningHub.tsx)）、紧凑的 `tool.call.toolview` 卡片、`conversation.input.dock` 状态条、`conversation.chat.selection-actions` 划词按钮与 `course.openStage` 快捷键，并渲染 [`CourseStageTab`](src/client/stage/CourseStage.tsx)（内置五视图切换 [`CourseMultiView`](src/client/stage/CourseMultiView.tsx)、[`DynamicStageSurface`](src/client/stage/DynamicStageSurface.tsx) 五大懒加载微组件与实操工坊、实时节拍回看、可搜索讲稿抽屉、全屏/悬浮切换及可选 LiveShare 共学共享）。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [互动课程 Bundle](../course-bundle/README.zh.md) — 可选 Bundle 编排与服务隔离方式。
- [演进路线图](ROADMAP.md) — 面向通用跨学科学习剧场的分阶段演进方案。
- [实验包](../README.zh.md) — 发布与隔离策略。

-----

<a id="model-experience"></a>
## 模型体验

### 教学工具与课程消息

#### 模型可见内容

加载 `@deepseek-ai/dsh-course` 后，三个生命周期工具（`course_start_planning`、`course_commit_outline`、`course_complete`）、八个教学工具（`math_append_step`、`code_apply_patch`、`stage_mount_sim`、`stage_present`、`stage_patch`、`stage_layout`、`speak_beat`、`checkpoint_prompt`）与一个跨会话学习者记忆工具（`learner_memory`）会进入工具声明目录。在 `TEACHING` 之外调用教学工具会返回 `COURSE_TOOL_FORBIDDEN_IN_STATE` 工具错误。在 `TEACHING` 阶段，各工具返回简短确认文本，`checkpoint_prompt` 会结束当前回合以等待学生作答；`course_complete` 转入 `COMPLETED`，自动提取 FSRS 复习卡片写入 `course-brain`，并在零额外系统提示开销下保留舞台供复习回看。在 `PLANNING` 与 `TEACHING` 阶段，`agent/pre-step` 会按需注入当前教学法指令、最近体感调节信号与 `course-brain` 学习者画像/类比摘要（`IDLE` 下保持为空）。检查点回答、代码实操提交、大纲确认与可选的答疑摘要以 `course` 来源的用户消息进入会话；`plugin:course/state` 记录不进入派生模型消息。

#### Token 影响

启用插件后，每次模型请求会增加十二个工具的 Schema 开销，在 `PLANNING`/`TEACHING`/`CHECKPOINT`/`PAUSED_QA` 期间注入简短阶段指令、当前教学法/体感信号及学习者记忆摘要，并在 `TEACHING` 期间增加简短工具结果以及检查点作答、大纲确认、实操提交或答疑摘要对应的短用户消息。

#### KV 缓存影响

工具 Schema 在插件加载期间保持不变，不影响跨轮提示前缀缓存；`plugin:course/state` 记录不进入派生消息。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **第二批垂直微组件保留为可选扩展** — 首批五大微组件（`whiteboard`、`mindmap`、`timeline`、`practice_cards`、`roleplay_stage`）、全双工语音、双声线 WSOLA 保调倍速、八种教学法模式、五视图同课切换、离线导出、个人学习大脑（`course-brain`）、FSRS 间隔重复与学习中心均已落地；垂直套件（`music_studio`、`board_game`）可通过开放创意工坊（`studio`）按需生成或后续按需扩展。
- **可选宿主服务优雅降级** — `ctx.speechToText`、`ctx.storageDomain`、`ctx.schedule` 与 `ctx.liveshareShares` 均按需动态解析；缺失时语音采集自动回退浏览器 `SpeechRecognition`，`course-brain` 自动运行在内存中，日程调度返回 `schedule-unavailable`，共学共享入口自动隐藏。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者细节 — 点击展开</summary>

`tests/` 下的单元测试覆盖状态机、十二个生命周期、通用舞台与学习者记忆工具、宿主 `/course` 命令、沙盒多语言实操运行器、首批微组件 Zod 校验、增量 `stage_patch` 合并、视觉通道白板 PNG 截屏附件、按需懒加载微组件套件、九个内置教学法 Skill 与自定义 Skill 目录、双声线路由、WSOLA 保调变速、WAV 麦克风录音、`CourseBundleSettings`、五视图切换、Markdown/Anki CSV/离线 HTML 导出、FSRS v4.5 调度、`CourseBrainStore` 持久化、`LearningHubPage`、宿主 `ctx.schedule` 与 `liveshareShares` 集成、Cordis Loader 生命周期、CodeMirror 增量补丁与可编辑/Diff 模式、沙盒 iframe `dsh-course-sim/v1` 协议与创意工坊控件、精读批注板与资料同台、`N+1` TTS 预取队列、实时节拍回看、工作区插槽视图以及基于真实 `ReadonlySessionData.fork` + `ctx.agents.createFromData` 的答疑隔离。

</details>
