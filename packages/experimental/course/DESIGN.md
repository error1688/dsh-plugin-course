# `@deepseek-ai/dsh-course`（`dsh-plugin-course`）Phase 0 源码侦察与架构设计

> 本文档记录 **Phase 0 源码侦察结果与用户确认后的最终架构拍板**。所有 import 路径、类型签名、服务接口、UI Slot ID 均经仓库源码直接核实并标注来源文件路径与行号；仓库中不存在的项均明确标注 **「未找到」**，未作任何猜测。

### 0. 已确认架构拍板（进入 Phase 1）

- **插件目录与包名**：确认为 `packages/experimental/course/` 与 `@deepseek-ai/dsh-course`。
- **`Code Stage` 技术选型**：Phase 2 前端演练场采用 **CodeMirror 6**（本轮 Phase 1 仅实现后端状态机、5 个工具与单元测试，不涉及前端实现与编辑器依赖）。
- **语音合成（TTS）路线**：先复用仓库已有的 `ctx.textToSpeech`（`@deepseek-ai/dsh-text-to-speech`），Phase 3 将 Edge-TTS 作为 `SynthesisProvider` 后端注册到 `ctx.textToSpeech`。
- **主舞台挂载位**：右侧栏 `sidebar.right.pane.tab`（`keepMounted: true`）+ `conversation.input.dock` 节拍控制条 + `tool.call.toolview` 课程卡片。

---

## 1. 源码侦察核实清单

### 1.1 插件选址与命名规范核实

- **选定插件目录**：`packages/experimental/course/`
- **选定 npm 包名**：`@deepseek-ai/dsh-course`（对应 `COURSE_TASK.md:1` 中的概念名 `dsh-plugin-course`）
- **选址依据（全部经源码核实）**：
  1. `packages/extensions/` 仅用于「Agent 运行时自省与动态 Cordis Runner」子系统（`tool-cordis`、`cordis-host-runner`、`cordis-client-runner`、`ui-cordis`、`creation-recommendations`、`plugin-recommendations`），不承接业务特性插件（`packages/extensions/README.md:10-33`）。
  2. 非实验组的运行时包必须具有默认产品挂载或在 `PRODUCT_PACKAGE_POLICY` 中登记产品分类（`packages/README.md:93`、`scripts/product-package-policy.ts:18-64`）；新孵化、可选启用的端到端能力均归属 `packages/experimental/`（`packages/experimental/README.md:24-30`、`packages/experimental/AGENTS.md:5`）。
  3. **关键技术门禁**：仅 `packages/experimental/` 下的生产源码允许调用 `appendPluginRecord()` 写入 `ignorable: true` 的 `plugin:<ns>/<name>` 会话日志记录（`packages/core/session-store/src/index.ts:137-139`，受 `verify-plugin-record-callers` 门禁检查），可在不修改 `SESSION_FORMAT_VERSION = 4` 与已发布 `SessionEventMap` 契约的前提下实现课程状态持久化与回放。
  4. **命名约束**：实验包必须使用无 `experimental` 前缀的 `@deepseek-ai/dsh-<name>` 命名，并登记到 `EXPERIMENTAL_PACKAGE_NAME_EXCEPTIONS`（`packages/experimental/AGENTS.md:6`、`scripts/experimental-package-policy.ts:8-56`、`scripts/check-workspace-constraints.ts:456-490`）。
  5. **双面单包先例**：仓库中已存在将 Host 服务/工具/Projection、Web Client Slot UI 与 `cordis.patch.yml` 聚合在单个实验包内的完整范本：
     - `packages/experimental/timeline/`（`@deepseek-ai/dsh-timeline`，`package.json:1-123`、`tsconfig.json:1-11`、`tsconfig.host.json:1-67`、`tsconfig.client.json:1-76`、`tsdown.config.ts:1-4`）
     - `packages/experimental/client-ui-sidechat/`（`@deepseek-ai/dsh-client-ui-sidechat`，含 Host `TypertRemoteService` + `@Remote('fork')` + Client `./remote` / `./typert` 导出，`package.json:1-124`、`src/index.ts:33-83`）

---

### 1.2 Cordis 服务注册与插件导出规范

| 机制 | 真实 import 路径 | 核实签名 / 规范 | 来源文件与行号 |
|---|---|---|---|
| Cordis 上下文与服务基类 | `@deepseek-ai/cordis` | `import { Context, Service } from '@deepseek-ai/cordis'`；服务类 `export default class Xxx extends Service`（`super(ctx, '<key>')`）；函数插件命名导出 `name` / `inject` / `Config` / `apply`，**严禁**与默认导出混用 | `packages/AGENTS.md:5`、`packages/core/session-store/src/index.ts:9,593,611-612,773` |
| 配置 Schema 校验 | `@deepseek-ai/schemastery` | `import z from '@deepseek-ai/schemastery'`，`static Config = z.object({ ... })` | `packages/core/tools/src/index.ts:4,115-118`、`packages/experimental/text-to-speech/src/index.ts:3,41-44` |
| 副作用与监听释放 | `@deepseek-ai/cordis` | 所有注册必须通过 `ctx.effect(...)` / `ctx.on(...)`；可选服务用 `ctx.get(name)`，必需服务声明在 `inject` 后读 `ctx.<name>` | `AGENTS.md`（Conventions）、`packages/AGENTS.md:6` |
| 品牌化 ID | `@deepseek-ai/dsh-brand` | `import { brandString, type Branded } from '@deepseek-ai/dsh-brand'` | `packages/core/session/src/types.ts:1,23,30-32` |
| 统一错误基类 | `@deepseek-ai/dsh-llm` | `import { HarnessError } from '@deepseek-ai/dsh-llm'`（`super(message, code, options)`） | `packages/core/tools/src/contracts.ts:2,179-187,422-431` |
| Typert 远程服务（Host → Client RPC） | `@deepseek-ai/dsh-typert-protocol` | `import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'`；`export default class CourseService extends TypertRemoteService` + `@Remote('methodName')` | `packages/typert/protocol/src/index.ts:16`、`packages/experimental/client-ui-sidechat/src/index.ts:10,33-54`、`packages/experimental/read-aloud/src/index.ts:12,69,86` |
| Host → Client 原始 RPC 通道（备选） | `@deepseek-ai/dsh-client-connection/client` | `connection.rpc.call(channel, method, payload, signal)`（`timeline` 采用） | `packages/experimental/timeline/src/client/index.ts:15,59,71` |
| JSON 安全值类型 | `@deepseek-ai/dsh-util-values` | `import type { JsonValue } from '@deepseek-ai/dsh-util-values'` | `packages/core/tools/src/contracts.ts:9`、`packages/core/session/src/types.ts:18` |

---

### 1.3 `ctx.tools` 工具注册与 JSON Schema 强制子集

| 符号 / 能力 | 真实 import 路径 | 核实签名 / 约束 | 来源文件与行号 |
|---|---|---|---|
| `ctx.tools` 服务声明 | `@deepseek-ai/dsh-tools` | `declare module '@deepseek-ai/cordis' { interface Context { tools: ToolsService } }` | `packages/core/tools/src/index.ts:34-38` |
| 工具注册方法 | `@deepseek-ai/dsh-tools` | `ToolsService.register(tool: ToolDefinition): () => void`（通过 `ctx.effect` 绑定到调用方 fiber；`agent.ctx` 下注册为单 Agent 作用域） | `packages/core/tools/src/index.ts:168-198` |
| 作用域限制与守卫 | `@deepseek-ai/dsh-tools` | `ToolsService.restrict(filter: ToolRestriction): () => void`（仅允许在 `agent.ctx` 作用域内调用）；`ToolsService.guard(guard: ToolGuard): () => void` | `packages/core/tools/src/index.ts:273-296,583-585` |
| 工具定义辅助函数 | `@deepseek-ai/dsh-tools` | `defineTool<const S extends ParameterSchemaSpec, const O extends ValueSchemaSpec>(options: DefineToolOptions<S, O>): ToolDefinition` | `packages/core/tools/src/schema.ts:484-561` |
| `ToolDefinition` 关键字段 | `@deepseek-ai/dsh-tools` | 必填：`name`、`description`、`parameters`、`output: { schema, render(args, value), presentationMeta?(args, value) }`、`execute(args, exec: ToolRunContext)`；可选：`environment?: 'bound' \| 'explicit' \| 'independent'`、`timeoutMs?`、`isConcurrencySafe?(args)`、`presentCall?(args)`、`presentResult?(args, result)` | `packages/core/tools/src/contracts.ts:19-26,57-173,190` |
| `ToolRunContext` 关键能力 | `@deepseek-ai/dsh-tools` | `exec.callId`、`exec.agent?: Agent`、`exec.signal: AbortSignal`、`exec.deferContext(context: UserMessage): void`、`exec.concludeTurn(): void`（标记本次成功结果为本 Turn 终点，阻止模型立即空转） | `packages/core/tools/src/contracts.ts:249-280,311-330,350-367` |
| 工具错误类 | `@deepseek-ai/dsh-tools` | `ToolArgsError`（code `INVALID_ARGS`）、`ToolContextUnavailableError`（code `TOOL_CONTEXT_UNAVAILABLE`） | `packages/core/tools/src/schema.ts:462-471`、`packages/core/tools/src/contracts.ts:422-431` |
| **强制 JSON Schema 子集** | `@deepseek-ai/dsh-tools`（内部 `json-schema.ts`） | **仅允许以下约束关键字**：`type`、`oneOf`、`properties`、`required`、`additionalProperties`、`items`、`enum`、`const`；**仅允许以下注解关键字**：`description`、`title`、`default`、`examples`；`type` 仅允许 `'object' \| 'array' \| 'string' \| 'number' \| 'integer' \| 'boolean' \| 'null'`（DSL 额外支持 `'json'`）。**禁止** `minimum`/`maximum`/`minLength`/`maxLength`/`pattern`/`format`/`minItems`/`anyOf` 等关键字（传入会在注册期抛 `JsonSchemaError`）。DSL 中所有嵌套或输出 `type: 'object'` **必须显式声明** `additionalProperties: boolean` | `packages/core/tools/src/json-schema.ts:21,76-87,257-268,368-370`、`packages/core/tools/src/schema.ts:69-73,368-370` |

