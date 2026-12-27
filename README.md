# 互动课程插件 · dsh-plugin-course

中文 | [English](README.en.md)

给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）加一位什么都能教的 AI 老师。

你说一句"讲讲李白的《静夜思》"、"教我写 SQL 分组查询"、"陪我练法语点咖啡"，它会先备课，再一小段一小段地讲：边讲边在旁边的舞台上写板书、批注原文、改代码、放可以动手的小实验，同时用语音讲解。哪里没听懂就举手问，问完回到原处接着讲。下了课，重点会变成复习卡片，过几天提醒你复习。

![上课界面：左边是对话，右边是课程舞台](docs/screenshots/stage.png)

## 能教什么

不再只限于数学和编程。老师会按内容挑合适的"教具"：

| 想学的 | 舞台上会出现 |
|---|---|
| 数学、物理 | 一步步写出的公式推导、按方程和坐标精确画出的 TikZ 矢量图、能拖参数的小实验 |
| 编程、数据库 | 能直接改、直接运行的代码（Python、JavaScript、TypeScript、SQL 等） |
| 语文、外语、历史 | 带拼音和注释的原文、对照译文、时间线 |
| 读教材、读论文 | 把你拖进来的 PDF 或图片放在舞台上，边看边讲 |
| 绘画、设计 | 可以一起涂画的白板 |
| 口语、沟通 | 情景对话小剧场：你和角色轮流说，老师在旁边点评 |
| 复习、备考 | 练习卡片、思维导图、三级提示的小测验 |

<table>
<tr>
<td><img src="docs/screenshots/poem.png" alt="古诗精读：点任意字词看读音和注释"></td>
<td><img src="docs/screenshots/sql-lab.png" alt="SQL 实操：改完点运行，下方直接出结果"></td>
</tr>
<tr>
<td align="center">古诗精读：点字词看读音和注释</td>
<td align="center">SQL 实操：改完点运行，马上出结果</td>
</tr>
<tr>
<td><img src="docs/screenshots/roleplay.png" alt="法语点咖啡情景对话"></td>
<td><img src="docs/screenshots/studio.png" alt="可交互的 3D 演示"></td>
</tr>
<tr>
<td align="center">情景对话：在巴黎咖啡馆练点单</td>
<td align="center">互动演示：拖滑块，画面实时变化</td>
</tr>
</table>

## 一节课怎么上

1. **开课**：在对话框输入 `/course`，或者 `/course 想学的内容`，也可以带上文件。选中一段文字，也能直接"放到舞台上讲"。
2. **备课**：老师先列出要讲的几步，你能看到进度。
3. **讲课**：每次讲一小段，画面动一下、讲一两句话。可以暂停、倍速（0.75–1.75 倍）、回看字幕、重听某一段。
4. **随时调节**：播放栏下面有"慢一点"、"快一点"、"换个类比"、"让我动手试试"，点一下老师就会调整。
5. **举手**：点"举手"或点舞台上看不懂的地方，会弹出几个快捷问题（"通俗讲一遍"、"举个生活类比"、"给个反例"、"出一道练习题"），也可以直接打字或按住说话提问。问完点"回到课堂"接着讲。
6. **小测验**：关键处出题。答不上来可以要提示，提示分三级，从点方向到给半个答案。
7. **下课**：给你一份小结，还能换个方式回顾这节课。

## 课后：带走和复习

同一节课可以切换成几种样子看：

- **讲义**：整理好的图文笔记，可以导出成 Markdown、单个 HTML 文件（断网也能打开），或用 LuaLaTeX 排版的 `.tex` 源码和 PDF（中文用 ctex，数学用 txfonts Times 字体，图用 TikZ 矢量绘制）。
- **思维导图**：这节课的知识结构。
- **双人播客**：两个声音一问一答，把课讲一遍。
- **闪卡**：自动提炼的问答卡片，可以导出成 Anki 能导入的 CSV。

左侧栏会多一个 **学习中心**：

- **课程库**：上过的所有课，一键接着上。
- **今日复习**：按遗忘规律安排的复习卡片，侧栏上会显示今天要复习几张。可以设成每天固定时间提醒。
- **知识星图**：你学过的知识点和掌握程度，学科之间的联系一眼能看到。
- **我的画像**：告诉老师你的背景和喜欢的类比方式（比如"我是做前端的，喜欢用做饭打比方"），以后每节课都会照着来，不用每次重新介绍自己。

<table>
<tr>
<td><img src="docs/screenshots/notes.png" alt="讲义视图"></td>
<td><img src="docs/screenshots/reviews.png" alt="学习中心的今日复习"></td>
</tr>
<tr>
<td align="center">讲义视图，可导出</td>
<td align="center">学习中心：今日复习</td>
</tr>
</table>

## 安装

