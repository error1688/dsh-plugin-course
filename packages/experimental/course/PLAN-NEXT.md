# `@deepseek-ai/dsh-course` 产品化分阶段实施方案（PLAN-NEXT）

> 本文档基于对 `deepseek-harness` 源码的实地侦察（参考 `read-aloud-bundle`、`read-aloud`、`client-ui-read-aloud`、`client-ui-sidechat`、`plugin-manager`、`plugin-market` 与 `apps/web/tests/*.e2e.ts`），规划如何将 `@deepseek-ai/dsh-course` 从「单测通过 + 独立演示页」推进到在 `deepseek-harness` Web/Desktop 产品中真正可用（用户一键开启、真实 LLM 备课与授课、听见实时语音、圈选举手拿到真实模型回答并无损回归主课）。

---

## 一、现状差距清单（带源码证据）

### 1. 构建产物与仓库 Client 编译面未接通
1. **缺少 `tsdown.config.ts` 与 `bundle` 脚本**：`packages/experimental/course/` 目录下无 `tsdown.config.ts`，且 `packages/experimental/course/package.json:1-104` 无 `"scripts": { "bundle": "tsdown", "watch": "tsdown --watch" }`（对比 `packages/experimental/client-ui-sidechat/tsdown.config.ts:1-3` 与 `packages/experimental/client-ui-sidechat/package.json:72-75`）。而根 `tsdown.config.ts:21-35` 在 `--env.DSH_BUILD_FACE client` 下依赖各包自身的 `tsdown.config.ts` 产出浏览器产物，导致 `pnpm run build:lib:client`（`package.json:29`）无法为本包产出 `lib/client.js`，Web Host 的动态模块加载器无法加载本插件。
2. **`course` 的 Typert 远程路径别名与 `course-bundle` 项目引用尚未登记**：虽然 `./packages/experimental/course/tsconfig.client.json` 已加入 `tsconfig.client.json:171`、`./packages/experimental/course/tsconfig.host.json` 已加入 `tsconfig.host.json:390`，但 `tsconfig.base.json:538-539` 目前只有 `@deepseek-ai/dsh-course/types` 与 `/client`，尚无 `/remote`、`/typert` 路径别名，也尚未为新增的 `course-bundle` 建立 `tsconfig.host.json` 引用与别名。
3. **`dsh.client.inject` 依赖声明不完整**：`packages/experimental/course/package.json:32-41` 仅列了 4 个包，缺少实时接线必需的 `@deepseek-ai/dsh-api-remotes`、`@deepseek-ai/dsh-api-session-controller`、`@deepseek-ai/dsh-client-resources`、`@deepseek-ai/dsh-client-ui-commands`、`@deepseek-ai/dsh-client-ui-conversation`、`@deepseek-ai/dsh-client-ui-primitives`、`@deepseek-ai/dsh-client-ui-slots`（对比 `packages/experimental/client-ui-sidechat/package.json:55-68`）。

### 2. 缺少一键开启的 Bundle、元数据、图标与 8 语言本地化
4. **缺少 `course-bundle` 编排层**：当前仅有 `packages/experimental/course` 单个包，没有类似 `packages/experimental/read-aloud-bundle/cordis.patch.yml:1-11` 的 `cordis.patch.yml` 将 `text-to-speech`、`text-to-speech-deepseek`、`course` 一次装配并在 `package.json` 声明 `dsh.bundle.patch`（`packages/experimental/read-aloud-bundle/package.json:53-57`）。
5. **缺少官方插件元数据、图标、README 与详情预览**：`packages/experimental/course/package.json:1-50` 缺少 `"icon": "./icon.svg"`、`./cordis.patch.yml`、`./locale/*.json` 导出，也无 `README.md` / `README.zh.md` / `README.i18n.yaml` / `docs/DETAIL*.md`（对比 `packages/experimental/read-aloud-bundle/package.json:5,24-25` 与 `docs/DETAIL.zh.md:1`）。
6. **本地化仅覆盖 2 种语言而非仓库要求的 8 种**：仓库强制校验全部 8 种出厂语言 `['en', 'zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt']`（`scripts/shipped-locales.ts:2`、`scripts/gen-official-bundle-catalog.ts:60-79`）；本包 `packages/experimental/course/src/client/index.ts:164` 仅注册 `zh` 与 `en`，且无包级 `locale/*.json` 元数据。
7. **未登记到产品可选包清单**：尚未加入 `packages/util/official-bundles/src/bundles.ts:58-81`（`OPTIONAL_BUNDLES`）与 `apps/cli/package.json:104-124`；若拆出独立 `course-bundle`，还需登记到 `scripts/experimental-package-policy.ts:8-57`。

### 3. Host ↔ Client 之间完全缺少 Typert `@Remote` 远程接线
8. **Host 未暴露任何 `@Remote` 方法**：`packages/experimental/course/src/index.ts:204` 中 `CourseService extends Service` 而非 `TypertRemoteService`；`packages/experimental/course/package.json:17-31` 无 `./typert` 与 `./remote` 导出（对比 `packages/experimental/read-aloud/package.json:28-35`），`scripts/generate-typert.ts:74` 不会为其生成远程客户端桩。
9. **Client 入口未挂载实验远程命名空间、未补刷已打开会话投影**：`packages/experimental/course/src/client/index.ts:156-174` 未调用 `ctx.remote.$mount(contribution)`，未在热启用时对已持有的 Session 调用 `ctx.sessions.refreshProjections(id)`（对比 `packages/experimental/client-ui-sidechat/src/client/mount.ts:30-35,85-90`）。
10. **`CourseStageTab` 未连接任何远程回调**：`packages/experimental/course/src/client/stage/CourseStage.tsx:801-804` 仅向 `CourseStageView` 传了 `projection` 和 `t`，缺失 `ttsBackend`、`onRaiseHand`、`onResumeFromQa` 与 Checkpoint 提交/跳过回调：
    - Live 模式下点击举手只设本地 `raisedQuestion` 横幅（`CourseStage.tsx:303-308`），不调用 Host `raiseHand` 触发 Session Fork；
    - Live 模式下的 `QaOverlay`（`CourseStage.tsx:701-713`）既未传 `onSubmitQuestion`，也无任何桥接把 Fork 出的真实子会话 Agent 的流式回答写回或嵌入渲染；
    - Live 模式下的 Checkpoint 卡片（`CourseStage.tsx:672-699`）为纯静态只读列表，无作答输入/提交/跳过交互对接 Host `submitCheckpoint` / `skipCheckpoint`。