---

### 1.4 `ctx.sessions`、`ctx.sessionData`、`ctx.agents` 与 Fork / 分支 API 核实

> **重要核实结论**：**`ctx.sessions.fork` / `SessionStore.fork`：未找到。**
> 源码核实 `ctx.sessions`（接口 `SessionStore`，`packages/core/session/src/store.ts:16-90`；实现 `packages/core/session-store/src/index.ts:593-773`）仅提供 `messageProjections`、`registerMessageProjection`、`enter`、`announce`、`flush`、`get`、`list`（以及实现类的 `prepare`），不包含任何 `fork` 或 `branch` 方法。仓库的实际 Fork 能力分布在 **四层协作 API** 中，全部核实如下：

| 层级 | 真实 import 路径 | 核实符号与签名 | 来源文件与行号 |
|---|---|---|---|
| **1. 会话种子构造（纯函数）** | `@deepseek-ai/dsh-session` | `buildForkSeed(events: readonly SessionEvent[], boundary: SessionSeq): SessionEvent[]`（复制 `[0..boundary]`，追加 `session/end-seed { inherited: true }`，并对未闭合 turn/step 补齐 `forked` closer） | `packages/core/session/src/fork.ts:21-30`、`packages/core/session/src/index.ts:20` |
| **2. 数据层 Fork（推荐 Host 内部调用）** | `@deepseek-ai/dsh-session-data` | `ReadonlySessionData.fork(childId: SessionId, options: SessionForkOptions): Promise<SessionData>`（其中 `SessionForkOptions = { at: SessionSeq; meta?: SessionForkMeta }`）；通过 `session.readonlyView().fork(...)` 调用；配套纯函数 `buildForkCreation(source, childId, options)`；服务声明 `Context.sessionData: SessionDataService` | `packages/core/session-data/src/data.ts:11-15,47-55,119,197-229,248-260`、`packages/core/session-data/src/augment-session.ts:10-18` |
| **3. Agent 创建层（Host 发布子会话）** | `@deepseek-ai/dsh-agent` | `ctx.agents.create(options: CreateAgentOptions): Promise<AgentHandle>`（支持 `sessionId`、`seed`、`parentSource: { sessionId, endSeq }`、`inheritedEventCount`、`meta: { cwd?, parentSession?, isSeeded?, origin?: 'subagent' \| 'side', agentPreset? }`、`agentOptions`、`setup`）与 `ctx.agents.createFromData(data: SessionData, options: CreateAgentFromDataOptions): Promise<AgentHandle>` | `packages/core/agent/src/index.ts:31-35,67-133,162-178,455-465,490-504`、`packages/core/session/src/types.ts:146` |
| **4. 控制器与客户端 Fork（Remote / Client）** | `@deepseek-ai/dsh-api-session-controller` / `@deepseek-ai/dsh-api-session-controller/client` | Host：`SessionController.fork(request: SessionForkRequest): Promise<SessionForkValue>`（`@Remote('fork')`，支持 `origin?: 'side'`，内部调用 `source.data.fork` + `agents.createFromData`）；Client：`ISessions.fork(opts: { sessionId, atSeq?, increaseTitle?, onCreated?, allowMigration?, origin?: 'side' }): Promise<SessionId>` | `packages/api/session-controller/src/index.ts:271-273`、`packages/api/session-controller/src/commands.ts:230-334`、`packages/api/session-controller/src/client/contract/sessions.ts:155-164` |
| **现成运行中 Turn 分支参考** | `packages/experimental/client-ui-sidechat` | `forkSideConversation(ctx, sessionId)`：允许在**运行中的 turn** 截断 fork（以最新 `persistedEventCount` 内最后一条已存事件为 `boundary`），并在 `setup` 中调用 `agent.inbox.clear()` 避免子会话执行主课队列中未消费的输入，同时设置 `meta: { isSeeded: true, origin: 'side', parentSession: sessionId }` | `packages/experimental/client-ui-sidechat/src/fork.ts:28-32,52-66,83-149`、`src/index.ts:51-54` |
| **Session 类型与事件日志** | `@deepseek-ai/dsh-session` / `@deepseek-ai/dsh-session/types` | `SessionId`、`SessionSeq`、`SessionLogOffset`、`SessionOrigin = 'subagent' \| 'side'`、`SessionEventMap`、`PluginRecordMap`、`PluginRecordType = \`plugin:${string}\``、`SESSION_FORMAT_VERSION = 4`；`Session.readEvents(fromSeq?, toSeqExclusive?)`（**注意**：`eventAt`/`snapshotEvents`/`ownEvents` 均标记 `@deprecated`，新代码禁止调用） | `packages/core/session/src/types.ts:23-68,92,146,274,521-546`、`packages/core/session/src/session.ts:71-108` |
| **实验插件日志记录** | `@deepseek-ai/dsh-session-store` | `appendPluginRecord<K>(session, type: K, data): SessionSeq`（写入 `ignorable: true` 的 `plugin:*` 事件）、`pluginRecordOf(event): PluginRecord \| undefined` | `packages/core/session-store/src/index.ts:153-173` |
| **Session 投影（Host → Client 实时同步）** | `@deepseek-ai/dsh-session-projection` / `@deepseek-ai/dsh-session-projection/types` | `ctx.sessionProjections.register(definition: ProjectionDefinition<K, S>): Promise<ProjectionHandle<S>>`；通过 `declare module '@deepseek-ai/dsh-session-projection/types' { interface SessionProjectionMap { course: SessionProjectionSummaryExcluded<CourseProjectionView> \| null } }` 暴露到前端 `useProjection('course')` 与 `sessions.binding(sessionId)?.session.projections.faceOf('course')` | `packages/session/session-projection/src/index.ts:31-35,52-74,84-134,332-350`、`packages/session/session-projection/src/types.ts:31-42`、`packages/experimental/timeline/src/client/index.ts:191` |
| **Agent 驱动与打断/唤醒** | `@deepseek-ai/dsh-agent` | `Agent.cancel(cause: AgentCancelCause, options?: { keepInbox?: boolean })`、`Agent.followup(message: UserMessage)`、`Agent.steer(message: UserMessage)`、`Agent.inject(message: UserMessage)`、`Agent.whenIdle()`、`Agent.inbox.clear()`；事件：`agent/created`（serial）、`agent/pre-step`（waterfall）、`agent/turn-stopping`（serial）、`agent/status`（emit） | `packages/core/agent/src/runtime-types.ts:191-272,291-418` |
| **沙盒命令执行（备课期验算）** | `@deepseek-ai/dsh-shell` | `Context.shell: ShellExecutor`；`resolve(request: ShellExecRequest): ShellExecSpec` + `execute(spec: ShellExecSpec): Promise<ShellExecution>` | `packages/shell/shell/src/index.ts:30-34,64-94` |

---

### 1.5 `dsh-client-ui-slots` 与 Web UI Slot 系统核实

#### A. 核心 import 路径与类型签名

> **重要约束**（`packages/client/AGENTS.md:96`）：仓内代码导入 `ui-slots`、`ui-primitives`、`ui-dockkit` 时**必须**使用 `/client` 子路径（如 `@deepseek-ai/dsh-client-ui-slots/client`），不可使用裸包根路径。

