# 更新日志 / Changelog

本文件记录 `@deepseek-ai/dsh-course`（`dsh-plugin-course`）独立插件包与源码的主要版本变更。
格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

各 GitHub Tag 对应的完整发布说明见 [`docs/releases/`](docs/releases/README.md)。

## [Unreleased]

## [0.8.0-alpha.2] - 2026-12-27

> 预发布 · 兼容 DSH `^0.4.0-rc.1`（Node `^24.22.3 || >=26.13.1`）· 独立包安装：Tag `v0.8.0-alpha.2` · DSH 0.4.0-alpha.2/alpha.3 用户请使用 `v0.8.0-alpha.1`，DSH 0.4.0-alpha.1 用户请使用 `v0.7.0-alpha.2`，DSH 0.3.x 用户请继续使用 `v0.6.2` · [Release 说明](docs/releases/v0.8.0-alpha.2.md)

### 适配

- 对齐 DSH `0.4.0-rc.1`：`dsh-llm/types` 迁移、`data-chat-node-key` 选区定位、`workspace/session-stop` 释放提问句柄、`dom-test-helpers.client.ts` 改名；仓库补丁与 CI 改为 rc.1。

### 测试

- 单元测试 373/373；无 key Web E2E 9/9。

## [0.8.0-alpha.1] - 2026-12-27

> 预发布 · 兼容 DSH `^0.4.0-alpha.2`（Node `^24.22.3 || >=26.13.1`）· 独立包安装：Tag `v0.8.0-alpha.1` · DSH 0.4.0-alpha.1 用户请使用 `v0.7.0-alpha.2`，DSH 0.3.x 用户请继续使用 `v0.6.2` · [Release 说明](docs/releases/v0.8.0-alpha.1.md)

### 新功能

- `tikz_diagram` 舞台组件：按坐标和方程写 TikZ / PGFPlots，宿主用 LuaLaTeX（ctex 中文、txfonts Times 数学）编译成矢量 SVG；无 TeX 时退回显示方程和源码。
- LaTeX `.tex` 与 PDF 讲义导出（PDF 由宿主编译，仅房主可用）。

### 安全

- `--no-shell-escape`、受限文件读写、静态拒绝 `\directlua` / `luacode` 等原语；SVG 输出清洗。

### 修复

- 修复 SVG 因 `<pageSet>` 在浏览器空白、英文讲义 `·` 乱码、代码输出框溢出。

### 测试

- 单元测试 323 → 370；无 key Web E2E 9/9；CI 安装 TeX Live 以运行真实编译测试。

## [0.7.0-alpha.3] - 2026-12-27

> 预发布 · 兼容 DSH `^0.4.0-alpha.2`（Node `^24.22.3 || >=26.13.1`）· 独立包安装：Tag `v0.7.0-alpha.3` · DSH 0.4.0-alpha.1 用户请使用 `v0.7.0-alpha.2`，DSH 0.3.x 用户请继续使用 `v0.6.2` · [Release 说明](docs/releases/v0.7.0-alpha.3.md)

### 适配

- 适配 DSH 0.4.0-alpha.2：命令包改名为 `@deepseek-ai/dsh-client-commands`；按新版依赖策略调整依赖分区（新增 `dsh-user-questions` 对等依赖等）。
- 集成补丁更新为 `deepseek-harness-dsh-v0.4.0-alpha.2.patch`，CI 基于 `dsh-v0.4.0-alpha.2`。

### 代码与文档

- 去除两处重复代码；补齐导出 JSDoc；文档与 E2E 夹具满足新版双语与换行门禁。运行时行为无变化。

### 测试

- 单元测试 323/323；无 key Web E2E 9/9。

## [0.7.0-alpha.2] - 2026-12-26

> 预发布 · 兼容 DSH `^0.4.0-alpha.1`（Node `^24.22.3 || >=26.13.1`）· 独立包安装：Tag `v0.7.0-alpha.2` · DSH 0.3.x 用户请继续使用 `v0.6.2` · [Release 说明](docs/releases/v0.7.0-alpha.2.md)

### 安全加固

- 学习大脑增加条目与字节上限及 LRU 淘汰；模型可见的学习数据统一走不可信数据边界。
- 修复跨会话闪卡泄漏；定时复习计划落盘持久化，增加所有者校验与取消。
- 导出课件默认拦截外部图片（需显式开启），并加 CSP；仿真舞台拦截页面跳转。
- 共享课程默认 `allowsFork: false` 并带过期时间（`coStudyDefaultTtlMinutes`）；语音识别增加限流（`sttRateLimitMaxRequests` / `sttRateLimitWindowMs`）。

