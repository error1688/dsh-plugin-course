你现在负责在当前 `deepseek-harness` 仓库中，从零开发一个面向**数理与编程教学**的网课插件 `dsh-plugin-course`。

### 核心产品形态
将 AI Agent 变成“可交互的网课老师”：
1. **双阶段教学**：备课期先用沙盒验算公式/代码再产出大纲分镜；授课期按“节拍（Beat）”推进，边写板书边讲课。
2. **三合一黑板舞台（挂载到 Web UI Slot）**：
   - `Math Board`：KaTeX 分步公式推导，支持步骤高亮与点击某步提问。
   - `Code Stage`：CodeMirror/Monaco 代码演练场，支持增量 Patch 写入、行高亮与运行输出回显。
   - `Interactive Sim`：沙盒 `iframe` 渲染 Canvas/SVG 物理/数学动态仿真，支持双向 `postMessage` 同步滑块参数。
3. **视听与打断机制**：
   - 视觉轨（严谨 LaTeX/代码）与语音轨（纯口语中文 `spoken_script`，无符号）严格分离；前端维护 N+1 拍预取队列消除停顿。
   - 学生圈选公式/代码举手提问时，暂停播放，利用 `ctx.sessions` Fork 出答疑子会话，答完无缝回到主课进度。

### 严格开发流程（禁止跳步）
**Phase 0（当前只做这一步）：源码侦察与设计确认**
1. 检索当前仓库中的 Cordis 服务注册方式、`ctx.tools`、`ctx.sessions`（尤其是 Fork/分支 API）、`dsh-client-ui-slots` 槽位定义以及现有示例插件的目录规范。
2. 在插件目录下产出 `DESIGN.md`，明确列出：
   - 你从源码中核实到的真实 import 路径、类型签名和可用 UI Slot ID（严禁猜测）。
   - 插件目录结构、`CourseService` 显式状态机（`IDLE | PLANNING | TEACHING | PAUSED_QA | CHECKPOINT`）定义。
   - 核心工具（`math_append_step`、`code_apply_patch`、`stage_mount_sim`、`speak_beat`、`checkpoint_prompt`）的 JSON Schema。
   - iframe 仿真的 `postMessage` 通信协议。
3. 写完 `DESIGN.md` 后**立刻停止并向我汇报**，等我确认后再进入 Phase 1。

### 后续阶段预告（确认后再依次执行）
- **Phase 1**：实现后端 `CourseService` 状态机与核心工具，编写无 API Key 可运行的单元测试并跑通 `tsc --noEmit` 与 Cordis 加载验证。
- **Phase 2**：实现前端三合一舞台组件，先用 Mock 课程脚本跑通分步动画、代码 Patch 和仿真滑块回传，再接通后端事件流。
- **Phase 3**：接入浏览器 TTS / Edge-TTS 预取队列与“圈选举手 → Session Fork → 回归主课”闭环。