| 符号 / 能力 | 真实 import 路径 | 核实签名 / 约束 | 来源文件与行号 |
|---|---|---|---|
| `SlotMap` / 槽位元类型 | `@deepseek-ai/dsh-client-ui-slots/client` | `SlotMap`、`SlotFactoryMap`、`LocaleNamespaceMap`、`SlotKind = 'single' \| 'list' \| 'keyed' \| 'chain' \| 'hoc'`、`SlotScope = 'root' \| 'session-maybe' \| 'session'`、`SlotEntryDef` | `packages/client/ui-slots/src/client/index.ts:26-47,101-140` |
| 派生组件 Props 分享 | `@deepseek-ai/dsh-client-ui-slots/client` | `PropsRuntime<K, EntryKey?>`、`PropsRenderSlots<S>`、`PropsRenderFactories`、`PropsStore<H>`、`InjectFace<I>`、`PropsLocale<N>`、`ComposedProps<K, EntryKey, S, H, I, M, N>`（组件**严禁**接收 `ctx` 或手写派生字段） | `packages/client/ui-slots/src/client/index.ts:255-262,409-434,532-534,622-648`、`packages/client/AGENTS.md:13,42-44` |
| `ctx.slots` 服务声明与方法 | `@deepseek-ai/dsh-client-ui-renderer/client` | `declare module '@deepseek-ai/cordis' { interface Context { slots: SlotRegistry; uiRenderer: UiRendererService } }`；方法：`ctx.slots.inject(key, callback)`（等待目标 Slot 声明并在卸载/重声明时自动重建）、`ctx.slots.register(options, Component)`、`ctx.slots.registerFactory(options, Component)` | `packages/client/ui-renderer/src/client/index.ts:42-58`、`packages/client/ui-renderer/src/client/registry.ts:139,200-290`、`packages/client/ui-slots/src/client/index.ts:1222-1267` |
| 客户端状态 Store 引擎 | `@deepseek-ai/dsh-client-store` | `createSnapshotStore`、`defineStore`、`ObservableSnapshot`、`SnapshotSelectorHook`（位于 `PLATFORM_MODULES` 基线外部依赖，动态包自动共享） | `packages/client/web/src/platform.ts:13-20`、`packages/experimental/timeline/src/client/index.ts:2` |
| Session 标准 Props（自动注入到 `session` 作用域组件） | `@deepseek-ai/dsh-client-ui-session/client` | `sessionId: SessionId`、`useSession`、`useProjection`、`useAccess`；全局标准 Props：`useSessions`、`useSessionRetainInfo`、`useSessionAccess` | `packages/client/ui-session/src/client/index.ts:140-168` |
| 右侧栏标签页注册服务 | `@deepseek-ai/dsh-client-ui-sidebar-right/client` | `Context.sidebarRight: SidebarRightController`（`openTabIn(sessionId, kind)`、`openResource(...)`、`isExpanded()`、`toggleExpanded()`、`mounted`）；`Context.sidebarRightTabs: SidebarRightTabRegistry`（`register(def: SidebarRightTabDefinition)`，支持 `keepMounted?: boolean`） | `packages/client/ui-sidebar-right/src/client/index.ts:94-101`、`packages/client/ui-sidebar-right/src/client/tab-registry.ts:94-120`、`packages/client/ui-sidebar-right/src/client/service.ts:224` |
| 已有基础 UI 原语与公式/高亮 | `@deepseek-ai/dsh-client-ui-primitives/client` | 已内置并导出：`FenceMathBlock`（KaTeX）、`MarkdownText`（含 `katex ^0.18.7` + `katex/dist/katex.min.css`）、`CodeBlock`、`FenceCodeBlock`、`DiffBlock`、`useCodeHighlighter`（Shiki `^4.4.3`）、`SegmentedTabs`、`Button`、`Tag`、`Pill`、`Modal`、`Toast` | `packages/client/ui-primitives/package.json:47,54-56`、`packages/client/ui-primitives/src/client/index.ts:19-29,53,79,96,109,120-130`、`packages/client/ui-primitives/src/client/markdown/katex.tsx:20,95` |

#### B. 核实可用 UI Slot ID 列表与本插件挂载策略

以下 Slot ID 均直接核实自 `packages/extensions/cordis-client-runner/src/client/slot-catalog.ts` 及对应声明源文件：

| Slot ID | `kind` | `scope` | 来源文件与行号 | 本插件用途与挂载评估 |
|---|---|---|---|---|
| `sidebar.right.pane.tab` | `keyed` | `session` | `packages/client/ui-sidebar-right/src/client/contract/slots.ts:59-64` | **【主推荐：三合一黑板舞台主挂载位】** 先通过 `ctx.sidebarRightTabs.register({ id: '@deepseek-ai/dsh-course', kind: 'course-stage', keepMounted: true, ... })` 注册标签类型，再用 `key: '@deepseek-ai/dsh-course'` 注册舞台组件。优势：与左侧 Chat 对话天然并排分屏，原生支持拖拽调整宽度、停靠/浮动/全屏切换，且 `keepMounted: true` 保护 iframe 仿真与音频状态不被切页销毁 |
| `sidebar.right.pane.tab.title` | `keyed` | `session` | `packages/client/ui-sidebar-right/src/client/contract/slots.ts:73-78` | **【推荐】** 动态显示当前课程阶段徽标（备课中 / 授课第 N 拍 / 举手答疑中 / 检查点等待作答） |
| `conversation.view` | `list` | `session` | `packages/client/ui-conversation/src/client/contract/slots.ts:289` | **【可选扩展视图】** 以 `id: 'course-stage'` 注册为会话顶部并列 View Tab（与 `chat`、`trajectory` 并列），用于窄屏或沉浸式全屏听课模式 |
| `conversation.input.dock` | `list` | `session` | `packages/client/ui-conversation/src/client/contract/slots.ts:309` | **【推荐：音视频节拍控制条】** 在输入框正上方显示当前节拍播放/暂停、倍速、预取队列状态、举手提问按钮及一键展开右侧舞台开关（参考 `timeline` 的 `TaskDock` 挂载，`packages/experimental/timeline/src/client/index.ts:254-273`） |
| `conversation.session.header.actions` | `list` | `session` | `packages/client/ui-conversation/src/client/contract/slots.ts:254-258` | **【推荐】** 在会话标题栏放置「进入/退出网课舞台」快捷按钮 |
| `conversation.composer` | `chain` | `session` | `packages/client/ui-conversation/src/client/contract/slots.ts:294` | **【可选：CHECKPOINT 交互卡】** 在状态机处于 `CHECKPOINT` 时由纯 `select(owner)` 匹配并临时接管底部输入区展示随堂小测题卡，作答提交后自动交回默认输入栏（支持 `overlay: true` 保留草稿） |
| `tool.call.toolview` | `keyed` | `session` | `packages/client/ui-tool/src/client/contract/slots.ts:21-25` | **【推荐：5 个课程工具专用卡片】** 按 wire 工具名注册 `math_append_step`、`code_apply_patch`、`stage_mount_sim`、`speak_beat`、`checkpoint_prompt` 的精简回放卡片，点击卡片可定位跳转右侧舞台对应步骤/代码行/仿真 |
| `conversation.chat.text-interaction` | `keyed` | `session` | `packages/client/ui-chat/src/client/contract/slots.ts:440` | **【可选：正文选区举手】** 监听 Chat 流文本划选，提供「针对选中内容举手提问」触发入口（舞台内 Math Board 步骤与 Code Stage 行点击举手由舞台组件自身直接触发） |
| `shell.overlay` | `list` | `root` | `packages/client/ui-layout/src/client/index.ts:107` | **【可选：全局状态通知/Toast】** 展示 Fork 失败或 TTS 降级提示（参考 `client-ui-sidechat` `src/client/mount.ts:50-53`） |
| `plugins.bundle.config` | `keyed` | `root` | `packages/client/ui-plugin-manager/src/client/slot-contract.ts:172` | **【可选：插件配置页】** 以 `key: '@deepseek-ai/dsh-course'` 提供语速、TTS 提供商、自动展开舞台等配置表单 |
| 其他已核实但**不建议替换**的 `single` 槽位 | `single` | `root` / `session` | `root`（`ui-renderer/src/client/registry.ts:44`）、`sidebar`（`ui-layout/src/client/index.ts:70`）、`rightbar`（`ui-layout/src/client/index.ts:89`）、`main.conversation`（`ui-conversation/src/client/contract/slots.ts:229`）、`conversation.chat.aside`（`ui-chat/src/client/contract/slots.ts:456`） | 均已被核心壳层占据，注册同级会遮蔽（shadow）官方 UI，违反扩展规范（`docs/subsystems/slots.md:297`） |

---

### 1.6 仓库现状中「未找到」的项汇总

| 侦察项 | 核实结论 | 证据与后续阶段应对策略 |
|---|---|---|
| `ctx.sessions.fork` / `SessionStore.fork` | **未找到** | `packages/core/session/src/store.ts:16-90` 与 `packages/core/session-store/src/index.ts:593-773` 无 fork 方法。改用已核实的 `ReadonlySessionData.fork` + `ctx.agents.createFromData` 或 `buildForkSeed` + `ctx.agents.create`（参见 1.4 节与 `packages/experimental/client-ui-sidechat/src/fork.ts:83-149`） |
| CodeMirror / Monaco 编辑器依赖 | **未找到** | `packages/client/*/package.json`、`packages/experimental/*/package.json` 与根 `package.json` 均无相关依赖（仅 `packages/experimental/inspector/scripts/devtools/source.ts:69` 涉及上游 DevTools 构建脚本）。**已拍板**：Phase 2 前端 `Code Stage` 引入 **CodeMirror 6**（Phase 1 不涉及前端）；`Math Board` 复用仓内已内置的 KaTeX (`@deepseek-ai/dsh-client-ui-primitives/client`) |
| Edge-TTS Provider 与浏览器 Web Speech 封装 | **未找到** | 仓库已有抽象语音合成服务 `ctx.textToSpeech`（`packages/experimental/text-to-speech/src/index.ts:16-21,40-77`）、DeepSeek 云端实现 `@deepseek-ai/dsh-text-to-speech-deepseek`（`packages/experimental/README.md:74`）及分段拉取控制器 `ctx.readAloud`（`packages/experimental/read-aloud/src/index.ts:23-28,69-95`），但无 Edge-TTS 与 `window.speechSynthesis` 适配器。**已拍板**：语音统一走仓库既有 `ctx.textToSpeech`，Phase 3 将 Edge-TTS 作为 `SynthesisProvider` 后端接入 `ctx.textToSpeech` |
| Host Webserver 全局 HTTP `Content-Security-Policy` 响应头 | **未找到** | `packages/host/` 下无全局 CSP 头设置（仅 `packages/api/session-controller/src/media-references.ts:20` 对媒体引用加 `sandbox; default-src 'none'`）。由本插件在仿真 `iframe` 自身强制 `sandbox="allow-scripts"` 与 `<meta http-equiv="Content-Security-Policy">` |
| 仓库内通用 `iframe` 仿真 `postMessage` 协议 | **未找到** | `packages/client/script-realm-iframe/src/client/iframe.ts:15-169` 为无 sandbox 的同源脚本域；`packages/client/ui-sidebar-documentpreview/src/client/html/HtmlBody.tsx:68` 明确禁止 iframe 消息回传（`bootstrap.ts:12`）。本设计第 5 节独立定义 `dsh-course-sim/v1` 协议 |