### 修复

- 旧课程可从学习中心继续回看；规划阶段卡住时空闲超时自动唤醒。
- 窄屏（390 px）待复习徽标、900 px 工具栏、1024 px 分屏布局；思维导图可读缩放下限与横向滚动。
- TTS 缓存改为按字节预算 LRU，区分中止与正常结束，释放时清理；修复缓存命中后静音回放。
- 设置页分段按钮改为可键盘操作的 `role="group"` + `aria-pressed`；8 种语言补齐文案。

### 测试

- 单元测试 274 → 323（新增 49 条回归与行为测试）；无 key Web E2E 9/9。

## [0.7.0-alpha.1] - 2026-12-25

> 预发布 · 兼容 DSH `^0.4.0-alpha.1`（Node `^24.22.3 || >=26.13.1`）· 独立包安装：Tag `v0.7.0-alpha.1` · DSH 0.3.x 用户请继续使用 `v0.6.2` · [Release 说明](docs/releases/v0.7.0-alpha.1.md)

### 适配 DSH `0.4.0-alpha.1`

- 宿主 API：移除 `agents.createFromData()` 已删除的 `mode` 选项；修复 `persistedEventCount === 0` 时 fork 边界计算；向 `sourceView.fork()` 透传 `signal` 并继承父 Agent 的 `maxTokens`；声明 `@deepseek-ai/dsh-scope` 依赖。
- 客户端与 Cordis：将 `remote.course` 服务键迁移至 0.4.0 规范的 `remote:course`，通过 `verify-cordis-service-keys` 门禁；修复 7 处未定义的 CSS 字体变量（`--dsw-font-sm-14` → `--dsw-font-s-14`，等宽字体统一用 `--ds-font-family-code`）。
- 交互与提示词：举手进入 `PAUSED_QA` 时清理残留的课程队列项，避免 0.4.0 输入栏「恢复队列」按钮误唤醒暂停中的主课；授课阶段提示词补充禁止输出额外进度汇报消息，避免与 0.4.0 默认 `dsh-progress-updates` 冲突。
- 独立包与集成补丁：`engines.dsh` 与 `@deepseek-ai/dsh-*` peers 升级至 `^0.4.0-alpha.1`，`cordis`/`schemastery` peers 同步至 `~4.2.2-alpha.3` / `~3.20.2-alpha.3`，写入 `dsh.manifestVersion: 1`，修正 `repository.url` 为 `error1688/dsh-plugin-course`；源码集成补丁切换为 `repo-patches/deepseek-harness-dsh-v0.4.0-alpha.1.patch`。

### 安全加固

- **修复 `runLabCode` 高危漏洞（H2）**：移除 `bash`/`sh`/`shell` 宿主命令执行器；服务端强制校验课程阶段（仅 `TEACHING`/`CHECKPOINT`/`COMPLETED`）、目标文件已挂载于可运行实验且语言一致；默认 `workspace-write` 会话执行实验时强制收紧为 `read-only` 沙箱；补充 `stderr` 字节截断与审计日志。
- **修复 LiveShare 观看者越权风险（H1）**：在 `CourseRemoteController` 上接入 0.4.0 `principalOf(ctx.invocation)`，对宿主执行、学习大脑读写、定时任务、语音配置与主课驱动类 Remote 方法强制校验 `course/owner-only`。

### 修复

- `speak_beat` 在提交节拍前校验 `sync_target.module_id` 已挂载于舞台，未挂载时直接报错让模型先补 `stage_present`，防止举手打断后固化缺失模块的节拍。

### 测试

- 在 DSH `0.4.0-alpha.1`（Node 24.23）上通过 Host/Client 类型检查、oxlint（130 文件 0 错误）、`verify-cordis-service-keys`、`verify-version-sync`、`check-workspace-constraints`、全部 274 个单元测试（含新增 `runLabCode` 安全与 `course/owner-only` 鉴权测试）以及 3 套无 API key 浏览器 E2E（9/9 通过）。

## [0.6.2] - 2026-12-24

> 兼容 DSH `^0.3.0-rc.3`（Node `^24.22.3 || >=26.13.1`）· 独立包安装：Tag `v0.6.2` · [Release 说明](docs/releases/v0.6.2.md)

