---
description: "互动课程插件，提供显式教学状态机、通用多模块舞台工具、宿主 /course 命令与浏览器互动学习剧场。"
kind: "package-reference"
---

# @deepseek-ai/dsh-course

[English](README.md) | 中文

## 概述

这个实验插件提供互动课程服务（`ctx.course`）、持久化 `plugin:course/state` 会话投影、按需渐进披露的生命周期与舞台记忆工具、宿主 `/course [--quick] [topic]` 命令、九个内置学科教学法 Skill、双声线 WSOLA 保调倍速播报与可选宿主语音转写、五视图同课切换与离线导出、带 FSRS 间隔重复的跨会话个人学习大脑，以及右侧栏浏览器互动学习剧场。课堂举手会分支出独立的侧栏答疑子会话，避免学生提问污染主课时间线。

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

建议通过 [`@deepseek-ai/dsh-course-bundle`](../course-bundle/README.zh.md) 启用此插件，该 Bundle 会在隔离分组中同时挂载语音合成服务与 `@deepseek-ai/dsh-course`。在独立部署中，只要存在 `sessions`、`sessionProjections` 与 `tools`，也可直接挂载 `@deepseek-ai/dsh-course`；`agents`、`textToSpeech`、`speechToText`、`storageDomain`、`schedule` 与 `liveshareShares` 均为按需动态解析的可选服务。

`cordis.yml` 中的可配置上限：

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| `maxLatexBytes` | `8192` | 单个公式黑板 LaTeX 步骤的最大 UTF-8 字节数。 |
| `maxCodeBytes` | `262144` | 单个代码演练场或实操工坊文件缓冲区的最大 UTF-8 字节数。 |
| `maxSimBundleBytes` | `262144` | 单个交互仿真或创意工坊 HTML 包的最大 UTF-8 字节数。 |
| `maxSpokenScriptChars` | `600` | 单条 `speak_beat` 口语讲稿的最大字符数。 |
| `sttMaxWavBytes` | `10485760` | `course.transcribeVoice` 接受的最大解码后 WAV 字节数。 |
| `sttMaxDurationSeconds` | `120` | `course.transcribeVoice` 接受的最大 WAV 录音时长（秒）。 |
| `sttRateLimitMaxRequests` | `20` | `course.transcribeVoice` 在单个滑动限流窗口内允许的最大请求次数。 |
| `sttRateLimitWindowMs` | `60000` | `course.transcribeVoice` 滑动限流窗口时长（毫秒）。 |
| `labRunTimeoutMs` | `10000` | 宿主 `ctx.shell` 实操代码运行的超时时间（毫秒）。 |
| `labRunMaxOutputBytes` | `32768` | 宿主 `ctx.shell` 实操运行捕获的 stdout/stderr 最大字节数。 |
| `widgetSnapshotMaxBytes` | `1500000` | 微组件视觉快照接受的最大解码后图片字节数。 |
| `coStudyDefaultTtlMinutes` | `120` | 新建共学 LiveShare 链接的默认有效时长（分钟）。 |
| `enableLegacyStemTools` | `true` | 授课阶段是否在通用舞台工具之外同时披露经典数理工具（`math_append_step`、`code_apply_patch`、`stage_mount_sim`）。 |
| `customSkillsDir` | *（未设置）* | 可选本地目录，自动加载用户自定义的 Markdown 学科教学法 Skill（`*.md`）。 |
| `latexCompileTimeoutMs` | `15000` | 宿主 LuaLaTeX 编译超时时间（毫秒）。 |
| `maxTikzBytes` | `32768` | 单段 TikZ 图表源码的最大 UTF-8 字节数。 |
| `maxLatexOutputBytes` | `5242880` | 编译生成的 LuaLaTeX SVG 或 PDF 输出最大字节数。 |
| `enableLatexCompiler` | `true` | 是否启用宿主 LuaLaTeX/TikZ 编译与 PDF 讲义导出。 |

### LiveShare 观看者安全端点