---

## 2. 插件目录结构与构建注册拓扑

遵循 `packages/experimental/timeline` 与 `packages/experimental/client-ui-sidechat` 的双面（Host + Client + Bundle Patch）单包规范，目录规划如下（Phase 0 **仅创建 `DESIGN.md`**，其余文件在 Phase 1–3 按阶段落地）：

```text
packages/experimental/course/
├── DESIGN.md                        # [Phase 0 已产出] 源码侦察与架构设计文档
├── package.json                     # [Phase 1] @deepseek-ai/dsh-course；声明 exports(., ./client, ./remote, ./typert, ./types, ./cordis.patch.yml, ./locale/*.json, ./src/*) 与 dsh.bundle + dsh.client
├── cordis.patch.yml                 # [Phase 1] 注入 '@deepseek-ai/dsh-course' 的默认可选 bundle patch
├── tsconfig.json                    # [Phase 1] solution-only 根配置，references: [tsconfig.host.json, tsconfig.client.json]
├── tsconfig.host.json               # [Phase 1] extends ../../../tsconfig.base.json，编译 Host 与共享纯模块
├── tsconfig.client.json             # [Phase 2] extends ../../../tsconfig.base.client.json，编译 src/client 与共享纯类型
├── tsdown.config.ts                 # [Phase 1/2] 调用 ../../client/tsdown.client.ts 的 clientBundle(..., { hostPhase: true })
├── README.md                        # [Phase 1] 按 cookbook 规范含 Model Experience 与 Known Limitations
├── locale/
│   ├── en.json                      # [Phase 1] 插件展示元数据（sentence case）
│   └── zh.json                      # [Phase 1] 中文元数据（后续补齐 ja/es/fr/de/ru/pt.json 以通过 check:i18n）
├── src/
│   ├── index.ts                     # [Phase 1] Host 入口：默认导出 CourseService (extends TypertRemoteService)，提供 ctx.course
│   ├── types.ts                     # [Phase 1] 纯类型文件（无运行时代码）：状态机、课程脚本、板书/代码/仿真/节拍/检查点类型、PluginRecordMap & SessionProjectionMap 声明合并
│   ├── errors.ts                    # [Phase 1] CourseError (extends HarnessError) 与稳定错误码枚举
│   ├── state-machine.ts             # [Phase 1] 纯确定性 CourseService 状态机（状态、事件、守卫、转移表、断言）
│   ├── projection.ts                # [Phase 1] ctx.sessionProjections 投影定义（折叠 plugin:course/* 记录 -> CourseProjectionView）
│   ├── records.ts                   # [Phase 1] appendPluginRecord 封装与 pluginRecordOf + Zod 校验读取器
│   ├── tools.ts                     # [Phase 1] 5 个核心工具的 defineTool 注册与状态机守卫
│   ├── qa-fork.ts                   # [Phase 3] 举手答疑 Fork 编排（ReadonlySessionData.fork + ctx.agents.createFromData，清除继承 inbox 并注入锚点上下文）
│   ├── sim-protocol.ts              # [Phase 2] 共享纯协议常量、消息类型与 Zod 校验器（Host/Client/iframe 共享）
│   ├── css-modules.d.ts             # [Phase 2] CSS Modules 类型声明
│   └── client/
│       ├── index.ts                 # [Phase 2] Client 入口：挂载 Typert Remote、注册 locale/sidebarRightTabs/slots
│       ├── locales.ts               # [Phase 2] Client UI 多语字典（符合 verify-client-ui-i18n）
│       ├── store.ts                 # [Phase 2] 舞台纯视图交互状态（选中 Tab、高亮步骤/行、缩放、播放速率；不含业务真相）
│       ├── stage/
│       │   ├── CourseStage.tsx      # [Phase 2] 三合一黑板舞台壳层（Math / Code / Sim 切换或分栏 + 举手按钮）
│       │   ├── MathBoard.tsx        # [Phase 2] 基于 ui-primitives FenceMathBlock 的分步 KaTeX 公式推导、步骤高亮、点击步骤举手
│       │   ├── CodeStage.tsx        # [Phase 2] 基于 CodeMirror 6 的增量 Patch 代码演练场、行高亮与运行输出回显
│       │   └── SimStage.tsx         # [Phase 2] 沙盒 iframe 容器 + dsh-course-sim/v1 postMessage 握手与双向参数滑块
│       ├── controls/
│       │   ├── BeatDock.tsx         # [Phase 2/3] conversation.input.dock 节拍控制条（播放/暂停、预取状态、举手、打开舞台）
│       │   ├── CheckpointCard.tsx   # [Phase 2] CHECKPOINT 随堂小测交互卡（挂载于舞台或 conversation.composer chain）
│       │   └── CourseToolCard.tsx   # [Phase 2] tool.call.toolview 5 个课程工具的紧凑回放卡片
│       └── audio/
│           ├── beat-queue.ts        # [Phase 3] N+1 拍音频预取队列（纯状态与调度，单测可独立验证）
│           └── tts-adapter.ts       # [Phase 3] 对接仓库 ctx.textToSpeech（Edge-TTS 作为 SynthesisProvider 后端接入）
└── tests/
    ├── state-machine.spec.ts        # [Phase 1] 状态机合法/非法转移与边界测试（无 API Key）
    ├── tools.spec.ts                # [Phase 1] 5 个工具 Schema 校验、状态守卫、projection 折叠与 HMR 卸载测试
    ├── sim-protocol.client.spec.ts  # [Phase 2] postMessage 握手、origin/nonce 校验与恶意消息拒绝测试（jsdom）
    ├── stage.client.spec.tsx        # [Phase 2] Mock 课程脚本驱动的三合一舞台渲染与交互测试（jsdom）
    └── beat-queue.client.spec.ts    # [Phase 3] N+1 预取队列、暂停打断与 QA Fork 回归主课闭环测试
```

**仓库级配置接入点（Phase 1 落地代码时同步修改）**：
1. `scripts/experimental-package-policy.ts`：在 `EXPERIMENTAL_PACKAGE_NAME_EXCEPTIONS` 增加 `'packages/experimental/course': '@deepseek-ai/dsh-course'`。
2. `tsconfig.base.json`：添加 `@deepseek-ai/dsh-course`、`@deepseek-ai/dsh-course/client`、`@deepseek-ai/dsh-course/types` 等 `paths` 映射（参照 `packages/experimental/timeline` 与 `client-ui-sidechat`）。
3. `tsconfig.host.json`：添加 `{ "path": "./packages/experimental/course/tsconfig.host.json" }`；`tsconfig.client.json`（Phase 2）：添加 `{ "path": "./packages/experimental/course/tsconfig.client.json" }`。
4. `pnpm-workspace.yaml` 已包含 `packages/*/*`（`pnpm-workspace.yaml:4`），无需修改。

---

## 3. `CourseService` 显式状态机设计

### 3.1 服务定位与所有权边界

- **服务名**：`ctx.course`（`export default class CourseService extends TypertRemoteService`，`super(ctx, 'course')`），按 `SessionId` 隔离管理每节课程的状态机实例，**严禁**模块级全局单例（`packages/AGENTS.md:13`）。
- **单一数据源（Event-Sourced）**：状态机每次合法转移后，通过 `appendPluginRecord(session, 'plugin:course/event', record)` 写入完整快照或幂等增量记录，由 `ctx.sessionProjections` 中的 `course` 投影 unit 同步折叠出 `CourseProjectionView` 推送至前端 `useProjection('course')`；重启或恢复 Session 时直接从日志重放还原状态，保证 Host 与 Client 严格一致。
- **双轨分离不变量**：视觉轨（`math_append_step` / `code_apply_patch` / `stage_mount_sim`）与语音轨（`speak_beat`）通过 `beat_id` 关联但内容严格隔离——视觉轨只含严谨 LaTeX/代码/仿真配置，语音轨 `spoken_script` 只含纯口语自然语言，不含 LaTeX 反斜杠/代码块语法。

### 3.2 状态定义（5 个显式状态）