### 修复

- 学习数据（课程库、概念星图、复习卡片、个人资料）改为写到磁盘，停用再启用插件或重启 DSH 后不会丢失。
- 「继续学习」会切到这门课所在的会话；同一会话里的多门课能同时出现在课程库里。
- 课后重播、课中「上一拍」能完整播放声音，重播走缓存，不再重复请求语音合成。
- 舞台：导师推送新模块时，即使学员手动点过标签或选了分屏也会切过去；拍数显示正确；窄屏下顶栏更紧凑，降级成标签时会给出提示；画廊里新模块有高亮描边；空白板换成备课卡片；3D 工作室保持 4:3。
- 思维导图和星图：根节点和最右侧节点不再被裁；手机宽度下改为纵向大纲。
- 导出：离线 HTML 的公式渲染、居中和结构修正；Anki CSV 的表头、转义、换行、BOM 和公式分隔符修正，删除重复卡片。
- 复习提醒会记住所选时间，回执里显示时间，重复设置时更新原计划。
- 8 种界面语言补齐到 472 个文案键；`beginner` 等级、播客和数学推导等文案已翻译。

### 测试

- 新增 UX 回归测试，单元测试共 272 个，全部通过。
- 经过四轮无 API key 的回放实测（上课流程、舞台工具、课后视图与导出、学习中心）。

### 已知问题

- 替换模式下举手时，期间到达的下一拍会丢失。
- 1024 px 宽手动分屏时格子仍偏小。
- 旧课卡片的「继续学习」在同一会话里会打开最新的课；划词提问可能挂到当前课。

## [0.6.1] - 2026-12-20

> 兼容 DSH `^0.3.0-rc.3`（Node `^24.22.3 || >=26.13.1`）· 独立包安装：Tag `v0.6.1` · [Release 说明](docs/releases/v0.6.1.md)

### 修复

- 实时讲解缓冲区在切到没有舞台内容的段落时，不再残留上一段的舞台画面。

### 变更

- 代码整理：去掉宿主和客户端里一批走不到的分支和多余的兜底逻辑，功能不变。

### 测试

- 单元测试从 156 个增加到 245 个（新增 9 个测试文件）；源码行、语句、函数覆盖率 100%，分支覆盖率 99.87%（仅代码编辑器组件还差几个分支）。部分确实测不到的分支用 `v8 ignore` 标注跳过。
- 在 DSH `0.3.0-rc.3` 上通过宿主与客户端类型检查。

## [0.6.0] - 2026-12-17

> 兼容 DSH `^0.3.0-rc.3`（Node `^24.22.3 || >=26.13.1`）· 独立包安装：Tag `v0.6.0` · [Release 说明](docs/releases/v0.6.0.md)

### 变更

- 适配新版 DeepSeek Harness `0.3.0-rc.3`：独立包要求 DSH `^0.3.0-rc.3`，源码集成补丁换成 `repo-patches/deepseek-harness-dsh-v0.3.0-rc.3.patch`，CI 改为基于 rc.3 构建测试。
- 更省 token：没开课时，聊天里只暴露"开始备课"一个工具，开课后才出现其余课程工具；旁支对话和子任务看不到课程工具。
- 更安全：网页里运行的 JavaScript 实操改在隔离的 sandbox iframe 里跑；试听音色只读宿主内置的示例句；语音输入先检查长度再解码。
- 更轻：去掉了代码编辑器里用不到的全部语言包，编辑器分包从约 1.9 MB 降到约 555 KB。
- 更稳：几条客户端状态流（语音、朗读状态等）断线后会自动重连；修复插件卸载后课程工具没有被注销的问题。
- 代码整理：拆分了超大的文案和舞台文件，去掉重复代码，颜色改用主题变量。

### 测试

- 在 DSH `0.3.0-rc.3` 上通过宿主与客户端类型检查、oxlint 和 156 个单元测试；更新进度式工具暴露、卸载清理相关测试。

## [0.5.1] - 2026-12-13

> 兼容 DSH `^0.3.0-alpha.1`（Node `^24.22.3 || >=26.13.1`）· 独立包安装：Tag `v0.5.1` · [Release 说明](docs/releases/v0.5.1.md)

### 修复

- 情景对话小剧场里，检查点题目不再浮在输入框上面挡住输入；改为停在舞台底部，展开收起都能正常打字发送。
- 窄屏下情景对话不再拥挤：顶栏按钮和发送按钮收成图标，播放条上"第几拍"与倍速按钮不再叠在一起。
- 深色主题下麦克风按钮不再显示成白底。

