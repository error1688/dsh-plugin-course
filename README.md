# 互动课程插件 · dsh-plugin-course

中文 | [English](README.en.md)

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）加一位会上课的 AI 老师。

你说一句"给我讲讲简谐运动"，它会先备课，再一小段一小段地讲：一边在黑板上写公式，一边在代码区改代码，一边放一个能拖动参数的小动画，同时用语音讲解。哪一步没听懂，点一下就能单独提问，问完回到原来的地方接着讲。

适合数学、物理、编程这类需要"边推导、边动手、边看效果"的内容。

## 上课是什么样的

![上课界面：左边是对话，右边是黑板、代码区和可拖动的弹簧动画](docs/screenshot.png)

屏幕右侧会打开一个课程舞台，分三块：

- **黑板**：一步一步写出公式和推导。
- **代码区**：展示并逐步修改示例代码。
- **仿真区**：一个可交互的小实验，比如拖动"质量"滑块，看弹簧振动怎么变。

一节课的流程：

1. **备课**：老师先把公式算一遍、把代码跑一遍、把动画检查一遍，确认没错才开讲。
2. **讲课**：每次讲一到三小段，每段是"画面动一下 + 讲一两句话"，节奏不会一下子堆满屏幕。
3. **小测验**：讲到关键处会出一道选择题、简答题，或者让你猜猜动画接下来会怎样。可以答，也可以跳过。
4. **举手答疑**：点一下黑板上看不懂的那一步（代码和仿真也一样），讲解会暂停，旁边弹出一个单独的提问窗口，带着你点的那部分内容。问完点"回到课堂"接着讲。
5. **下课**：最后给一段小结。

每一段都可以点"重播本拍"再听一遍。

## 安装

需要 DSH `0.3.0-alpha.1` 或更新的 0.3 版本。在终端运行：

```sh
dsh plugin --profile web add "github:error1688/dsh-plugin-course#f3ee014184bf1878897e5949f4a46749c1cb2599&path:dist-standalone"
```

装好后插件会自动启用，不用另外配置。

还在用 DSH 0.2.x？把命令里的 commit 换成 `cc936e47061cc4da303eb6f5c6b29838159c6015`（插件 0.1.0）。

## 开始第一节课

1. 在 DSH 网页版的对话框里输入 `/course`，右侧会打开课程舞台。
2. 直接说想学什么，比如：
   - "用互动课程讲一下简谐运动"
   - "带我从零理解二分查找"
   - "讲讲泰勒展开，配一个能调阶数的图"

## 关于语音

- 已登录 DeepSeek 账号或配置了 DeepSeek API Key：用 DeepSeek 云端语音，按字数计费。
- 没有的话：自动改用浏览器自带的朗读。
- 浏览器也不支持：静音播放，字幕和画面照常走。

浏览器要求先点一下页面才能出声，所以第一次打开舞台时点一下就好。

## 卸载

```sh
dsh plugin --profile web remove @deepseek-ai/dsh-course
```

## 目前的限制

- 还在实验阶段，界面和行为之后可能会改。
- 网页端的自动化测试已经写好，但还没在真实浏览器里跑过；实际播放声音也还没在真机上验证。如果遇到问题，欢迎提 Issue。
- 讲解语音目前按中文调好，其他语言的讲课效果没专门优化（界面文字支持 8 种语言）。

## 给开发者

| 目录 | 内容 |
|---|---|
| `dist-standalone/` | 打包好的插件，上面的安装命令装的就是它 |
| `packages/experimental/course/` | 源码、测试、设计文档 `DESIGN.md` |
| `packages/experimental/course-bundle/` | 在 DSH 仓库内使用时的一键组合包 |
| `apps/web/tests/` | 网页端到端测试和回放数据 |
| `repo-patches/` | 放进 DSH 仓库源码时需要的少量改动 |

在 DSH 源码里开发：

```bash
git clone https://github.com/deepseek-ai/deepseek-harness
cd deepseek-harness && git checkout dsh-v0.3.0-alpha.1
cp -r <本仓库>/packages/experimental/course <本仓库>/packages/experimental/course-bundle packages/experimental/
git apply <本仓库>/repo-patches/deepseek-harness-dsh-v0.3.0-alpha.1.patch
pnpm install
```

改完后用 `packages/experimental/course/scripts/export-standalone.ts` 重新生成 `dist-standalone/`，并运行 `node scripts/verify-standalone.mjs` 校验独立包完整性。

## 更新日志与发布说明

- 更新日志：[CHANGELOG.md](CHANGELOG.md)
- 各版本 Release 说明：[docs/releases/](docs/releases/README.md)（最新版：[v0.3.1](docs/releases/v0.3.1.md)）

## 许可

[MIT](LICENSE)