### 4. 真实音频流播放与浏览器自动播放策略未打通
11. **Live 模式直接停掉了 `TtsQueue`**：`packages/experimental/course/src/client/stage/CourseStage.tsx:244-250` 写死 `if (isLive) { queue.stop(); return }`，且 `CourseStage.tsx:203-212` 只同步 Mock `script.beats`，从未将 Live `projection.beats` 增量喂入语音队列，也未区分历史回放与新到达拍（刷新页面易重复朗读）。
12. **Host TTS 整段缓冲、无流式 PCM 传输**：`packages/experimental/course/src/tts-host.ts:97-111` 将全部音频块 `concatChunks` 到内存后再返回且只暴露为进程内方法 `packages/experimental/course/src/index.ts:576-581`；未按 `packages/experimental/read-aloud/src/index.ts:133-171` + `frames.ts:9-19` 用 `@Remote({ mode: 'stream' })` 切 200ms 16-bit PCM 帧流式推送，首音延迟高且中止时无法即时停掉上游计费。
13. **Web Audio `AudioContext` 存在自动播放拦截与生命周期缺陷**：`packages/experimental/course/src/client/audio/tts-backends.ts:242,287` 每拍新建 `AudioContext` 并直接 `source.start()`：
    - 后端 WebSocket 推来 `speak_beat` 不在用户手势调用栈内，浏览器会将新 `AudioContext` 挂起（`state === 'suspended'`），导致无声且 `source.onended` 永不触发、语音队列死锁；
    - 未像 `packages/experimental/client-ui-read-aloud/src/client/player.ts:14-39` 复用单一 `AudioContext` 并用 `LEAD_SECONDS = 0.03` 无缝拼接流式 PCM 帧；
    - 未监听 `ctx.textToSpeech.follow(signal)`（对比 `packages/experimental/read-aloud/src/index.ts:86-95`）反馈 DeepSeek 账号/API Key 缺失状态。

### 5. 真实 LLM 备课/讲课闭环与舞台同步节奏缺失
14. **真实对话无法从 `IDLE` 进入 `PLANNING` / `TEACHING`**：`packages/experimental/course/src/tools.ts:22-28` 仅注册了 5 个 `TEACHING` 工具且 `tools.ts:37-45` 强制要求 `phase === 'TEACHING'`；既没有 `course_start_planning` / `course_commit_outline` / `course_complete` 等生命周期工具，也没有 `/course` 斜杠命令（对比 `packages/experimental/client-ui-sidechat/src/client/mount.ts:45-49` 的 `ctx.commandUi.register`）或启动按钮。
15. **未向模型注入教学系统提示词与 Skill**：`packages/experimental/course/src/index.ts:238-242` 未调用 `ctx.systemPrompt`（`packages/core/system-prompt/src/index.ts:64-80`）或 `ctx.skills`（对比 `packages/extensions/plugin-recommendations/src/skill.ts:80-90`），模型不知道如何先在 `PLANNING` 阶段用 `bash`/Python 验算代码与公式、如何分拍调用五工具、如何避免在 `spoken_script` 中混入 LaTeX 符号。
16. **一轮多拍并发输出会导致视觉跳拍**：若模型在单个 Turn 连续调用多组 `math_append_step` + `code_apply_patch` + `speak_beat`，当前后端状态机立即覆盖 `activePane`/`highlightedStepId`/`code.files`，前端只看到最终投影帧，中间板书/代码增量动画无法与逐拍语音对齐播放。
17. **课程启动不会自动打开右侧舞台面板**：`packages/experimental/course/src/client/course-tab-definition.ts:27-44` 仅声明 Tab 定义（且未注册 `sidebar.right.pane.tab.title` 标题插槽），课程进入 `PLANNING`/`TEACHING` 时未调用 `ctx.sidebarRight.openTabIn(...)` 自动展开舞台。
18. **Fork 出的答疑子会话缺少模型选择与助教角色初始化**：`packages/experimental/course/src/qa-fork.ts:190-211` 在 `setup` 中只清了 `agent.inbox.clear()`，未调用 `installModelSelection(agentCtx)`（对比 `packages/experimental/client-ui-sidechat/src/fork.ts:52-66`），在真实 `AgentLoop` 中子会话可能缺少已选模型配置，也缺少「专注回答圈选问题、不改主课状态」的助教提示词。

### 6. 产品级 E2E 测试、质量门禁与对外发布链路缺失
19. **缺少真实 Web 编排的浏览器 E2E 与真模型 E2E**：`apps/web/tests/` 中尚无 `course.e2e.ts`（对比 `apps/web/tests/read-aloud.e2e.ts:100-140` 与 `apps/web/tests/sidechat.e2e.ts:21-113`），也无真实 `DEEPSEEK_API_KEY` 联调测试及 keyless recorded snapshot。
20. **尚未通过仓库发布级门禁**：未跑通 `pnpm run build`、`verify-package-meta`、`verify-client-ui-i18n`、`client-bundle-purity.spec.ts`、`publint`、`test:coverage`（单文件 100% 门禁）。
21. **外部发布形态未定型**：`packages/boot/plugin-manager/src/install-spec.ts:16-93` 支持 `registry`/`git`/`path`/`tarball` 安装，但当前 `course/package.json` 含 `workspace:*` 且尚未打包为可脱离本仓库安装的 bundle 或合入官方 `OPTIONAL_BUNDLES`。