| 状态 | 含义 | 允许的课程工具 | 播放与 Agent 行为不变量 |
|---|---|---|---|
| `IDLE` | 尚未开始课程或课程已结束/重置 | 无（仅允许触发开课/备课指令，调用授课工具一律拒绝） | 舞台空闲；不拦截普通对话 |
| `PLANNING` | **备课期**：Agent 利用沙盒（`ctx.shell` / 既有读写工具）验算公式、运行示例代码、调试仿真逻辑并产出分镜大纲 | 禁止直接推流授课工具（`speak_beat`、`checkpoint_prompt` 拒绝）；允许先准备验证并提交课程大纲后进入 `TEACHING` | 舞台显示「备课验算中」与分镜进度；不启动语音队列 |
| `TEACHING` | **授课期**：按节拍（Beat）推进，边写板书/代码/仿真边输出 `spoken_script` | 允许全部 5 个课程工具：`math_append_step`、`code_apply_patch`、`stage_mount_sim`、`speak_beat`、`checkpoint_prompt` | 前端维护 `N+1` 拍预取队列；若某拍包含检查点则转入 `CHECKPOINT` |
| `PAUSED_QA` | **举手答疑态**：学生圈选公式步骤、代码行或仿真状态发起提问 | 主课 Agent 冻结（`agent.cancel({ kind: 'hook', reason: 'course-paused-qa' }, { keepInbox: true })`）；主课 Session 拒绝所有 5 个课程工具；答疑仅在 Fork 出的 `qaSessionId` 子会话中进行 | 保存不可变 `resumeCursor`（`beatId`、`activePane`、`mathStepId`、`codeRevision`、`simParams`、`audioOffsetMs`、`qaSessionId`）；答疑关闭后无缝回退至原状态 |
| `CHECKPOINT` | **随堂检查点态**：等待学生对 `checkpoint_prompt` 作答或主动跳过 | 拒绝所有 5 个课程工具，防止模型在学生作答前抢跑下一节拍 | 触发 `checkpoint_prompt` 时调用 `exec.concludeTurn()` 结束当前 Turn；学生提交作答后由 `CourseService` 记录作答、切回 `TEACHING` 并通过 `agent.followup(...)` 唤醒下一轮反馈与授课 |

### 3.3 状态图（Mermaid `stateDiagram-v2`）

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> PLANNING : START_PLANNING
    PLANNING --> TEACHING : COMMIT_OUTLINE
    PLANNING --> IDLE : ABORT_COURSE
    TEACHING --> TEACHING : STAGE_MUTATION / SPEAK_BEAT
    TEACHING --> PAUSED_QA : RAISE_HAND
    TEACHING --> CHECKPOINT : ENTER_CHECKPOINT
    TEACHING --> IDLE : COMPLETE_COURSE / ABORT_COURSE
    PAUSED_QA --> TEACHING : RESUME_FROM_QA [returnState == TEACHING]
    PAUSED_QA --> CHECKPOINT : RESUME_FROM_QA [returnState == CHECKPOINT]
    PAUSED_QA --> IDLE : ABORT_COURSE
    CHECKPOINT --> PAUSED_QA : RAISE_HAND
    CHECKPOINT --> TEACHING : SUBMIT_CHECKPOINT / SKIP_CHECKPOINT
    CHECKPOINT --> IDLE : ABORT_COURSE
```

### 3.4 显式事件集合与状态转移表

**事件集合（`CourseEvent` 判别联合）**：
- `START_PLANNING`：`{ topic, outlineGoal?, targetLevel? }`（来源：用户 `/course` 命令或 Remote RPC `course.start`）
- `COMMIT_OUTLINE`：`{ courseId, title, beatsCount, verifiedArtifacts[] }`（来源：备课完成确认 Remote RPC 或备课完成事件）
- `STAGE_MUTATION`：`{ tool: 'math_append_step' | 'code_apply_patch' | 'stage_mount_sim', beatId, payload }`（来源：授课期视觉工具执行）
- `SPEAK_BEAT`：`{ beatId, spokenScript, syncTarget?, prefetchHint? }`（来源：`speak_beat` 工具执行）
- `ENTER_CHECKPOINT`：`{ checkpointId, beatId, kind, prompt, options?, expectedHint? }`（来源：`checkpoint_prompt` 工具执行）
- `SUBMIT_CHECKPOINT`：`{ checkpointId, answer, elapsedMs }`（来源：前端 Remote RPC `course.submitCheckpoint`）
- `SKIP_CHECKPOINT`：`{ checkpointId, reason? }`（来源：前端 Remote RPC `course.skipCheckpoint`）
- `RAISE_HAND`：`{ anchor: QaAnchor, question?: string, audioOffsetMs: number }`（来源：前端点击公式步骤/代码行/仿真举手，经 Remote RPC `course.raiseHand`）
- `RESUME_FROM_QA`：`{ qaSessionId, summaryNote? }`（来源：前端点击「回到主课」，经 Remote RPC `course.resumeFromQa`）
- `COMPLETE_COURSE`：`{ summary? }`（来源：主课完成或全部 Beat 播放完毕）
- `ABORT_COURSE`：`{ reason }`（来源：用户主动终止或 Session 清理）

**完整转移表（未列入单元格均属非法转移，强制 fail-loud 抛出 `CourseError` `code: 'COURSE_INVALID_TRANSITION'`）**：

| 当前状态 | 触发事件 | 守卫条件（Guard） | 目标状态 | 副作用与持久化动作 |
|---|---|---|---|---|
| `IDLE` | `START_PLANNING` | `topic.trim().length > 0` | `PLANNING` | 生成 `courseId`，写入 `plugin:course/state`（`phase: 'PLANNING'`） |
| `PLANNING` | `COMMIT_OUTLINE` | `beatsCount >= 1` | `TEACHING` | 冻结课程大纲、初始化空三合一舞台与 `beatIndex = 0`，写入 `plugin:course/state` |
| `PLANNING` | `ABORT_COURSE` | 无 | `IDLE` | 清空备课上下文并写入 `plugin:course/state`（`phase: 'IDLE'`） |
| `TEACHING` | `STAGE_MUTATION` | `beatId` 非空且工具参数通过校验 | `TEACHING` | 原子更新 Math/Code/Sim 投影状态并写入 `plugin:course/stage` |
| `TEACHING` | `SPEAK_BEAT` | `spokenScript` 满足纯口语校验 | `TEACHING` | 将该 Beat 追加至播放队列（单调递增 `beatSeq`），写入 `plugin:course/beat` |
| `TEACHING` | `ENTER_CHECKPOINT` | 当前无未结算的 `activeCheckpoint` | `CHECKPOINT` | 记录 `activeCheckpoint`，写入 `plugin:course/checkpoint`，并在工具 `execute()` 内调用 `exec.concludeTurn()` |
| `TEACHING` | `RAISE_HAND` | 当前无进行中的 Fork 事务 | `PAUSED_QA` | 1. 暂停主课播放；2. 若主课 Agent 处于 `running`，调用 `agent.cancel({ kind: 'hook', reason: 'course-paused-qa' }, { keepInbox: true })`；3. 固化 `resumeCursor`（`returnState: 'TEACHING'`）；4. 通过 `session.readonlyView().fork(...)` + `ctx.agents.createFromData(...)` 创建 `origin: 'side'`、`parentSession: mainSessionId` 的答疑子会话，在 `setup` 中 `agent.inbox.clear()` 并注入锚点上下文；5. 写入 `plugin:course/qa` |
| `TEACHING` | `COMPLETE_COURSE` | 无未结算检查点 | `IDLE` | 记录完课摘要并写入 `plugin:course/state`（`phase: 'IDLE'`） |
| `TEACHING` | `ABORT_COURSE` | 无 | `IDLE` | 取消主课在途任务，重置舞台运行态并落盘 |
| `CHECKPOINT` | `SUBMIT_CHECKPOINT` | `checkpointId === activeCheckpoint.id` | `TEACHING` | 结算检查点、清空 `activeCheckpoint`、写入 `plugin:course/checkpoint-answer`，再调用主课 `agent.followup(...)` 附带学生作答触发点评与下一拍 |
| `CHECKPOINT` | `SKIP_CHECKPOINT` | `checkpointId === activeCheckpoint.id` | `TEACHING` | 标记跳过、清空 `activeCheckpoint`，通过 `agent.followup(...)` 通知主课继续下一拍 |
| `CHECKPOINT` | `RAISE_HAND` | 当前无进行中的 Fork 事务 | `PAUSED_QA` | 保留 `activeCheckpoint`，固化 `resumeCursor`（`returnState: 'CHECKPOINT'`），Fork 出答疑子会话供学生就题目/推导先提问 |
| `CHECKPOINT` | `ABORT_COURSE` | 无 | `IDLE` | 丢弃未结算检查点并回到 `IDLE` |
| `PAUSED_QA` | `RESUME_FROM_QA` | `qaSessionId === activeQa.qaSessionId` | `resumeCursor.returnState`（`TEACHING` 或 `CHECKPOINT`） | 关闭当前答疑关联标记、恢复前端游标与语音播放点；若带 `summaryNote` 则通过 `agent.inject(...)` 注入主课下一拍上下文（不立即打断当前节奏）；写入 `plugin:course/qa-resumed` |
| `PAUSED_QA` | `ABORT_COURSE` | 无 | `IDLE` | 退出课程，保留已落盘的子会话历史不被破坏 |

**并发与错误码约定**：
- 每个 `SessionId` 的 `RAISE_HAND` / `COMMIT_OUTLINE` / `SUBMIT_CHECKPOINT` 经单飞状态锁序列化，避免双击举手产生重复 Fork。
- 所有状态机拒绝均抛出 `CourseError extends HarnessError`，稳定错误码：`COURSE_INVALID_TRANSITION`、`COURSE_TOOL_FORBIDDEN_IN_STATE`、`COURSE_FORK_FAILED`、`COURSE_INVALID_SPOKEN_SCRIPT`、`COURSE_PATCH_CONFLICT`、`COURSE_SIM_LIMIT_EXCEEDED`。

---

## 4. 核心工具 JSON Schema 定义

> **合规说明**：以下全部 5 个工具的输入参数 `parameters` 与输出 `output.schema` 均严格遵守已核实的 `packages/core/tools/src/json-schema.ts:76-87` 与 `packages/core/tools/src/schema.ts:69-73` 强制子集（**仅使用** `type`、`oneOf`、`properties`、`required`、`additionalProperties`、`items`、`enum`、`const`、`description`、`title`、`default`、`examples`；所有嵌套/输出 `object` 均显式写明 `additionalProperties`）。数值范围、字符串长度、数组非空等细粒度约束在 `execute()` 中做运行时校验并抛出 `ToolArgsError`。
> 全部 5 个工具均设置 `environment: 'independent'`（不绑定宿主机本地文件系统/环境目标，参见 `packages/core/tools/src/contracts.ts:114-119`），且 `isConcurrencySafe: () => false`（涉及同一 Session 舞台/状态机有序变更，强制串行执行）。

### 4.1 `math_append_step`

- **用途**：向 `Math Board` 追加一条 KaTeX 推导步骤，并可高亮关键子表达式或引用前置步骤。
- **允许状态**：仅 `TEACHING`。

**输入 JSON Schema（编译自 `defineTool.parameters`）**：
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["beat_id", "step_id", "latex"],
  "properties": {
    "beat_id": {
      "type": "string",
      "description": "所属教学节拍 ID，用于与语音轨 speak_beat 精确对齐（非空字符串）。"
    },
    "step_id": {
      "type": "string",
      "description": "本条公式步骤在当前黑板中的唯一标识（如 'step-1'），供学生点击提问与后续高亮引用。"
    },
    "latex": {
      "type": "string",
      "description": "严谨的 LaTeX 数学表达式（不含外层 $$ 或 $ 分隔符），由前端 KaTeX 渲染。"
    },
    "label": {
      "type": "string",
      "description": "简短步骤标题或依据说明（如 '两边求导'、'代入初始条件'）。"
    },
    "display_mode": {
      "type": "boolean",
      "default": true,
      "description": "true 为独立居中公式块（displayMode），false 为行内公式。"
    },
    "highlight": {
      "type": "boolean",
      "default": true,
      "description": "追加后是否立即将此步骤设为当前聚焦高亮步骤。"
    },
    "derived_from": {
      "type": "array",
      "items": { "type": "string" },
      "description": "引用的前置 step_id 列表，用于在黑板上绘制推导关联指示。"
    },
    "clear_board": {
      "type": "boolean",
      "default": false,
      "description": "是否在追加本步骤前清空当前 Math Board（开启新例题/新定理证明时置为 true）。"
    }
  }
}
```