### 测试

- 新增检查点与情景对话同屏可交互的单元测试；`course-phaseCDE.e2e.ts` 增加输入框不被遮挡、播放条按钮不重叠、1024×680 深色窄屏可用的浏览器断言。

## [0.5.0] - 2026-12-13

> 兼容 DSH `^0.3.0-alpha.1`（Node `^24.22.3 || >=26.13.1`）· 独立包安装：Tag `v0.5.0` · [Release 说明](docs/releases/v0.5.0.md)

### 新增

- 通用课程舞台：除公式/代码/仿真外，新增批注原文（读音、注释、对照译文）、可编辑并运行的代码实操（Python、JavaScript、TypeScript、SQL、Shell，装有编译器时支持 Rust/Go/C/C++）、PDF 与图片资料讲解、可滚动的 HTML/WebGL 互动演示；新增 `stage_present` / `stage_patch` / `stage_layout` 工具，旧课的回放照常可用。
- 5 个互动小部件：白板、思维导图、时间线、练习卡片、情景对话小剧场，均按需加载。
- 8 套学科教法说明，以及 `customSkillsDir` 配置项，放入 Markdown 即可加自己的教法。
- 讲课体验：`/course [主题]`（可带附件）、选中文字"放到舞台上讲"、`Mod+Alt+C` 快捷键、字幕抽屉、举手快捷问题、即时调节（慢一点/快一点/换个类比/让我动手试试）、检查点三级提示、0.75–1.75 倍速、语音提问。
- 多视图与导出：讲义（导出 Markdown / 离线 HTML）、思维导图、双人播客（两种声音）、闪卡（导出 Anki CSV）。
- 左侧"学习中心"：课程库、按遗忘规律的今日复习（可设每日提醒）、知识星图、学习者画像与专属类比。

### 修复

- 代码实操遵循当前会话的权限模式和工作目录；修复 SQL 运行和 Node 24 下 TypeScript 运行失败。
- 窄屏下"分栏"按钮无效。

### 测试

- 新增 `apps/web/tests/course-phaseB.e2e.ts`（古诗批注、SQL 实操、PDF 资料、WebGL 演示、旧课回放）和 `course-phaseCDE.e2e.ts`（小部件、提示与倍速、多视图、学习中心），均在真实 Chromium 中通过。

### 文档

- 重写中英文 README，配上新截图（`docs/screenshots/`）。

## [0.4.0] - 2026-12-12

> 兼容 DSH `^0.3.0-alpha.1`（Node `^24.22.3 || >=26.13.1`）· 独立包安装：Tag `v0.4.0` · [Release 说明](docs/releases/v0.4.0.md)

### 变更

- 课程界面整体重设计：顶栏（状态点、课程标题、聚焦/分栏切换、`···` 菜单收纳语音引擎、演示与结束课程）、中间大画布（窄屏标签切换并跟随老师自动切换，宽屏按有内容的面板自动分栏，空面板隐藏）、吸底播控坞（字幕、播放/重播、分段节拍进度、声音、举手提问）。
- 新的开课页（主题输入、推荐主题、单摆演示入口）、备课进度卡、可折叠的随堂检查卡；举手答疑改为抽屉（窄屏底部、宽屏右侧），背后课堂保留不重载。
- 公式板改为推导时间轴，点击只选中不再误触举手；代码区改为文件标签栏，语法配色跟随 DSH 亮/暗主题；仿真去掉技术文案，换新滑块/开关与等宽读数，并通过 `THEME_UPDATE` 实时跟随亮/暗主题。
- 全部样式改用 DSH 真实主题变量，暗色模式不再出现白块；8 种语言文案去掉工程术语。

### 工程

- 在仓库根目录补充 MIT `LICENSE` 文件。
- 补充更新日志 `CHANGELOG.md` 以及 `v0.3.0` / `v0.3.1` 双语 Release 说明（`docs/releases/`）。
- 新增 GitHub Actions CI 工作流（`.github/workflows/ci.yml`）与本地独立包校验脚本（`scripts/verify-standalone.mjs`），覆盖独立包完整性校验及基于 `deepseek-harness@dsh-v0.3.0-alpha.1` 的构建、Lint 与单元测试。
- 新增 GitHub Release 自动发布工作流（`.github/workflows/release.yml`）与 Release 自动分类配置（`.github/release.yml`）。
- 在中英文 README 中新增实际授课界面截图（`docs/screenshot.png`）。