通过 LiveShare 分享课程会话时，共学链接默认使用 `sessionMode: 'view'`、`allowsFork: false`（需显式开启）以及 120 分钟默认有效期。仅只读与播报类端点（`course/getLatexStatus`、`course/getCoStudyStatus`、`course/synthesizeBeat`、`course/followTtsStatus`、`course/followSttStatus`，以及 `markdown`、`anki_csv`、`offline_html`、`latex_tex` 格式的 `course/exportCourse`）对观看者安全；`format: 'latex_pdf'` 的 `course/exportCourse` 会在宿主启动 `lualatex`，与其余所有变更、实操代码执行、个人学习大脑、复习日程及计费语音端点（`runLabCode`、`scheduleReview`、`getBrainSnapshot`、`followBrain`、`clearBrain`、`deleteBrainEntry`、`transcribeVoice`、`startCourse`、`raiseHand`、`nudgeStalledCourse` 等）一样强制限制为宿主主人调用（`course/owner-only`）。请勿向 LiveShare 观看者开放仅限主人的端点。

### 学习者数据存储路径与清理方式

个人学习大脑数据（画像、知识掌握图谱、课程库、精简历史课后快照、FSRS 闪卡与插件托管的复习日程 ID）以明文形式保存在 `<DSH_HOME>/storages/course_brain`（权限 `0700`/`0600`）。浏览器音频与复习时间偏好保存在 `localStorage`（`dsh-course:*`），单会话课程状态记录在会话日志（`plugin:course/state`），每日复习提醒保存在 `ctx.schedule`。可在 **学习中心 -> 画像** 删除单条记忆或执行清空（`course.deleteBrainEntry` / `course.clearBrain`，清空时会同时取消插件托管的复习提醒），或在 **学习中心 -> 复习** 取消日程（`course.cancelReviewSchedule`）。由于 `dsh plugin remove` 不会自动删除存储域目录与外部宿主定时任务，卸载插件后如需彻底清理，请手动删除 `<DSH_HOME>/storages/course_brain` 并检查 **日程** 面板。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>维护者细节 — 点击展开</summary>

[`src/index.ts`](src/index.ts) 注册 `CourseService`（`ctx.course`）、`course` 会话投影（[`src/projection.ts`](src/projection.ts)）、跨会话个人学习大脑（`course-brain`，[`src/brain-store.ts`](src/brain-store.ts)）与 FSRS v4.5 调度器（[`src/fsrs.ts`](src/fsrs.ts)）、含 LuaLaTeX `.tex` 与 PDF 讲义在内的课件导出器（[`src/export.ts`](src/export.ts)、[`src/latex-export.ts`](src/latex-export.ts)）、沙盒宿主 LuaLaTeX/TikZ 编译器（[`src/latex-compiler.ts`](src/latex-compiler.ts)）、宿主 `/course [--quick] [topic]` 命令（[`src/command.ts`](src/command.ts)）、沙盒多语言实操运行器（[`src/lab-runner.ts`](src/lab-runner.ts)）、双声线 TTS 与可选 `ctx.speechToText` 转写桥接（[`src/tts-host.ts`](src/tts-host.ts)）、首批声明式微组件协议、Zod 校验与视觉快照附件通道（[`src/widget-protocol.ts`](src/widget-protocol.ts)、[`src/widget-schemas.ts`](src/widget-schemas.ts)、[`src/widget-vision.ts`](src/widget-vision.ts)）、九个内置 Skill 与可选 `customSkillsDir`（[`src/prompts.ts`](src/prompts.ts)）以及基于 `AgentToolRegistry` 按需渐进披露的工具集（[`src/tools.ts`](src/tools.ts)）。每次状态转移均经纯函数状态机（`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT | COMPLETED`，[`src/state-machine.ts`](src/state-machine.ts)）校验并持久化为紧凑的 `plugin:course/state` 记录。举手提问调用 `forkCourseQaSession`（[`src/qa-fork.ts`](src/qa-fork.ts)），通过 `ReadonlySessionData.fork` 与 `ctx.agents.createFromData` 创建 `side` 子会话，清空继承收件箱与会话控制状态（`todos`、`plan`、`goal`），继承模型/思考强度与 `agentPreset`，关联源 Workspace，并在 `tools/pre-execute` 拦截全部课程工具。浏览器入口（[`src/client/index.ts`](src/client/index.ts)）挂载 Typert `course` Remote 与自动重连的 `ctx.remote.$stream` 状态/脑库流，注册八语种 `course` 词典，装饰 `/course` 同步解锁音频，并接入 WSOLA 播放器、不透明源沙盒 JS 运行器、麦克风采集、插件设置卡、全局学习中心与 [`CourseStageTab`](src/client/stage/CourseStage.tsx)。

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