**输出 `output.schema`**：
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["ok", "step_id", "step_index", "total_steps"],
  "properties": {
    "ok": { "type": "boolean" },
    "step_id": { "type": "string" },
    "step_index": { "type": "integer" },
    "total_steps": { "type": "integer" }
  }
}
```

**运行时校验**：`beat_id` / `step_id` / `latex` trim 后非空；同一黑板内未清空时 `step_id` 不重复；`derived_from` 若非空须指向已存在的 `step_id`；单条 `latex` 长度不超过配置上限（默认 8 KiB）。

---

### 4.2 `code_apply_patch`

- **用途**：对 `Code Stage` 执行全量初始化或基于行号区间的确定性增量 Patch，支持行高亮标注与（备课/沙盒验证后的）运行输出回显。
- **允许状态**：仅 `TEACHING`。

**输入 JSON Schema（编译自 `defineTool.parameters`）**：
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["beat_id", "file_path", "language", "mode"],
  "properties": {
    "beat_id": {
      "type": "string",
      "description": "所属教学节拍 ID。"
    },
    "file_path": {
      "type": "string",
      "description": "演练场逻辑文件名或相对路径（如 'main.py'、'src/sort.ts'），作为多文件标签标识。"
    },
    "language": {
      "type": "string",
      "description": "代码语法高亮语言标识（如 'python'、'typescript'、'cpp'、'javascript'，供 Phase 2 CodeMirror 6 选用对应语言包）。"
    },
    "mode": {
      "type": "string",
      "enum": ["replace", "hunks"],
      "description": "'replace' 用 full_content 写入整份代码；'hunks' 基于行号区间应用增量修改。"
    },
    "base_revision": {
      "type": "integer",
      "description": "可选乐观并发版本号；mode='hunks' 时若提供且与当前 revision 不一致则返回 COURSE_PATCH_CONFLICT。"
    },
    "full_content": {
      "type": "string",
      "description": "当 mode='replace' 时必填的完整代码文本。"
    },
    "hunks": {
      "type": "array",
      "description": "当 mode='hunks' 时必填的有序行级替换块列表（1-based 闭区间，按行号从上到下互不重叠）。",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["start_line", "delete_count", "insert_lines"],
        "properties": {
          "start_line": {
            "type": "integer",
            "description": "1-based 起始行号；允许等于当前总行数 + 1 表示尾部追加。"
          },
          "delete_count": {
            "type": "integer",
            "description": "从 start_line 起删除的旧行数（>= 0；0 表示纯插入）。"
          },
          "insert_lines": {
            "type": "array",
            "items": { "type": "string" },
            "description": "在该位置插入的新代码行数组。"
          },
          "annotation": {
            "type": "string",
            "description": "附着在本次变更旁边的简短教学批注。"
          }
        }
      }
    },
    "highlight_lines": {
      "type": "array",
      "items": { "type": "integer" },
      "description": "本次讲解需要聚焦高亮的 1-based 行号列表。"
    },
    "run_output": {
      "type": "object",
      "additionalProperties": false,
      "required": ["stdout", "stderr", "exit_code"],
      "description": "可选：在沙盒验算后附带展示的终端运行结果回显。",
      "properties": {
        "command": { "type": "string", "description": "执行的命令文本（展示用）。" },
        "stdout": { "type": "string", "description": "标准输出回显。" },
        "stderr": { "type": "string", "description": "标准错误回显。" },
        "exit_code": { "type": "integer", "description": "进程退出码（0 表示成功）。" }
      }
    }
  }
}
```

**输出 `output.schema`**：
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["ok", "file_path", "revision", "line_count", "changed_lines"],
  "properties": {
    "ok": { "type": "boolean" },
    "file_path": { "type": "string" },
    "revision": { "type": "integer" },
    "line_count": { "type": "integer" },
    "changed_lines": {
      "type": "array",
      "items": { "type": "integer" }
    }
  }
}
```

**运行时校验**：`mode === 'replace'` 时 `full_content` 必存在；`mode === 'hunks'` 时 `hunks` 非空、各 hunk `start_line >= 1`、`delete_count >= 0`、区间不越界且互不重叠；单文件总大小上限（默认 256 KiB）；`highlight_lines` 均为 `>= 1` 正整数。

---

### 4.3 `stage_mount_sim`

- **用途**：在 `Interactive Sim` 面板挂载自包含的 Canvas/SVG 物理或数学动态仿真，并声明双向同步的参数滑块/开关控件。
- **允许状态**：仅 `TEACHING`。

**输入 JSON Schema（编译自 `defineTool.parameters`）**：
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["beat_id", "sim_id", "title", "renderer", "html_bundle", "controls"],
  "properties": {
    "beat_id": {
      "type": "string",
      "description": "所属教学节拍 ID。"
    },
    "sim_id": {
      "type": "string",
      "description": "仿真实例标识（同一 sim_id 重挂载会触发旧 iframe 销毁与新 nonce 握手）。"
    },
    "title": {
      "type": "string",
      "description": "仿真面板标题（如 '简谐振动相位演示'、'梯度下降等高线'）。"
    },
    "renderer": {
      "type": "string",
      "enum": ["canvas", "svg"],
      "description": "仿真主绘制表面类型。"
    },
    "html_bundle": {
      "type": "string",
      "description": "自包含的仿真 HTML 片段或完整文档（仅允许内联 JS/CSS 与 Canvas/SVG，禁止外链脚本与网络请求；由宿主注入安全 CSP 与 dsh-course-sim/v1 桥接脚本）。"
    },
    "controls": {
      "type": "array",
      "description": "宿主外置参数控件清单，支持滑块、开关与下拉选项，与 iframe 双向同步。",
      "items": {
        "oneOf": [
          {
            "type": "object",
            "additionalProperties": false,
            "required": ["kind", "name", "label", "min", "max", "step", "default_value"],
            "properties": {
              "kind": { "type": "string", "const": "slider" },
              "name": { "type": "string", "description": "参数键名（与 iframe 通信键一致）。" },
              "label": { "type": "string", "description": "界面展示名称。" },
              "unit": { "type": "string", "description": "可选物理单位（如 'm/s'、'rad'）。" },
              "min": { "type": "number" },
              "max": { "type": "number" },
              "step": { "type": "number" },
              "default_value": { "type": "number" }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": ["kind", "name", "label", "default_value"],
            "properties": {
              "kind": { "type": "string", "const": "toggle" },
              "name": { "type": "string" },
              "label": { "type": "string" },
              "default_value": { "type": "boolean" }
            }
          },
          {
            "type": "object",
            "additionalProperties": false,
            "required": ["kind", "name", "label", "options", "default_value"],
            "properties": {
              "kind": { "type": "string", "const": "select" },
              "name": { "type": "string" },
              "label": { "type": "string" },
              "options": {
                "type": "array",
                "items": { "type": "string" }
              },
              "default_value": { "type": "string" }
            }
          }
        ]
      }
    },
    "auto_play": {
      "type": "boolean",
      "default": true,
      "description": "握手完成后是否立即开始仿真动画循环。"
    },
    "aspect_ratio": {
      "type": "string",
      "enum": ["16:9", "4:3", "1:1"],
      "default": "16:9",
      "description": "仿真画布建议宽高比。"
    }
  }
}
```