**DSH `0.4.0-rc.1` 及更新的 0.4 版本**（当前预发布版 `v0.8.0-alpha.2`）：

```sh
dsh plugin --profile web add "github:error1688/dsh-plugin-course#v0.8.0-alpha.2&path:dist-standalone"
```

**DSH `0.4.0-alpha.2` / `0.4.0-alpha.3` 用户请使用 `v0.8.0-alpha.1`，DSH `0.4.0-alpha.1` 用户请使用 `v0.7.0-alpha.2`，DSH `0.3.0-rc.3` ~ `0.3.x` 用户请继续使用 `v0.6.2`**（DSH 0.4 安装旧版插件会被自动拦截并回滚）：

```sh
dsh plugin --profile web add "github:error1688/dsh-plugin-course#v0.6.2&path:dist-standalone"
```

装好后自动启用，不用另外配置。在 DSH 0.4+ 中，若希望在插件管理页内通过 Git 直接更新，可将 `#v0.8.0-alpha.2` 替换为对应的完整 40 位提交哈希。

### 版本对照

| 你的 DSH 版本 | 推荐插件版本 | 安装 ref |
|---|---|---|
| `0.4.0-rc.1` 及之后的 `0.4.x` | `v0.8.0-alpha.2`（预发布） | `#v0.8.0-alpha.2&path:dist-standalone` |
| `0.4.0-alpha.2` ~ `0.4.0-alpha.3` | `v0.8.0-alpha.1`（预发布） | `#v0.8.0-alpha.1&path:dist-standalone` |
| `0.4.0-alpha.1` | `v0.7.0-alpha.2`（预发布） | `#v0.7.0-alpha.2&path:dist-standalone` |
| `0.3.0-rc.3` ~ `0.3.x` | `v0.6.2` | `#v0.6.2&path:dist-standalone` |
| `0.3.0-alpha.1` | `v0.5.1` | `#v0.5.1&path:dist-standalone` |
| `0.2.x` | `0.1.0`（仅最早三栏） | `#cc936e47061cc4da303eb6f5c6b29838159c6015&path:dist-standalone` |

## 关于声音

- 登录了 DeepSeek 账号或配置了 DeepSeek API Key：用 DeepSeek 云端语音，按字数计费。双人播客和情景对话会用两个不同的声音。
- 没有的话：自动改用浏览器自带的朗读。
- 浏览器也不支持：静音播放，字幕和画面照常走。

浏览器要求先点一下页面才能出声，第一次打开舞台时点一下就好。语音提问需要允许浏览器使用麦克风。

## 自己加一门"教法"

插件自带 8 套教法说明（理工、编程、人文、外语、视觉设计、备考、沟通、生活技能等），老师会按课程内容自动选用。想让它按你的方式教某一类内容，写一个 Markdown 文件，放进插件配置项 `customSkillsDir` 指向的文件夹就行，不用改代码。

## 卸载

```sh
dsh plugin --profile web remove @deepseek-ai/dsh-course
```

## 目前的限制

- 还在实验阶段，界面和行为之后可能会改。
- 网页端的自动化测试都在真实浏览器里跑过，但真实的云端语音播放和麦克风提问还没在真机上试过。遇到问题欢迎提 Issue。
- TikZ 矢量图和 PDF 讲义需要你电脑上装了 TeX Live（LuaLaTeX、ctex 及其依赖的 luatexja、pgfplots、txfonts，以及 `pdftocairo` 或 `dvisvgm`）；没装时图会退回显示方程和 TikZ 源码，`.tex` 导出不受影响。
- 代码实操里 Rust、Go、C/C++ 需要你电脑上装了对应的编译器；出于安全限制，代码实操不支持直接运行 `bash`/`sh`，默认以只读沙箱执行（遵循当前会话的权限设置），仅允许运行当前舞台已挂载的代码实验。
- "一起学"（把课堂分享给别人）需要另外安装 DSH 的 LiveShare 插件；观看者仅可查看和听讲，宿主执行与学习大脑写入均限房主本人。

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
cd deepseek-harness && git checkout dsh-v0.4.0-rc.1
cp -r <本仓库>/packages/experimental/course <本仓库>/packages/experimental/course-bundle packages/experimental/
git apply <本仓库>/repo-patches/deepseek-harness-dsh-v0.4.0-rc.1.patch
pnpm install
```

改完后用 `packages/experimental/course/scripts/export-standalone.ts` 重新生成 `dist-standalone/`，再运行 `node scripts/verify-standalone.mjs` 检查。

## 更新日志

- [CHANGELOG.md](CHANGELOG.md)
- 各版本说明：[docs/releases/](docs/releases/README.md)（最新预发布：[v0.8.0-alpha.2](docs/releases/v0.8.0-alpha.2.md) · DSH 0.3 稳定版：[v0.6.2](docs/releases/v0.6.2.md)）

## 许可

[MIT](LICENSE)