---

## 二、分阶段实施方案

> 总体拆分为 **6 个阶段（Phase 4 ～ Phase 9）**，每阶段独立可验收、单次改动半径可控。

### Phase 4：构建基座与 `course-bundle` 一键启用包
- **目标**：让 `dsh-course` 正式接入仓库 `build:artifacts` / `tsdown` 产物管线，并封装为可在 Web **Plugins** 页一键开关的 `@deepseek-ai/dsh-course-bundle`（同时拉起 `text-to-speech` + `text-to-speech-deepseek` + `course`）。
- **要改/新增的文件**：
  - **修改** `packages/experimental/course/package.json`：补齐 `"scripts": { "bundle": "tsdown", "watch": "tsdown --watch" }`、完整 `dsh.client.inject`、`./locale/*.json` 导出与 `files`。
  - **新增** `packages/experimental/course/tsdown.config.ts`：参考 `packages/experimental/client-ui-sidechat/tsdown.config.ts`，使用 `clientBundle(..., ['lib/types/index.js'], { hostPhase: true })`。
  - **新增** `packages/experimental/course/locale/{en,zh,ja,es,fr,de,ru,pt}.json` 与完善 `src/client/locales.ts` 全部 8 种语言词典。
  - **新增** `packages/experimental/course/README.md`、`README.zh.md`、`README.i18n.yaml`（符合 `dsh-doc-writing` 元数据、Model Experience 与 Limitations 门禁）。
  - **新增目录** `packages/experimental/course-bundle/`：
    - `package.json`（声明 `"icon": "./icon.svg"`、`"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }`，依赖 `dsh-text-to-speech`、`dsh-text-to-speech-deepseek`、`dsh-course`）
    - `cordis.patch.yml`（按 `read-aloud-bundle/cordis.patch.yml` 编排 `text-to-speech`、`text-to-speech-deepseek`、`course`，注意避免与已开启 `read-aloud-bundle` 时的重复 entry id 冲突）
    - `src/index.ts`、`tsconfig.json`、`tsdown.config.ts`
    - `icon.svg`（遵循 `dsh-official-plugin-artwork` 规范）、`docs/DETAIL.md`、`docs/DETAIL.zh.md`（及可选预览图）
    - `locale/{en,zh,ja,es,fr,de,ru,pt}.json`、`README.md`、`README.zh.md`、`README.i18n.yaml`
  - **修改** `tsconfig.host.json`、`tsconfig.base.json`（为新增 `course-bundle` 登记项目引用与包别名，执行 `pnpm run gen-tsconfig-paths`）、`scripts/experimental-package-policy.ts`；若走内建可选包路线，同步修改 `packages/util/official-bundles/src/bundles.ts` 与 `apps/cli/package.json`。
- **验收标准**：
  - `pnpm --filter @deepseek-ai/dsh-course run bundle` 与 `pnpm run build:artifacts` 产出 `lib/index.js`、`lib/client.js` 与 `course-bundle/lib/index.js`；
  - `pnpm run verify-package-meta`、`pnpm run verify-client-ui-i18n` 与 `scripts/client-bundle-purity.spec.ts` 针对本包全部通过；
  - 在本地 `dsh web`（或 profile 加载 `course-bundle`）的 **Plugins** 页中能看到带图标与中英文说明的「互动课程」卡片并支持一键开关无报错。
- **预计 agy 轮数**：**2 轮**（第 1 轮：tsdown + 8 语言 + `course-bundle` 脚手架；第 2 轮：跑通构建、purity/meta/i18n 门禁与修复）。
- **主要风险**：
  - `course-bundle` 与 `read-aloud-bundle` 同时开启时若声明了相同 `id: text-to-speech` 的 `insert` 行可能触发 Cordis Loader ID 冲突，需核实 Cordis patch 的 `insert`/`override` 合并语义（或改为条件复用/依赖已存在行）；
  - `@codemirror/*` 打包入 `lib/client.js` 后可能触碰 `client-bundle-purity` 或 `browser-bundled-externals` 规则，需验证 `tsdown.client.ts` 处理方式。

---