### 测试

- 更新客户端单测与 `apps/web/tests/course.e2e.ts`；E2E 在真实 Chromium 中通过，0 控制台错误。

## [0.3.1] - 2026-12-12

> 兼容 DSH `^0.3.0-alpha.1`（Node `^24.22.3 || >=26.13.1`）· 独立包安装提交：`f3ee014184bf1878897e5949f4a46749c1cb2599` · [Release 说明](docs/releases/v0.3.1.md)

### 修复

- 修复在 `cordis.patch.yml` 隔离分组（`isolate: { textToSpeech: true }`）中挂载插件时，网关从根上下文调用 `courseRemote` 导致云端语音（`textToSpeech`）不可达的问题：`CourseService` 与 `CourseRemoteController` 现保存 `ownerCtx`，由 `followTtsStatus` 与 `synthesizeBeat` 通过 `ownerCtx` 解析隔离的语音服务。

### 测试

- 在 `packages/experimental/course/tests/remote-wiring.spec.ts` 新增隔离 `textToSpeech` 上下文的 `ownerCtx` 回归测试。
- 调整 `apps/web/tests/course.e2e.ts` 右侧栏舞台标签匹配规则，兼容空闲标签与当前课程标题/主题动态更新后的标签名。

## [0.3.0] - 2026-12-12

> 兼容 DSH `^0.3.0-alpha.1`（Node `^24.22.3 || >=26.13.1`）· 独立包安装提交：`8bda2465c6e7947a4cf8078cb12a5538e8ffce5d` · [Release 说明](docs/releases/v0.3.0.md)

### 新增

- **`/course` 快速开课**：`CourseRemoteController.startCourse` 在主 Agent 空闲时自动投递 `followup` 触发备课与授课；拆分 `CoursePanels.tsx` 提供更清晰的舞台控制与启动面板。
- **CodeMirror 按需拆包**：将 CodeMirror 6 拆分为懒加载异步 chunk（`CodeMirrorEditor.tsx` -> `lib/client.CodeMirrorEditor.js`），降低 Web 客户端首屏体积；`export-standalone.ts` 自动收集并声明所有 `lib/client.*.js` 拆分产物。
- **跨清屏的节拍回放缓存**：`LiveBeatBufferController` 缓存历史板书步骤，支持在 `clearBoard` 之后仍准确还原任意历史节拍的板书快照。
- **仿真参数无重连同步**：`SimStage` 支持通过已有 `MessagePort` 将外部参数更新（如节拍回放、`RESUME_FROM_QA` 恢复）直接同步到沙盒 iframe，无需重新握手。
- **多语言学习提示词与 `window.DshSim`**：`prompts.ts` 与 `skills/interactive-course.md` 改为跟随学习者语言进行纯口语讲解，并支持更简洁的 `window.DshSim` 仿真协议封装。

### 修复

- **答疑返回后自动续讲**：`CourseService.resumeFromQa` 在主课曾被举手打断时通过 `agent.followup` 自动续推暂停节拍，避免返回课堂后静默停滞。
- **举手异常与中止恢复**：`CourseService.raiseHand` 先提交状态再取消运行中的主 Agent，并在中止或异常时自动销毁孤儿 Q&A 子会话（`forkedHandle.dispose()`）。
- **音频倍速、静音与上下文释放**：
  - `CourseAudioOutput` 支持 Web Audio 播放倍速（限幅 `[0.7, 1.5]`），在暂停后结束/取消播放时正确恢复挂起的 `AudioContext`，并按插件挂载作用域创建与释放实例（不再使用模块级单例）。
  - `TtsQueue.setVoiceEnabled(false)` 立即静音当前发声节拍并无缝切换到静音字幕计时器。
  - 浏览器 `SpeechSynthesis` 默认语言与 Sim iframe `locale` 改为跟随文档/浏览器语言，不再硬编码 `zh-CN`。

### 变更与移除

- `plugin:course/state` 升级至 v2 紧凑持久化记录格式（`compactCourseStateForRecord`），避免每次状态转移重复持久化大块代码与仿真 HTML；将 `unspokenVisualCount` 纳入状态机状态。
- 内置 `assert-never.ts`，移除对 `@deepseek-ai/dsh-util-values` 的 peer 依赖。
- 移除未使用的 Edge-TTS stub 与旧 `createHostRpcTtsBackend` 死代码。