工具通过 `AgentToolRegistry` 按 Agent 渐进披露。在 `IDLE` 阶段，普通会话仅可见精简的 `course_start_planning` 入口工具，`side`/`subagent` 子会话不可见任何课程工具。会话进入 `PLANNING` 或 `TEACHING` 后，其余生命周期工具、通用舞台工具（`stage_present`、`stage_patch`、`stage_layout`、`speak_beat`、`checkpoint_prompt`）、`learner_memory`、`course_review_due` 及可选经典数理工具会一次性披露并在本节课程会话内保持稳定以保护提示前缀缓存。变更类工具具备 `exec.callId` 幂等保护与阶段校验（`COURSE_TOOL_FORBIDDEN_IN_STATE`）。在 `PLANNING` 与 `TEACHING` 阶段，`course:phase-guidance` 系统提示区会注入当前教学法、体感调节信号以及带非指令数据边界声明的 `course-brain` 摘要，`IDLE` 与 `COMPLETED` 阶段保持为空。

#### Token 影响

空闲普通对话仅承担单个精简 `course_start_planning` 声明开销；`side` 与 `subagent` 子会话零 Token 开销。活跃课程会话按需增加已披露舞台工具 Schema、简短阶段指令以及工具确认或学习者反馈消息。

#### KV 缓存影响

空闲会话保持稳定的单工具前缀；一旦进入课程，已披露工具集在 `PLANNING`、`TEACHING`、`CHECKPOINT`、`PAUSED_QA` 与 `COMPLETED` 之间保持不变，维持跨轮前缀缓存命中；`plugin:course/state` 记录不进入派生消息。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- **第二批垂直微组件保留为可选扩展** — 首批覆盖 `whiteboard`、`mindmap`、`timeline`、`practice_cards`、`roleplay_stage` 与 `tikz_diagram`；其他垂直套件（如 `music_studio`、`board_game`）可通过 `studio` 承载或后续增量扩展。
- **可选宿主服务与 TeX Live 优雅降级** — `ctx.speechToText`、`ctx.storageDomain`、`ctx.schedule` 与 `ctx.liveshareShares` 均按需动态解析；缺失时语音采集自动回退浏览器 `SpeechRecognition`，`course-brain` 自动运行在内存中，日程调度返回 `schedule-unavailable`，共学共享入口自动隐藏。编译 `tikz_diagram` 矢量 SVG 与 `latex_pdf` 讲义需要宿主安装 `lualatex`、`txfonts`、`tikz` 与 `pdftocairo`/`dvisvgm`（绘制函数图像另需 `pgfplots`，编译中文另需 `ctex`）；工具链缺失或 `enableLatexCompiler: false` 时，`tikz_diagram` 自动降级为 `source-only`，`latex_tex` 导出仍可用，`latex_pdf` 返回 `course/latex-failed`。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者细节 — 点击展开</summary>

`tests/` 下的单元测试覆盖状态机、渐进式工具披露与 `callId` 幂等、宿主 `/course` 命令、沙盒实操运行（宿主 `ctx.shell` 与不透明源浏览器 iframe）、首批微组件 Schema 与 PNG/JPEG/WebP 视觉快照校验、双声线宿主固定试听与 WAV 头时长校验、WSOLA 保调变速、`CourseBundleSettings`、五视图切换与本地化导出、FSRS v4.5 调度、`CourseBrainStore` 持久化、`LearningHubPage`、客户端自动重连流以及带句柄释放的隔离 Q&A 会话分叉。

</details>