### Phase 5：Host ↔ Client Typert 远程接线（课程控制、Beat 时间线、答疑真实回答流）
- **目标**：打通 Host 与 Client 之间的完整 Typert `@Remote` 通道，让产品中的用户交互（开课、Checkpoint 提交/跳过、圈选举手、真实模型答疑追问、回到课堂）全部驱动真实 Host 状态机与子会话。
- **要改/新增的文件**：
  - **新增/修改** Host Remote 控制器：`packages/experimental/course/src/remote.ts`（或在 `src/index.ts` 中新增 `CourseRemoteController extends TypertRemoteService`，命名空间 `course`），声明并实现 `@Remote` 方法：
    - `startCourse({ sessionId, topic, targetLevel? })` / `abortCourse({ sessionId, reason })`
    - `submitCheckpoint({ sessionId, checkpointId, answer, elapsedMs })` / `skipCheckpoint({ sessionId, checkpointId, reason? })`
    - `raiseHand({ sessionId, anchor, question?, simParamsSnapshot?, audioOffsetMs })` → 返回 `{ qaSessionId, serializedContext }`
    - `resumeFromQa({ sessionId, qaSessionId, summaryNote? })`
    - `followTtsStatus(signal)`（`@Remote({ mode: 'stream' })`，转发 `ctx.textToSpeech.follow(signal)` 状态，未挂 TTS 时报 `{ state: 'unavailable' }`）
    - `synthesizeBeat({ sessionId, beatId, voice?, speechRate? }, signal)`（`@Remote({ mode: 'stream' })`，校验该 `beatId` 确实属于该 Session 的课程日志，再流式输出 `AudioFrame`，防止任意文本滥用计费，参考 `read-aloud/src/index.ts:127-145`）
  - **修改** `packages/experimental/course/package.json`：增加 `./typert`、`./remote` 导出和 `zod` / `@deepseek-ai/dsh-typert-protocol` 依赖，并运行 `tsx scripts/generate-typert.ts` 验证产物生成。
  - **修改** `packages/experimental/course/src/types.ts`、`state-machine.ts`、`projection.ts`：
    - 在投影中保留有序 `beatFrames`（每拍关联的板书/代码/仿真快照游标或增量事件序号），让前端在多拍快速到达时可按语音完成节奏逐拍推进视觉，避免跳拍覆盖；
    - 视决策点 B 的选择：
      - 若选「嵌入式真实子会话」（推荐），复用 `sidechatResourceProvider` 思路通过 `ctx.sessions.retain(qaSessionId, { facets: { conversation: true } })` + `<SessionProvider>` + `renderFactorySlot('conversation.content', ...)` 直接在 `QaOverlay` / 侧栏渲染真实答疑对话流与原生追问输入框；
      - 同时在 Host 侧监听子会话 `turn/end` 后可自动把最终答疑要点同步回主课 `resumeFromQa` 的 `summaryNote` 候选。
  - **修改** `packages/experimental/course/src/client/mount.ts`（拆出 `mountCourse(ctx, contribution)`）与 `src/client/index.ts`：
    - 挂载 `ctx.remote.$mount(courseRemote)`；
    - 注册 `/course` 命令（`ctx.commandUi.register`）和 `sidebar.right.pane.tab.title` 自定义标题；
    - 插件热启用时遍历已 retained 的 Session 调用 `ctx.sessions.refreshProjections(id)`；
    - 监听当前 Session 的 `'course'` 投影变化，首次进入 `PLANNING`/`TEACHING` 时自动打开右侧 `course-stage` Tab。
  - **修改** `packages/experimental/course/src/client/stage/CourseStage.tsx` 与 `QaOverlay.tsx`：
    - `CourseStageTab` 注入真实 `remote.course` 回调（举手、回归、Checkpoint 提交/跳过、TTS 远程流）；
    - 为 Checkpoint 卡片补齐 `single_choice`（可点选项）、`short_answer`（输入框）、`predict_sim`（引用当前仿真参数读数提交）与「跳过」按钮的完整交互。
  - **新增单测**：`tests/remote-wiring.spec.ts` 与 `tests/qa-live-session.client.spec.ts`。
- **验收标准**：
  - `tsx scripts/generate-typert.ts` 成功生成 `packages/experimental/course/lib/typert.{host,remote-client}.*`；
  - Live 模式下点击三区提问按钮能真实触发 Host `raiseHand` → Fork 子会话 → 在浮层内看到子会话真实消息流、支持多轮追问 → 点击「回到课堂」恢复 `TEACHING` 且主课时间线无答疑污染；
  - Live 模式下 Checkpoint 可交互提交并唤醒主课 Agent；
  - 所有新增/既有单测与双面 `tsc --noEmit` 全部通过。
- **预计 agy 轮数**：**3 轮**（第 1 轮：Host `CourseRemoteController` + Typert 生成 + 单测；第 2 轮：Client `mountCourse` + `/course` + 自动开 Tab + Checkpoint 交互 + `QaOverlay` 真实子会话接线；第 3 轮：逐拍视觉缓冲队列与集成测试收口）。
- **主要风险**：
  - Typert 静态分析器对 `@Remote` 入参/出参类型有严格要求（需纯 JSON 可序列化、禁止 `undefined` 联合歧义、需正确标注 `resources: { session: ... }`），首次生成可能需要微调 DTO 类型；
  - `CourseStage` 同时嵌入 `conversation.content`（子会话）与 `SimStage` iframe 时，需验证焦点管理与 CSS 布局不冲突。

---

### Phase 6：真实流式音频播放与浏览器自动播放策略（Autoplay）
- **目标**：在真实产品中「开课即闻声」，支持 DeepSeek 云端 TTS 流式低延迟播放、浏览器 Autoplay 合规解锁、断网/无 Key 自动降级，以及举手瞬间立刻中断上游 TTS 请求（止损计费）。
- **要改/新增的文件**：
  - **修改** `packages/experimental/course/src/tts-host.ts`：新增流式分帧生成器（复用或内联 `pcmFrames` 200ms 切帧逻辑，16-bit mono PCM），与 `CourseRemoteController.synthesizeBeat` 对接；支持通过 `ctx.textToSpeech.follow` 实时暴露 `ready | sign-in-required | unavailable` 状态与可用音色列表。
  - **修改** `packages/experimental/course/src/client/audio/tts-backends.ts` 与 `tts-queue.ts`：
    - 引入共享单例 `AudioContext` 管理器（`CourseAudioOutput`）：按 `client-ui-read-aloud/src/client/player.ts:14-39` 用 `LEAD_SECONDS = 0.03` 无缝排程流式 `AudioFrame`；
    - 实现 **Autoplay 策略闭环**：
      1. 在用户触发 `/course`、点击「开始上课」、点击「开启语音」或「回到课堂」的同步点击事件里立即调用 `audioOutput.unlock()`（创建/恢复 `AudioContext`）；
      2. 若 `speak_beat` 在未解锁状态下由服务端推送到达（`audioCtx.state === 'suspended'`），**不静默卡死队列**：暂挂音频输出并在舞台顶部展示醒目按钮「浏览器已拦截自动播放 — 点击开启讲课声音」，点击后立刻 `resume()` 并续播；若用户选择静音字幕模式则无缝切换为字幕计时推进；
    - 支持 **流式 `N+1` 预取**：第 `N` 拍开始播放后，提前打开第 `N+1` 拍的 `synthesizeBeat` 流并缓存首若干帧（或整拍缓冲），举手/跳拍时立即 `AbortController.abort()` 取消在途流并通知服务端停止上游合成；
    - 保留三级回退链路：`Host ctx.textToSpeech (PCM stream)` → `浏览器 speechSynthesis` → `静音字数估时器`，并在顶部状态栏显示当前后端与凭据缺失提示（点击可跳转账号登录/设置，参考 `client-ui-read-aloud/src/client/mount.ts:42-48`）。
  - **修改** `packages/experimental/course/src/client/stage/CourseStage.tsx`：移除 `CourseStage.tsx:247` 的 `if (isLive) { queue.stop(); return }`，改为订阅 Live 投影的新到达 beat 流（通过 `committedBeatSeq` 游标跳过历史已存在 beat，仅自动播放本会话活跃期间新推来的 beat，同时提供「重播本拍」按钮）。
  - **（可选）** 若用户拍板需要免费本地/免 Key TTS：新增 `packages/experimental/text-to-speech-edge`（独立 `SynthesisProvider` 插件），通过标准 `ctx.textToSpeech.register(...)` 接入，避免把第三方协议耦合进 `dsh-course`。
  - **新增单测**：`tests/pcm-stream-player.client.spec.ts`（覆盖流式帧无缝拼接、`AudioContext.state === 'suspended'` 解锁不死锁、刷新历史 beat 不误播、举手秒断流式预取）。