**输出 `output.schema`**：
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["ok", "sim_id", "control_names", "bundle_bytes"],
  "properties": {
    "ok": { "type": "boolean" },
    "sim_id": { "type": "string" },
    "control_names": {
      "type": "array",
      "items": { "type": "string" }
    },
    "bundle_bytes": { "type": "integer" }
  }
}
```

**运行时校验**：`html_bundle` UTF-8 字节数不超过配置上限（默认 256 KiB，超限抛 `COURSE_SIM_LIMIT_EXCEEDED`）；`controls[].name` 不可重复；slider 满足 `min < max`、`step > 0`、`min <= default_value <= max`；select 的 `default_value` 必须在 `options` 内。

---

### 4.4 `speak_beat`

- **用途**：发射当前教学节拍的**纯口语中文语音轨**（与视觉轨严格分离），携带视觉聚焦同步指针与下一拍预取提示，驱动前端 `N+1` 拍 TTS 预取队列。
- **允许状态**：仅 `TEACHING`。

**输入 JSON Schema（编译自 `defineTool.parameters`）**：
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["beat_id", "spoken_script"],
  "properties": {
    "beat_id": {
      "type": "string",
      "description": "教学节拍唯一标识，须与同拍视觉工具调用的 beat_id 一致。"
    },
    "spoken_script": {
      "type": "string",
      "description": "纯口语中文讲稿：严禁包含 LaTeX 命令（如 \\frac、$）、Markdown 语法符号（如 ```、**）或原始代码符号；数学量须转写为自然中文读法（如 'x 的平方加一'）。"
    },
    "sync_target": {
      "type": "object",
      "additionalProperties": false,
      "required": ["pane"],
      "description": "可选：朗读本拍时前端舞台自动切换并高亮的视觉焦点。",
      "properties": {
        "pane": {
          "type": "string",
          "enum": ["math", "code", "sim"],
          "description": "聚焦的舞台子面板。"
        },
        "math_step_id": {
          "type": "string",
          "description": "pane='math' 时聚焦高亮的公式 step_id。"
        },
        "code_lines": {
          "type": "array",
          "items": { "type": "integer" },
          "description": "pane='code' 时聚焦高亮的 1-based 行号。"
        },
        "sim_id": {
          "type": "string",
          "description": "pane='sim' 时聚焦的仿真 sim_id。"
        }
      }
    },
    "speech_rate": {
      "type": "number",
      "default": 1,
      "description": "建议相对语速倍率（运行时校验范围 [0.7, 1.5]）。"
    },
    "pause_after_ms": {
      "type": "integer",
      "default": 300,
      "description": "本拍朗读结束后的停顿毫秒数，给学生消化板书（运行时校验范围 [0, 3000]）。"
    },
    "prefetch_hint": {
      "type": "string",
      "description": "可选：下一拍预期主题提示，供前端进度条与预取调度展示。"
    }
  }
}
```

**输出 `output.schema`**：
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["ok", "beat_id", "beat_seq", "char_count"],
  "properties": {
    "ok": { "type": "boolean" },
    "beat_id": { "type": "string" },
    "beat_seq": { "type": "integer" },
    "char_count": { "type": "integer" }
  }
}
```

**运行时校验**：`spoken_script` 经纯口语守卫检查（拒绝含 `$`、`\\frac` / `\\sum` / `\\int` 等 LaTeX 转义序列、反引号代码块 `` ``` ``、HTML 标签），违规时抛 `CourseError`（`COURSE_INVALID_SPOKEN_SCRIPT`）促使模型自我改写为纯口语讲稿；单拍字符数上限（默认 600 字，保障 TTS 低首字延迟与可打断粒度）。

---

### 4.5 `checkpoint_prompt`

- **用途**：在关键概念处设置随堂小测/思考检查点，驱动状态机由 `TEACHING` 切换至 `CHECKPOINT` 并通过 `exec.concludeTurn()` 结束当前 Turn，等待学生作答后再继续授课。
- **允许状态**：仅 `TEACHING`。

**输入 JSON Schema（编译自 `defineTool.parameters`）**：
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["beat_id", "checkpoint_id", "kind", "question"],
  "properties": {
    "beat_id": {
      "type": "string",
      "description": "触发此检查点的教学节拍 ID。"
    },
    "checkpoint_id": {
      "type": "string",
      "description": "本检查点唯一标识（如 'cp-1'），用于匹配学生提交结果。"
    },
    "kind": {
      "type": "string",
      "enum": ["single_choice", "short_answer", "predict_sim"],
      "description": "'single_choice' 单选题；'short_answer' 简答/推导填空；'predict_sim' 预测仿真参数变化结果。"
    },
    "question": {
      "type": "string",
      "description": "展示给学生的题干（支持 Markdown 与 LaTeX）。"
    },
    "spoken_prompt": {
      "type": "string",
      "description": "可选：配套纯口语中文提问语音稿（同 speak_beat 口语规范）。"
    },
    "options": {
      "type": "array",
      "description": "当 kind='single_choice' 时必填的选项列表（运行时校验 >= 2 项）。",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "label"],
        "properties": {
          "id": { "type": "string", "description": "选项标识（如 'A'、'B'、'C'）。" },
          "label": { "type": "string", "description": "选项展示内容。" }
        }
      }
    },
    "anchor": {
      "type": "object",
      "additionalProperties": false,
      "required": ["pane"],
      "description": "可选：本题关联的舞台锚点（公式步骤/代码行/仿真）。",
      "properties": {
        "pane": { "type": "string", "enum": ["math", "code", "sim"] },
        "ref_id": { "type": "string", "description": "对应的 step_id、file_path 或 sim_id。" }
      }
    },
    "allow_skip": {
      "type": "boolean",
      "default": true,
      "description": "是否允许学生跳过检查点直接继续听课。"
    }
  }
}
```