## [0.2.0] - 2026-12-11

> 兼容 DSH `^0.3.0-alpha.1`（Node `^24.22.3 || >=26.13.1`）· 独立包安装提交：`2c170a1ceabb4cee9052c4cd2bcdccb2fa1a2bc3`

### 变更

- 迁移至 DSH `0.3.0-alpha.1`：更新 `engines.dsh` 为 `^0.3.0-alpha.1`，同步更新 `@deepseek-ai/dsh-*`、`@deepseek-ai/cordis`（`~4.2.0-alpha.4`）和 `@deepseek-ai/schemastery`（`~3.20.0-alpha.4`）的 `peerDependencies`。
- 将课程工具定义中的 `environment` 字段迁移为 DSH 0.3 的 `host` 字段（`host: 'independent'`）。
- 更新单元测试脚手架以适配 `@deepseek-ai/dsh-agent-loop-testkit`。
- 更新 DSH 仓库源码集成补丁为 `repo-patches/deepseek-harness-dsh-v0.3.0-alpha.1.patch`，重新导出独立包 `0.2.0`。

## [0.1.0] - 2026-12-08

> 兼容 DSH `0.2.x`（`^0.2.3-alpha.4`）· 独立包安装提交：`cc936e47061cc4da303eb6f5c6b29838159c6015`

### 新增

- **显式教学状态机与持久化投影**：实现 `IDLE / PLANNING / TEACHING / PAUSED_QA / CHECKPOINT` 状态机与 `plugin:course/state` 会话投影。
- **完整课程工具集与技能**：提供生命周期工具（`course_start_planning`、`course_commit_outline`、`course_complete`）、五个授课舞台工具（`math_append_step`、`code_apply_patch`、`stage_mount_sim`、`speak_beat`、`checkpoint_prompt`）、分阶段系统提示词与 `interactive-course` Skill。
- **右侧栏三合一互动课程舞台**：KaTeX 分步公式黑板、CodeMirror 6 增量代码演练场、支持 `dsh-course-sim/v1` 双向参数同步的沙盒 iframe 交互仿真。
- **实时 RPC、举手答疑与流式语音**：接入 Typert `@Remote`（`CourseRemoteController`）、`/course` 命令、独立侧栏子会话 Q&A Fork、N+1 节拍预取、流式 PCM 播放与三层语音回退（DeepSeek 云端语音 → 浏览器朗读 → 静音字幕节奏）。
- **多语言、隔离 Bundle 与独立分发包**：内置 8 种界面语言（`zh`/`en`/`ja`/`es`/`fr`/`de`/`ru`/`pt`）、隔离 `textToSpeech` 的 `course-bundle`（`cordis.patch.yml`）、预构建独立包 `dist-standalone/` 及导出脚本 `export-standalone.ts`，并补齐单元测试与 Web E2E 测试脚本。

[Unreleased]: https://github.com/error1688/dsh-plugin-course/compare/v0.8.0-alpha.2...HEAD
[0.8.0-alpha.2]: https://github.com/error1688/dsh-plugin-course/compare/v0.8.0-alpha.1...v0.8.0-alpha.2
[0.8.0-alpha.1]: https://github.com/error1688/dsh-plugin-course/compare/v0.7.0-alpha.3...v0.8.0-alpha.1
[0.7.0-alpha.3]: https://github.com/error1688/dsh-plugin-course/compare/v0.7.0-alpha.2...v0.7.0-alpha.3
[0.7.0-alpha.2]: https://github.com/error1688/dsh-plugin-course/compare/v0.7.0-alpha.1...v0.7.0-alpha.2
[0.7.0-alpha.1]: https://github.com/error1688/dsh-plugin-course/compare/v0.6.2...v0.7.0-alpha.1
[0.6.2]: https://github.com/error1688/dsh-plugin-course/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/error1688/dsh-plugin-course/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/error1688/dsh-plugin-course/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/error1688/dsh-plugin-course/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/error1688/dsh-plugin-course/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/error1688/dsh-plugin-course/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/error1688/dsh-plugin-course/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/error1688/dsh-plugin-course/compare/2c170a1...v0.3.0
[0.2.0]: https://github.com/error1688/dsh-plugin-course/compare/cc936e4...2c170a1
[0.1.0]: https://github.com/error1688/dsh-plugin-course/commit/cc936e47061cc4da303eb6f5c6b29838159c6015