- **验收标准**：
  - 真实 Web 环境中接入 loopback TTS 或 DeepSeek TTS 后，收到 `speak_beat` 在首帧到达 300ms 内出声；
  - 模拟 Chrome 禁止无手势 Autoplay 时，界面弹出解锁条且不卡死视觉轨，点击后立即恢复声音；
  - 举手瞬间服务端 `AbortSignal` 立刻触发，后续 `N+1` 拍不再产生新 TTS 请求；
  - 无 DeepSeek Key / 未登录时自动降级到 `speechSynthesis` 并在 UI 清晰提示原因。
- **预计 agy 轮数**：**2 轮**（第 1 轮：Host 200ms PCM 流 + Client 单例 `AudioContext` 流式播放器 + Autoplay 解锁状态机；第 2 轮：Live beat 增量游标接入 + 凭据状态提示 + 单测验证）。
- **主要风险**：
  - Safari/WebKit 对 `AudioContext` 采样率（如 24kHz）与 `speechSynthesis.pause()` 存在已知差异，需保证 `AudioBuffer` 重采样由 `AudioContext` 自身处理（构造时不强行硬编码 `sampleRate`，在 `createBuffer(1, len, sampleRate)` 传服务端采样率，与 `client-ui-read-aloud/src/client/player.ts:14,20` 一致！）；
  - 若模型一次产出多拍且后端无节流，预取队列需设上限（严格只预取 `N+1`，不并发预取 `N+2..N+k`），防止瞬时打爆 TTS 并发与账单。

---

### Phase 7：真实 LLM 备课/讲课提示词、生命周期工具与真模型联调
- **目标**：让真实 DeepSeek 模型在用户一句 `/course 单摆的简谐振动` 或自然语言要求下，自主完成「备课验算 → 提交大纲 → 逐拍板书/写码/挂载仿真/口语讲解 → 随堂测验 → 回答举手提问 → 回归主课结课」的完整闭环。
- **要改/新增的文件**：
  - **修改** `packages/experimental/course/src/tools.ts`：补充 3 个轻量生命周期工具（仅在对应合法状态开放，避免把状态管理全压给人工点击）：
    - `course_start_planning`（`IDLE → PLANNING`：记录主题、学习目标与预计节拍数）
    - `course_commit_outline`（`PLANNING → TEACHING`：提交经 bash/python 验证过的产物清单与大纲，打开 5 个教学工具）
    - `course_complete`（`TEACHING → IDLE`：提交结课总结）
  - **新增** `packages/experimental/course/src/prompts.ts` 与 `skills/interactive-course.md`：
    - 通过 `ctx.systemPrompt` 按当前 `CoursePhase` 动态注入简明阶段指令（`IDLE` 仅极短说明或由 `/course` 激活，避免污染普通编程对话的 KV Cache 与系统提示词！）；
    - `PLANNING` 阶段指令：强制模型先用 `bash`/Python 验算关键公式、运行示例代码确认无报错、验证 Canvas/SVG 仿真脚本符合 `dsh-course-sim/v1` 握手协议，再调 `course_commit_outline`；
    - `TEACHING` 阶段指令：约定「1 拍 = 1 次视觉动作（板书/代码 Patch/仿真）+ 1 次纯口语 `speak_beat`」，每次 Turn 建议推进 1～3 拍并在关键转折点调用 `checkpoint_prompt` 停顿等学生反馈；严格禁止在 `spoken_script` 中写 LaTeX/反引号/Markdown；
    - **答疑子会话初始化**（修改 `packages/experimental/course/src/qa-fork.ts`）：在 `setup(agentCtx, agent)` 中调用 `installModelSelection(agentCtx)`（参考 `client-ui-sidechat/src/fork.ts:55,62`），并给子会话注入专属「助教答疑」提示词（聚焦圈选公式/代码行/仿真参数，简明解答，不试图操作主课舞台工具）。
  - **新增/更新** `packages/experimental/course/tests/llm-real.e2e.ts`（缺 `DEEPSEEK_API_KEY` 自动 skip）：跑一次真实 DeepSeek API 的迷你 2 拍课程 + 1 次举手 Fork 真模型答疑 + 回到课堂，检验工具参数合法率、纯口语合规率与真实答疑质量。