**输出 `output.schema`**：
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["ok", "checkpoint_id", "state"],
  "properties": {
    "ok": { "type": "boolean" },
    "checkpoint_id": { "type": "string" },
    "state": { "type": "string", "const": "CHECKPOINT" }
  }
}
```

**运行时校验与 Turn 交互**：`kind === 'single_choice'` 时 `options` 至少 2 项且 `id` 唯一；若提供 `spoken_prompt` 则复用纯口语校验；状态成功落盘为 `CHECKPOINT` 后，工具体调用 `exec.concludeTurn()`（`packages/core/tools/src/contracts.ts:366`），保证当前 Agent Turn 干净收尾而不触发 Tool 超时。

---

## 5. iframe 仿真 `postMessage` 通信协议（`dsh-course-sim/v1`）

### 5.1 沙盒安全隔离与 CSP 模型

借鉴仓库内已有沙盒 HTML 预览先例（`packages/client/ui-sidebar-documentpreview/src/client/html/HtmlBody.tsx:68`），但进一步补足双向消息安全边界：

1. **`sandbox` 属性严格白名单**：
   ```html
   <iframe sandbox="allow-scripts" srcDoc={wrappedHtml} title={title} />
   ```
   - **严禁**添加 `allow-same-origin`（否则 iframe 可直接访问宿主 `window.parent` / DOM / Cookie / `localStorage` 并绕过 sandbox）。
   - **严禁**添加 `allow-top-navigation`、`allow-popups`、`allow-forms`、`allow-modals`、`allow-downloads`。
   - 每次切换 `simId` 或重挂载时以新 `key` 卸载旧 `<iframe>` 并创建新浏览上下文，彻底终结残留动画定时器。
2. **文档内强制 CSP（宿主包装器自动注入 `<head>` 首位）**：
   ```html
   <meta http-equiv="Content-Security-Policy"
         content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';">
   ```
   - 彻底阻断仿真代码发起 `fetch` / `XMLHttpRequest` / `WebSocket` / 外链脚本加载与数据外泄。
   - 宿主包装器同时在用户仿真代码执行前注入轻量桥接库 `window.DshSim`（封装握手、参数读写、`emitParamChange`、`reportTelemetry` 与全局 `error`/`unhandledrejection` 捕获）。

### 5.2 Origin 校验与通道防伪机制

因为未授予 `allow-same-origin`，浏览器赋予该 `iframe` **opaque origin**，在 `MessageEvent` 中表现为字符串 `'null'`：

1. **宿主页接收 iframe 消息（四重强制校验，任一失败静默丢弃并计告警）**：
   - **校验 1（精确窗口源）**：`event.source === iframeRef.current?.contentWindow`（防止页面上其他 iframe、扩展或弹窗伪造消息）。
   - **校验 2（Origin 约束）**：`event.origin === 'null'`（强制确认来源处于无 `allow-same-origin` 的 opaque sandbox；禁止接受非 `'null'` 的常规源消息）。
   - **校验 3（协议与单次挂载 Nonce）**：`msg.protocol === 'dsh-course-sim/v1'`、`msg.simId === activeSimId`、`msg.nonce === mountNonce`（`mountNonce` 为宿主页每次挂载通过 `crypto.getRandomValues` 生成的 128-bit 十六进制串，经注入的桥接脚本带入 iframe；防止旧 iframe 实例或重放消息干扰当前状态）。
   - **校验 4（结构与值域校验）**：通过共享 Zod schema（`src/sim-protocol.ts`）验证消息类型、参数键名在 `controls` 白名单内、数值有限（拒绝 `NaN`/`Infinity`/`-0`）、单条消息序列化长度 `<= 64 KiB`。
2. **宿主页向 iframe 发送消息**：
   - 仅向 `const win = iframeRef.current?.contentWindow` 发送，**绝不**广播到其他窗口；
   - 因目标为 opaque origin，首轮握手使用 `win.postMessage(initMsg, '*', [port2])`（带 `MessageChannel` 独占端口移交）；
   - **握手成功后切换为独占 `MessagePort`**：宿主持有 `port1`，iframe 桥接层持有 `port2`。独占端口不再暴露于全局 `window` message 事件，避免第三方脚本窥听与源碰撞；同时保留纯 `window.postMessage` 降级模式供 jsdom 单元测试复用同一份协议编解码器。
3. **iframe 内侧校验**：
   - `window.addEventListener('message', ...)` 仅接受 `event.source === window.parent` 且 `msg.protocol === 'dsh-course-sim/v1'` 且 `msg.nonce === BOOT_NONCE` 的握手消息；若未指定明确宿主 origin 则在 `HOST_INIT` 移交 `port2` 后立即解绑 `window` 级监听，仅监听 `port2.onmessage`。

### 5.3 握手时序与生命周期

```mermaid
sequenceDiagram
    participant Host as SimStage (宿主页)
    participant Frame as Sandboxed iframe (opaque origin)
    Note over Host: 生成 mountNonce，创建 MessageChannel(port1, port2)<br/>渲染 <iframe sandbox="allow-scripts" srcDoc=... /><br/>启动 3000ms 握手超时计时器
    Frame->>Host: postMessage({ protocol, simId, nonce, type: 'SIM_READY', capabilities })
    Note over Host: 四重校验(source / origin==='null' / simId / nonce)
    Host->>Frame: postMessage({ protocol, simId, nonce, type: 'HOST_INIT', initialParams, theme, locale, autoPlay }, '*', [port2])
    Frame->>Host: port2.postMessage({ protocol, simId, nonce, type: 'SIM_INIT_ACK', appliedParams })
    Note over Host,Frame: 进入 RUNNING 态，双向同步通过 port1 <-> port2 进行
    Host->>Frame: PARAM_SET { seq, params } (宿主滑块或工具调参)
    Frame->>Host: PARAM_CHANGE { seq, params, source: 'canvas-drag' } (画布直接拖拽回传)
    Frame->>Host: TELEMETRY_SNAPSHOT { timestamp, metrics, params } (供举手提问附带当前仿真快照)
    Note over Host: 卸载或切换 simId：port1.close() + 卸载 iframe + 清除定时器
```

- **超时与错误恢复**：`SIM_READY` 或 `SIM_INIT_ACK` 超过 **3000 ms** 未收到即判定握手失败，界面展示可控错误提示与「重新加载仿真」按钮；iframe 内运行期未捕获异常通过 `SIM_ERROR` 回传宿主，宿主熔断连续错误（如 1 秒内超过 10 次）并自动暂停动画。
- **高频节流**：`PARAM_CHANGE`（画布拖拽）与 `PARAM_SET`（宿主滑块拖动）按 `requestAnimationFrame` / 最多 **20 Hz（50 ms）** 合并发送，仅传最新参数表并附带单调递增 `seq`，避免丢帧或主线程拥塞。

### 5.4 消息信封与全部消息类型表

**公共信封字段（所有消息必含）**：
```ts
interface SimMessageEnvelope {
  readonly protocol: 'dsh-course-sim/v1'
  readonly simId: string
  readonly nonce: string
  readonly seq: number // 发送端单调递增非负整数，用于乱序丢弃
  readonly type: SimMessageType
}
```

| 方向 | `type` | 载荷字段（除公共信封外） | 语义与处理规则 |
|---|---|---|---|
| `iframe -> Host` | `SIM_READY` | `capabilities: { renderer: 'canvas' \| 'svg'; supportsStep: boolean }` | iframe 桥接脚本就绪，请求 `HOST_INIT` |
| `Host -> iframe` | `HOST_INIT` | `initialParams: Record<string, number \| boolean \| string>`; `theme: { mode: 'light' \| 'dark'; tokens: Record<string, string> }`; `locale: string`; `autoPlay: boolean`（`transfer: [port2]`） | 下发初始参数、宿主 `--dsw-*` 主题变量快照与独占 `MessagePort` |
| `iframe -> Host` | `SIM_INIT_ACK` | `appliedParams: Record<string, number \| boolean \| string>` | 确认初始化与首帧绘制完成，宿主清除超时计时器并进入 `RUNNING` |
| `Host -> iframe` | `PARAM_SET` | `params: Record<string, number \| boolean \| string>`; `source: 'user-slider' \| 'agent-tool' \| 'reset'` | 宿主滑块、重置或 AI 工具下发参数更新；iframe 更新仿真状态，**不得**就同一次更新回发 `PARAM_CHANGE`（防回声环路） |
| `iframe -> Host` | `PARAM_CHANGE` | `params: Record<string, number \| boolean \| string>`; `source: 'canvas-interaction'` | 学生直接在 Canvas/SVG 内拖拽质点/向量等触发参数变更，宿主校验值域并反向同步外置滑块 UI |
| `Host -> iframe` | `SIM_CONTROL` | `action: 'play' \| 'pause' \| 'reset' \| 'step'` | 控制仿真动画播放、暂停（如 `PAUSED_QA` 时自动暂停）、重置或单步推进 |
| `Host -> iframe` | `THEME_UPDATE` | `mode: 'light' \| 'dark'`; `tokens: Record<string, string>` | 宿主切换明暗主题时实时推送新 CSS 变量，避免仿真画布配色割裂 |
| `Host -> iframe` | `SNAPSHOT_REQUEST` | `requestId: string` | 学生点击举手提问时，宿主向仿真请求当前瞬时读数与参数快照（超时 500 ms 降级为宿主已知 `params`） |
| `iframe -> Host` | `TELEMETRY_SNAPSHOT` | `requestId?: string`; `params: Record<string, number \| boolean \| string>`; `readouts: Record<string, number \| string>` | 返回当前物理量读数（如速度、动能、梯度范数），附着于答疑子会话的锚点上下文中 |
| `iframe -> Host` | `SIM_ERROR` | `phase: 'boot' \| 'runtime'`; `message: string`; `fatal: boolean` | 报告仿真脚本异常；`fatal: true` 时宿主停止动画并展示重试按钮 |
| `Host -> iframe` / `iframe -> Host` | `PING` / `PONG` | `sentAt: number` | 可选存活探测，排查死循环或卡死脚本 |

---

## 6. Phase 1–3 执行计划（已确认）

1. **Phase 1（当前阶段）**：在 `packages/experimental/course/` 下实现 `@deepseek-ai/dsh-course` 后端包（`package.json`、`tsconfig.json`、`CourseService` 显式状态机、5 个核心工具与无 API Key 单元测试），不改动其他包、不涉及前端与 TTS。
2. **Phase 2（前端舞台）**：挂载右侧栏 `sidebar.right.pane.tab`（`keepMounted: true`）三合一舞台——`Math Board`（KaTeX `FenceMathBlock`）、`Code Stage`（**CodeMirror 6**）、`Interactive Sim`（`dsh-course-sim/v1` 沙盒 iframe）——以及 `conversation.input.dock`、`tool.call.toolview`。
3. **Phase 3（视听与举手答疑闭环）**：语音先通过仓库已有 `ctx.textToSpeech` 驱动 `N+1` 拍预取队列，并将 **Edge-TTS** 作为 `ctx.textToSpeech` 的 `SynthesisProvider` 后端实现；接通「圈选举手 → Session Fork → 回归主课」完整闭环。