- **验收标准**：
  - 在真实 `dsh web` 对话中输入 `/course 简谐振动`（使用真实 `DEEPSEEK_API_KEY`），右侧栏自动弹出三合一舞台，模型无人工干预即可依次完成备课、写入 KaTeX 推导、应用 CodeMirror 增量 Patch、挂载可拖动滑块的交互仿真并开口朗读；
  - 授课中途点击任意公式步骤或仿真「提问」，子会话在 5 秒内开始流式输出真实模型回答，追问有效，点「回到课堂」后主课继续推进且主课聊天记录未被答疑污染；
  - 非课程普通对话（`phase === 'IDLE'`）几乎零额外提示词开销，不影响主产品 KV Cache。
- **预计 agy 轮数**：**3 轮**（第 1 轮：3 个生命周期工具 + 动态提示词/Skill + 子会话 `installModelSelection`；第 2 轮：真实 `DEEPSEEK_API_KEY` 端到端试跑并收集真实模型易错点——如仿真 HTML 协议偏差、`spoken_script` 含符号、单 Turn 发过多拍；第 3 轮：根据实测结果迭代提示词、校验错误信息与自动纠偏引导）。
- **主要风险**：
  - 真实模型生成 `stage_mount_sim` 的 `html_bundle` 时可能忘记实现 `dsh-course-sim/v1` 的 `HOST_INIT`/`INIT_ACK`/`PARAM_SET` 握手导致前端超时——**缓解策略**：在工具描述 + Skill 中提供最小可复用 HTML 模板，并在 Host 侧校验 `html_bundle` 包含 `dsh-course-sim/v1` 与 `INIT_ACK` 关键字，缺漏时返回结构化纠错提示让模型自修；
  - 真模型若单 Turn 调 8 次工具导致舞台跳拍，需靠 Phase 5 的前端逐拍播放队列 + 提示词节奏约束双保险解决。

---

### Phase 8：产品级 Web E2E 测试、快照与仓库门禁收口
- **目标**：把整套能力纳入 `deepseek-harness` 正式自动化验收体系（无 Key 可在 CI 稳定回放的浏览器 E2E + 全仓库静态/打包/覆盖率门禁）。
- **要改/新增的文件**：
  - **新增** `apps/web/tests/course.e2e.ts` 及配套 fixture `apps/web/tests/fixtures/course/`（参照 `apps/web/tests/read-aloud.e2e.ts` 与 `apps/web/tests/sidechat.e2e.ts`）：
    - 使用 `launchWebScaffold({ profile: { packages: [{ dir: COURSE_BUNDLE, enabled: true }] } })` 启动真实 Web 编排；
    - 挂载本地 loopback `/v1/tools/tts` double（验证真实认证头、按拍分段合成、举手立刻中止请求）；
    - 使用 recorded replay fixture（无 API Key 确定性回放）在真实 Chromium 中验收：`/course` 开课 → 自动开右侧舞台 → Math/Code/Sim 三区渲染 + Sim 滑块调参不重握手 → 音频流播放 → 圈选举手打开真实子会话答疑 → 回到课堂恢复进度 → 插件热禁用/热启用循环 + 刷新恢复；
    - 断言 `tripwire.pageErrors` 与 `tripwire.warnings` 为空。
  - **补齐** `packages/experimental/course/tests/` 单元测试分支覆盖，逼近仓库 `test:coverage` 每文件 100% 门禁要求；
  - **录制** PR 演示 GIF（按 `.agents/skills/record-browser-gif/SKILL.md` 与 `AGENTS.md` 要求，走真实服务器与模型流程，启动时加 `--patch apps/web/tests/pin-browse-picker.overlay.yml`）。
- **验收标准**：
  - `vitest run --config vitest.web.config.ts apps/web/tests/course.e2e.ts` 在无 API Key 环境下 100% 通过；
  - 本包及受影响文件的 `build`（`build:artifacts` + `build:check`）、`typecheck`、`lint`、`verify-package-meta`、`verify-client-ui-i18n`、`publint`、`test:coverage`（针对本包）全部通过。
- **预计 agy 轮数**：**2～3 轮**（第 1 轮：编写 `course.e2e.ts` + replay/TTS double fixtures 并跑通；第 2 轮：补齐 coverage 缺口、修 lint/hygiene/doc-sync 门禁；第 3 轮（如需）：真实服务录制验收 GIF）。
- **主要风险**：
  - 沙盒为 2 CPU，运行 `launchWebScaffold` + Chromium 可能耗时较长且依赖全量 `build:artifacts` 先就绪，需把长耗时构建与测试放到后台日志并严控单次测试超时配置；
  - `test:coverage` 对 `packages/*/*/src` 要求 100% 覆盖率，React UI 组件中的浏览器防御分支可能需要合理拆纯逻辑或加组件单测。

---

### Phase 9：发布与分发到用户环境/仓库
- **目标**：让最终用户无需克隆本工作区、无需手工改配置文件，即可把互动课程装进自己的 `deepseek-harness` 并长期升级。
- **可选发布路线与需要改/新增的文件**：
  - **路线 A（合入上游 `deepseek-harness` 官方可选包 —— 体验最好）**：
    - 登记 `@deepseek-ai/dsh-course-bundle` 到 `packages/util/official-bundles/src/bundles.ts` 的 `OPTIONAL_BUNDLES` 与 `apps/cli/package.json`；
    - 按 `dsh-official-plugin-artwork` 完成图标视觉评审，按 `dsh-pr-description` 拆分为干净的 PR（或 stacked PRs）；
    - 用户升级新版 `dsh` 后，在 Web **Plugins** 页直接拨动开关一键启用，零额外安装。
  - **路线 B（独立外部包发布至 npm 或用户自己的 GitHub 仓库 —— 无需等上游合并）**：
    - 在独立发布仓库或 monorepo 发布流程中构建 `course` + `course-bundle`（将 `workspace:*` 替换为真实 semver 范围，并正确声明 `engines.dsh` 与 `peerDependencies` 匹配目标 DSH 版本，见 `packages/boot/plugin-manager/README.md:77-86`）；
    - 发布到 npm（如 `@<scope>/dsh-course-bundle`）或推到用户 GitHub 仓库（构建产物提交或走 GitHub Release `.tgz`）；
    - 用户在自己机器通过 Web **Plugins → Install** 或 CLI 一条命令安装：
      - npm：`dsh plugin install @<scope>/dsh-course-bundle`
      - Git（带固定 40 位 commit 支持后续 `updateBundle`）：`dsh plugin install github:<owner>/<repo>#<commit>&path=packages/course-bundle`
      - 本地开发/内网：`dsh plugin install /abs/path/to/course-bundle` 或 `.tgz` tarball
  - **路线 C（自建 `plugin-market` 索引 —— 适合团队内多插件分发）**：
    - 配合 `packages/experimental/plugin-market-bundle` 维护一份 `index.json`（含中英文描述、图标、版本兼容声明与安装 spec），用户在 Web **Discover** 填一次索引 URL 即可浏览详情页、一键安装与一键升级（参考 `packages/boot/plugin-market/README.md:44-55`）。
- **验收标准**：
  - 在一个全新的干净 DSH profile（不含本开发仓库 `node_modules` 源码链接）中，通过选定路线完成「安装/启用 → 打开 Web → 真实开课有声 → 举手答疑 → 回到课堂」全流程验证；
  - `pnpm run publint` 对待发布包 0 error；无残留开发态 `workspace:*` 或指向本地路径的硬编码。
- **预计 agy 轮数**：**1～2 轮**（路线 A 需配合仓库 PR 审查与官方门禁；路线 B 需写打包发布脚本并在干净 profile 做一次 tarball/git 安装冒烟）。
- **主要风险**：
  - 路线 B 若脱离 `deepseek-harness` 主仓独立发布，`@deepseek-ai/dsh-*` 内部 API 目前处于 **pre-stable** 阶段（根 `AGENTS.md` 明确声明），DSH 小版本升级可能导致 `peerDependencies` / `engines.dsh` 不兼容或客户端 `tsdown` 外部模块表变动，必须锁定兼容的 DSH 版本范围并维护发布 CI。

---

## 三、推荐的执行顺序与理由

推荐严格按 **Phase 4 → Phase 5 → Phase 6 → Phase 7 → Phase 8 → Phase 9** 顺序推进：

1. **为什么先做 Phase 4（构建与 `course-bundle`）再做 Phase 5（Typert 接线）？**
   - 只有先把 `tsdown.config.ts`、`course-bundle` 项目引用与元数据跑通，插件才能在真实 `dsh web` 运行时里被加载出来；后续 Phase 5/6/7 每完成一步都能直接在真实 Web 产品中肉眼验证，避免继续在 Mock 演示页里「盲写」积累集成偏差。
2. **为什么 Phase 5（Typert 接线）在 Phase 6（流式音频）之前？**
   - TTS PCM 流本身就是 `CourseRemoteController` 上的 `@Remote({ mode: 'stream' })` 方法；先在 Phase 5 把 `./typert` + `./remote` 代码生成链路和 `ctx.remote.$mount` 踩通，Phase 6 只需往既有 Remote 控制器上新增两个流式方法即可，风险大幅降低。
3. **为什么 Phase 7（真实 LLM 提示词与联调）在 Phase 5/6 之后？**
   - 真实模型输出具有不确定性（多拍并发、复杂仿真 HTML、突然停在 Checkpoint 或被举手打断），必须在远程接线、逐拍队列和真音频都已就位的前提下做真模型联调，才能一次性观测到端到端体验并做有针对性的提示词调优，而不是反复返工。
4. **为什么 Phase 8（Web E2E）紧跟 Phase 7？**
   - 真模型联调稳定后，立刻把一次成功的真实授课 + 举手答疑过程录制成 keyless replay fixture 固化进 `apps/web/tests/course.e2e.ts`，既能长期防回归，又能顺带满足仓库测试门禁。
5. **总预算估算**：全流程约 **12～15 轮 agy**（若暂不做独立 Edge-TTS 网络后端、且 Phase 9 先走路线 B 或单 PR 路线 A，最快 **10～12 轮**即可达到「用户可装可用」的可用版本）。

---

## 四、需要用户拍板的决策点

在启动 Phase 4 之前，建议先确认以下 **6 个关键决策**：

### 决策 1：最终交付与发布目标（决定包名、目录结构与门禁范围）
- **选项 A（推荐，若计划向 `deepseek-harness` 提 PR 或自用源码构建）**：作为 `deepseek-harness` 仓内官方实验可选包（`packages/experimental/course-bundle`，进 `OPTIONAL_BUNDLES`，跟随 DSH 版本发布）。优点：原生在 **Plugins** 页一键开关，无需维护外部兼容层；缺点：需要过仓库全部严格门禁（8 语言、100% 单测覆盖率、图标评审、bilingual docs）。
- **选项 B（若目标是发到你自己的独立 GitHub 仓库 / npm 供现有 DSH 用户安装）**：仓内保持最小耦合，额外准备独立发布脚本打包成可 `dsh plugin install` 的 npm/Git bundle（声明 `engines.dsh`）。优点：不依赖上游 PR 合并，随时发版给用户；缺点：DSH API 仍在 pre-stable 期，需自己跟进版本适配。
- **选项 C（折中）**：先按选项 A 标准在当前分支做完 Phase 4～8 跑通产品体验，Phase 9 再决定提上游 PR 还是导出到个人仓库发 `.tgz`/npm。

### 决策 2：答疑浮层（`QaOverlay`）在真实产品中的渲染形态
- **选项 A（推荐）**：**直接嵌入 DSH 原生会话组件**（复用 `client-ui-sidechat` 的 `SessionProvider` + `conversation.content`，折叠继承历史，自带流式 Markdown/KaTeX/代码高亮/工具卡片/多轮追问输入框/停止按钮）。优点：零重复造轮子、完整支持真实模型思考过程与追问、与产品视觉天然统一；缺点：`QaOverlay` 需依赖 `dsh-client-ui-conversation` 与 `dsh-client-resources`。
- **选项 B**：保留自绘 `QaOverlay`，由 Host 监听子会话事件流并经自定义 Typert stream 转发纯文本 delta。优点：UI 极简独立；缺点：丢掉原生代码/公式/思考块渲染与取消能力，维护成本高。

### 决策 3：真实语音（TTS）的默认后端策略
- **选项 A（推荐）**：**复用仓库已有 `ctx.textToSpeech` + `dsh-text-to-speech-deepseek` 为主通道**（与 `read-aloud-bundle` 共用凭据和音色配置，通过 Typert 流式推 200ms PCM），未登录/无 Key/断网时自动降级到浏览器 `speechSynthesis` 与静音字幕计时器；Edge-TTS 暂保持独立可选扩展而不绑定首期上线。
- **选项 B**：在 Phase 6 同步落地一个真实的 `@deepseek-ai/dsh-text-to-speech-edge`（调用微软 Edge 免费在线接口），让没有 DeepSeek TTS 余额的用户也能直接听到高质量神经语音。缺点：依赖非官方第三方接口，稳定性与代理/风控不可控，且不适合进官方仓。

### 决策 4：课程启动入口与对普通会话的零侵入边界
- **选项 A（推荐）**：提供 **`/course <主题>` 斜杠命令** + 右侧栏 Guide 卡片入口 + 可选的 `course_start_planning` 工具（当用户显式说「给我上一节关于 XXX 的互动课」时由按需 Skill 引导模型调用）；在 `phase === 'IDLE'` 时不注入冗长系统提示词，保证普通编程对话零 KV Cache 退化。
- **选项 B**：仅允许用户通过 `/course` 命令或 UI 按钮手动开课，不把 `course_start_planning` 暴露给模型，彻底杜绝模型在普通聊天里误开课。

### 决策 5：单 Turn 多拍输出时的视觉与语音同步策略
- **选项 A（推荐）**：**前端逐拍缓冲播放 + 提示词节奏引导双保险**——投影记录每拍增量帧，前端按 `TtsQueue` 播完第 `N` 拍再切换到第 `N+1` 拍的板书/代码/仿真画面（同时提供「快进到最新拍」按钮）；提示词同时引导模型每轮只推 1～3 拍并在关键点用 `checkpoint_prompt` 互动停顿。
- **选项 B**：在 Host 工具层硬限制单 Turn 最多调用 1 次 `speak_beat`（类似 `checkpoint_prompt` 结束当前 Turn），强迫前端播放完再由前端发回执驱动下一拍。优点：后端状态即当前画面；缺点：每拍都多一次 LLM 往返，token 与延迟显著上升。

### 决策 6：8 语言本地化与官方门禁的处理方式
- **选项 A（推荐）**：Phase 4 即补齐全部 8 语言（`en/zh/ja/es/fr/de/ru/pt`）元数据与 UI 词典，并按仓库标准跑 `verify-package-meta`、`verify-client-ui-i18n` 与 `client-bundle-purity`，避免后期返工。
- **选项 B**：若最终只发个人私有仓库不走上游 PR，可先维护中/英双语并在剩余 6 语言文件先以英文占位通过结构检查，节省早期文案维护成本。

---

## 五、已定决策

以下 6 项决策已由用户确认，全部采纳推荐方案，作为 Phase 4 ～ Phase 9 实施基准：

| 决策项 | 已定方案 | 结论要点 |
| --- | --- | --- |
| 决策 1：交付与发布目标 | **1-C** | 按上游官方可选包标准完成 Phase 4 ～ Phase 8（完整构建管线、8 语言、文档与门禁），Phase 9 再最终拍板提上游 PR 或导出独立包发布。 |
| 决策 2：答疑浮层渲染形态 | **2-A** | 嵌入 DSH 原生会话组件（复用 `client-ui-sidechat` 的 `SessionProvider` + `conversation.content`，折叠继承历史，原生支持流式 Markdown/KaTeX/代码/多轮追问）。 |
| 决策 3：真实语音默认后端 | **3-A** | 复用仓库 `ctx.textToSpeech` + `dsh-text-to-speech-deepseek` 作为主语音通道，浏览器 `speechSynthesis` 与静音计时器兜底；Edge-TTS 暂不做外网实现。 |
| 决策 4：课程启动入口与隔离边界 | **4-A** | 提供 `/course <主题>` 斜杠命令 + 右侧栏 Guide 入口 + 按需 Skill 引导的 `course_start_planning` 工具；`IDLE` 阶段不注入冗长系统提示词，保持普通对话零 KV Cache 退化。 |
| 决策 5：单 Turn 多拍视觉/语音同步 | **5-A** | 前端逐拍缓冲按语音完成节奏推进 + 提示词节奏引导双保险（每轮推荐 1～3 拍并在关键点用 `checkpoint_prompt` 互动停顿）。 |
| 决策 6：8 语言本地化与官方门禁 | **6-A** | Phase 4 一次性补齐仓库 8 种出厂语言（`en/zh/ja/es/fr/de/ru/pt`）元数据与 UI 词典，对齐 `verify-package-meta`、`verify-client-ui-i18n` 与 `client-bundle-purity` 门禁。 |
