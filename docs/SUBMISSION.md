# Milo — Atoms Demo 笔试提交文档 — Sam

> 在线 Demo：https://milo-production-953e7645.up.railway.app/  
> GitHub：https://github.com/Sammmmmmmy/milo

日期：2026-12-27

---

## 1. 项目概述

Milo 是一个用自然语言生成可运行 Web 应用的多 Agent 产品。

用户描述需求后，主对话 Agent **Milo** 自己判断：直接回答、自己修改，还是委派 worker。Milo 拥有完整 builder 工具（读取当前应用、提交 schema、写入应用），能直接完成局部小改；复杂/较大任务再动态创建 fresh-context 的 worker。应用拥有真实的 Postgres 数据和版本历史，可以预览、回滚、发布，并通过公开链接匿名访问。

核心闭环：

```text
描述需求 → Milo 判断：直接回答 / 自己改 / 委派 worker
→ 生成应用与数据模型 → 预览 / 版本历史 / 回滚 / 发布 → /p/<projectId> 公开访问
```

在线 Demo 首页即可描述需求、创建应用；生成的应用支持创建投票等真实交互、Postgres 持久化、版本迭代和发布。以本地演示项目为例：生成出来的投票应用可以创建投票（2–4 个选项）、每浏览器一票、实时查看结果，数据保存在 Postgres，刷新后保留。

---

## 2. 实现思路与关键取舍

### 2.1 总体架构

- **Next.js 16 App Router + React 19 + TypeScript**：同一个应用承载首页、构建台、公开页和 API。
- **Vercel AI SDK 7 `ToolLoopAgent` + DeepSeek**：Milo 和每个 worker 都是独立 `ToolLoopAgent`。
- **Postgres**：平台表 + 每个生成应用独立的 `app_<projectId>` schema。
- **React Flow**：构建台「工作流」标签页用无限画布回放 Milo 与 worker 节点。

```text
Browser
  ├─ 构建台：Milo 对话 / 执行过程 / 预览 / 代码 / 数据 / 版本 / 工作流
  ├─ 生成应用 iframe（sandbox="allow-scripts"）
  │     └─ window.Molecule.db / visitorId ── postMessage ──► Data API ──► Postgres
  └─ 公开页 /p/<projectId>（已发布版本，同一套 SDK）

Next.js
  ├─ Milo（主对话 / player-coach）：
  │     read_project_state / read_artifact / read_current_app
  │     commit_schema / write_app / spawn_worker
  ├─ Worker（每次新建，最小权限）：
  │     read / artifact / schema / app / data 能力（read 含 read_current_app）
  ├─ Data API（参数化 SQL、schema 校验）
  └─ 版本 / 发布 / 回滚

Postgres
  ├─ 平台表：projects / messages / versions / agent_runs / agent_tasks / agent_events / artifacts
  └─ 应用 schema：polls / options / votes 等
```

### 2.2 主对话 + 受限专家 worker（Claude Code 式 player-coach）

参考 Claude Code 的 **main conversation + subagents**：主对话有完整工具，能直接做事；subagent 是带工具白名单、全新上下文、独立职责的专家，用于上下文隔离、长输出、独立工作流和专项 brief，而不是替主对话“补能力”。

- **Milo = 主对话 Agent / player-coach**：既能直接做事，也能委派。工具：
  - `read_project_state` / `read_artifact` / `read_current_app`
  - `save_artifact`（给 worker 留计划/需求）/ `commit_schema`（只增 schema）/ `write_app`（校验并创建版本）
  - `query_app_data`（只读数据查询）/ `spawn_worker`（带 `reason`，支持只读并行）
- **Worker = fresh context 专家**：`roleTitle`、`objective`、`instructions`、`capabilities`、`modelProfile`、`includeCurrentApp` 由 Milo 在 `spawn_worker` 时生成，保存在 `agent_tasks.worker_spec`；**代码里没有固定角色名单**。worker 只拿到自己的能力对应的工具、自己的任务说明、项目状态和显式传入的 artifact，不继承完整聊天记录；worker 不能再创建 worker。
- **能力白名单**：
  - `read`：项目状态、artifact、当前应用 HTML
  - `artifact`：保存需求 / 设计 / 审查产物
  - `schema`：只增数据模型
  - `app`：校验并提交单文件 HTML，创建版本
  - `data`：只读查询应用数据
- **Milo 什么时候自己做 / 什么时候委派**（prompt 决策表；不是硬编码路由）：
  | 场景 | 处理 | 原因 |
  |---|---|---|
  | 问答、解释、建议、确认 | Milo 直接回答 | 不需要写状态 |
  | 局部小改（文案/标题/颜色/间距/小布局/小 bug）、简单 schema 增量 | Milo 直接：`read_current_app → [commit_schema] → write_app` | 延迟低、上下文已在主对话，避免 worker 开销 |
  | 大多数新应用 | 默认委派 builder worker | fresh context + 专属 brief，生成质量更稳 |
  | 大改 / 重构 / 多区块构建 / 多步实现 | 委派 worker | 任务大，fresh context 与聚焦角色更合适 |
  | 深度代码审查 / 研究 / 长输出 / 需要 artifact | 委派 worker（read/artifact） | 上下文隔离，只回传摘要/artifact |
  | 多个独立工作流（视觉 + 本地化、审查 + 修复、规划 + 实现） | 2–3 个 worker；只读调查可并行，写者串行 | 独立职责；写者单写者，最多 3 个 active |
  | 请求意图模糊（问题还是修改） | 先问一句澄清 | 避免猜错方向 |
- **工具白名单单一来源**：`src/lib/agent/tool-registry.ts` 定义 `CAPABILITY_TOOLS`、`LEAD_TOOL_NAMES`、`TOOL_REGISTRY`；worker 的工具集由 capabilities 派生，prompt 声明、UI 标签也从 registry 取；worker 永不包含 `spawn_worker`；Milo 工具集是显式白名单（8 个，含 `save_artifact`、`query_app_data`）。`pnpm test:allowlist` 断言：read=3、read+app=4、全能力=7、worker 无 `spawn_worker`、Milo 8 个工具。
- **只读并行 + 委派 reason**：只读 worker（read / artifact / data，无 app/schema）在同一 step 连续 `spawn_worker` 时可并发（Lead `toolCallConcurrency: 3`）；writer worker 与 Milo 写入仍走项目锁串行。`spawn_worker.reason` 在 `委派给 X — 原因` 中显示；时间线给并发 worker 标 `并行`；`save_artifact` 也可由 Milo 调用，用来给 worker 留 artifact。**工作流画布也按真实并发拓扑渲染**：重叠 worker 并排同一层、边仍标「创建」；串行 run 仍画链（「创建 / 串行」）；不额外写「并行」文字。
- **统一写入流水线**：Milo 和 worker 的 `commit_schema` / `write_app` 来自同一套共享工厂，共用 parse5 + acorn 校验、版本创建、单写者锁、`version_created` / `schema_committed` 事件；Lead 直接写不能绕过校验。worker 仍按 capabilities 最小授权。
- **写者串行、只读并行**：同一时刻只有一个写入者（Milo + writer worker 通过项目锁串行）；只读 worker 可在同一 step 并发（最多 3 个 active）；不做并行写 / 冲突合并。

### 2.3 生成应用与真实数据

- 生成物是**单个自包含 HTML**（CSS/JS 内联、不使用外部资源），运行在 `sandbox="allow-scripts"` iframe 中，无 same-origin、cookies、localStorage、任意网络请求。
- 应用通过注入的 `window.Molecule.db` 读写自己的 Postgres schema；`window.Molecule.visitorId` 是宿主生成的随机浏览器 ID，用于「每浏览器一票」等场景，不是登录，也不是鉴权。
- 宿主页面通过 `postMessage` 把 SDK 调用桥接到服务端 Data API；Data API 做 schema 校验和参数化 SQL。
- `write_app` 使用 `parse5` + `acorn` 做确定性校验：
  - HTML 结构、JS 语法
  - 禁用 API、外链资源
  - 持久化 SDK 使用
  - 校验失败返回结构化错误，不创建版本；worker 看到错误后可以修复重试。
- schema 通过 `commit_schema` 提交，只允许新增表 / 列，最多 4 张表、每表 8 列，不支持 FK、drop/rename/改类型。

### 2.4 版本、发布、回滚与公开页

- 每次成功 `write_app` 创建一条 version；`current_version_id` 指向当前版本。
- 回滚只修改 `current_version_id`，**只回滚代码**，不回滚 schema 和数据。
- 发布是用户动作：`published_version_id` 指向当前版本；`/p/<projectId>` 只展示已发布版本，与构建台共享同一份应用数据。
- 版本历史、预览、恢复、发布都在构建台完成，公开页无需登录。

### 2.5 对话与执行过程 UI

- 最新一轮对话：用户消息 → Milo 回复；顶部 Milo 名字字号最大且无圆点；默认折叠「查看执行过程」，标题与 Milo 名字左对齐、不缩进，右侧只显示状态点（绿成功 / 橙运行中 / 红失败）和耗时，不显示 worker 数量。
- 展开后只有内容区缩进，按真实时间顺序交替展示：
  - `Milo`：自然语言旁白 + 实际工具动作（读取项目状态 / 读取产物 / 读取当前应用 / 提交数据模型 / 写入应用 / 委派给某 worker），动作是普通文本行 + 扳手 icon
  - `worker`：名字与正文左对齐，状态点是名字后的红 / 橙 / 绿点，带 `WORKER` 小标识；展示「目标 → 执行过程（实际工具调用）→ 总结」；完成后显示 `完成 · 回到 Milo`，失败显示 `失败 · 回到 Milo`
  - Milo 回来后再说话、再委派下一个 worker；最后 `Milo 汇总并回复`；Milo 自己写入时最后是 `Milo 直接修改并回复`
  - 不再把 Milo 动作集中在顶部，也不用 worker 卡片、tabs、capability 列表或「串行」文字
- **Markdown 渲染**：执行过程、最终回复、工作流详情共用渲染器；支持 GFM 表格（宽表横向滚动、列不截断）、`---` 分隔线、引用块、链接、代码块、1–6 级标题、列表、行内 code/bold；不再出现原始 `| 优先级 | 问题 |` 表格文本。
- **过程旁白**：每次工具调用前 Milo 用一两句自然语言说话；runtime 在工具执行前捕获模型中间文本（`lead_note`），所以读取状态后、委派前会有一句 Milo 自己的话。它不是工具、不是强制步骤、不暴露隐藏思维链；旧 run 不会补，新 run 才有。
- **直接处理**：0 worker 的 run 也显示执行过程；纯问答展开后是 Milo 的动作（如有）+ `Milo 直接回答`；Milo 自己写应用时显示 `Milo 直接修改并回复`（动作包含读取当前应用 / 提交数据模型 / 写入应用）；直接回答且不调用工具时没有旁白。
- 执行过程内容超过 **420px** 时在区域内滚动；未滚到底时底部显示淡出渐变，滚到底后渐变隐藏。
- 版本卡摘要和 worker 总结**完整展示**，保留 Markdown；worker prompt 要求 `write_app` 版本摘要简洁（1–2 句、尽量 ≤180 字符），详细根因放到最终回复。
- 版本卡内嵌在 Milo 对话框中：版本号、完整摘要、预览；不展示字节数；不展示 v7 → v8 中间链。
- 工作流 Tab 保留 React Flow 无限画布：Milo 节点 + 动态 worker 节点 + 结束节点；按真实并发分组成并排/单列链，支持拖拽、缩放、小地图、节点详情、run 切换、自动跟随（始终跟随最新 run，含 0 worker 的直接编辑/问答）、2s 轮询。
- Code 视图提供虚拟 `app/` 文件夹（`index.html`、`styles.css`、`app.js`、`schema.json`、`README.md`），但生成物始终是单文件 HTML；不创建 `assets/`。
- 对话支持图片上传（最多 4 张，压缩后存 `messages.images`，含图时使用 vision 模型）；支持中英文切换。

### 2.6 错误处理

- 启动前：chat API 校验 JSON、消息/图片数量与大小、图片格式、message 长度、项目存在性；返回 400/404/500。
- 工具错误：`write_app` / `commit_schema` 返回 `{ ok: false, errors }` 给模型，由 worker 在本次运行内修正；不创建半成品版本。
- worker 失败：有 app 能力但没有成功 `write_app`、运行异常、worker 上限、artifact 不存在等都会返回给 Milo；失败 worker 保留任务记录和错误；prompt 允许 Milo 带具体反馈重试一次。
- run 失败：`failRun` 写入 `agent_runs.status='failed'` 和 `error`，SSE 发 `run_failed`，前端显示红色状态点和真实错误；用户消息保留，但不会伪造 assistant 回复。
- `ProjectState.latestRun` 提供 status / error / 时间，用于新对话区渲染错误和耗时。
- 已知缺口：没有重试 / 取消按钮；错误信息偏原始；`worker_tool` 事件只记录工具名，不单独记录工具级失败；对话区只展示最新一轮执行过程，历史 run 在工作流 Tab 回放；旧 run 没有 `lead_note`，无法补过程旁白；直接回答且不调用工具时没有旁白。

### 2.7 关键取舍

| 取舍 | 原因 |
|---|---|
| 不做登录 / 多用户 | 需求明确无需注册；按单用户 Demo 取舍，所有项目和数据共享；`visitorId` 只用于每浏览器一票，不是鉴权 |
| 写者串行、只读并行 | 生成应用和 schema 只有一份，并行写需要锁、合并和冲突回滚；只读调查可安全并发；writer 仍单写者串行 |
| 单文件 HTML，不做文件 bundle | 生成、预览、版本、公开页、沙箱和回滚都更简单可靠；Code 视图只是虚拟拆分 |
| schema 只增不改 | 避免生成应用的数据结构被破坏；最多 4 表 / 8 列，覆盖常见小应用 |
| 主对话 + 受限专家 worker | 参考 Claude Code：主对话有完整 builder 工具，小改自己做；worker 用于上下文隔离、长输出、独立工作流与专项 brief，而不是替主对话补能力；两边共用校验/版本/锁 |
| 不做 AI 自检 | 用确定的 parse5 / acorn / schema / SDK 校验替代 reviewer Agent；不保证功能 100% 正确，也不自动修复 |
| 回滚只回代码 | 数据是真实用户数据，不能随代码回滚；需要用户重新发布 |
| 保留 `window.Molecule.*` SDK 标识符 | 产品更名为 Milo，但运行时 SDK 标识符保留兼容旧生成应用；产品 UI、prompt、文档已统一为 Milo |
| 部署从 Vercel 改为 Railway | Vercel 注册的 +86 短信验证不可用；Railway + Neon 不需要信用卡即可完成演示 |

---

## 3. 当前完成程度

### 3.1 已完成

- ✅ **真实交互**：生成的 Team Polls 可创建投票、投票、看实时结果；不是静态展示。
- ✅ **真实数据持久化**：每个应用独立 Postgres schema，经 `window.Molecule.db` 读写；刷新和换浏览器后数据保留；每浏览器一票。
- ✅ **基本流程**：描述需求 → Milo 判断直接改/委派 worker → 生成应用 / schema → 预览 → 对话迭代 → 版本历史 → 回滚 → 发布 → `/p/<projectId>` 公开访问。
- ✅ **延展能力（不止一个）**：
  - 版本历史 / 回滚 / 发布 / 公开链接
  - 对话图片上传与多模态
  - 动态工作流无限画布
  - Atoms 风格虚拟 Code 视图
  - Data 面板与 schema 迭代
  - 中英文界面
  - 新对话区（Milo、真实时间线、过程旁白、直接处理、状态点、滚动 + 淡出、版本卡内嵌对话框、完整摘要）
- ✅ **主对话 + 受限专家 worker**：Milo 可自己直接改应用/schema（`read_current_app`、`commit_schema`、`write_app`），也可动态创建 worker；worker 带能力白名单、fresh context；参考 Claude Code main + subagents。
- ✅ **动态 Agent**：worker 由 Milo 运行时生成；没有固定角色名单；worker 不能再创建 worker。
- ✅ **真实时间线 + Milo 过程旁白**：按事件顺序交替展示 Milo 与 worker；Milo 在工具调用前自然说话（读取后、委派前）；旧 run 可回放时间线，新 run 有旁白。
- ✅ **确定性校验与沙箱**：`write_app` 校验、iframe 沙箱、postMessage SDK 桥、参数化 Data API。
- ✅ **无登录**：首页、构建台、公开页均无需注册。
- ✅ **工程交付**：`pnpm build`、`tsc --noEmit` 通过；README / 技术方案 / Agent 架构文档；GitHub 公开仓库；Railway 部署。
- ✅ **线上地址与数据库**：https://milo-production-953e7645.up.railway.app/ （Node 22.24.0，EU West）；`/api/health` 返回 200，`/api/projects` 返回 200，线上真实生成 run 成功。
- ✅ **线上生成验证**：已在线上完成一次真实生成（worker 产物 + schema + 版本），确认 Railway + Neon 链路可用。

### 3.2 未做 / 已知限制

- ⚠️ **不绑定固定公开示例应用**：线上生成的页面默认只在构建台预览；需要公开示例时，可在构建台发布后得到 `/p/<projectId>`，但本提交不依赖某个固定示例链接。
- ❌ **没有自动化测试套件**：目前是 `pnpm build`、`tsc`、脚本 + 手动 Puppeteer 验证；`pnpm lint` 仍有 3 个既有错误（AppFrame / WorkflowCanvas / runtime），不阻塞构建，但不够干净。
- ❌ **无重试 / 取消按钮**：run 失败后需要重新发送；没有取消运行；错误信息没有分类和用户友好翻译。
- ❌ **无多用户 / 权限 / 限流 / 成本上限**：任何人拿到构建台地址都能触发模型调用和修改项目；公开部署前建议加访问限制和配额。
- ⚠️ **只读并行，不做并行写**：只读 worker 可并发；writer 仍串行，没有乐观锁 / 分支合并 / 冲突回滚。工作流画布通过并排布局、时间线通过 `并行` 小标签表达并发；并行写/冲突合并仍不做。
- ⚠️ **委派 reason 由模型填写**：prompt 要求每次 `spawn_worker` 带一句话 reason，但 schema 为可选（避免模型漏填时直接失败）；偶尔可能缺失。
- ❌ **生成应用限制**：单文件 HTML、无外部网络/资源、schema 只增、最多 4 表/8 列、无 FK、无 AI QA；复杂应用需要多轮对话。
- ⚠️ **直接改 vs 委派依赖模型判断**：Milo 拥有完整 builder 工具，是否直接改由 prompt 决策表 + 模型判断；新应用默认 worker、极小单表应用可直接建；模糊请求“先问一句”目前是 prompt 约束，未做强制；同一请求的拆分数可能不同。
- ⚠️ **直接编辑的上下文成本**：Milo 直接改需要读取完整 HTML 并重新提交，token/上下文成本比 worker 高；大改仍建议委派。
- ❌ **对话区只有最新一轮执行过程**：历史 run 的任务/工具/最终回复在工作流 Tab 回放；消息历史保留，但不重建每轮旧执行过程。
- ⚠️ **旧 run 没有过程旁白**：`lead_note` 只对新增 run 生效；此前已完成的 run 只回放 Milo 动作、worker 和最终回复；直接回答且不调用工具时没有旁白。
- ❌ **Workflow 只读回放**：不能重跑、取消、编辑或跨项目聚合；每 2s 轮询，最多最近 20 次 run。
- ⚠️ **本地演示数据未迁移线上**：本地 Team Polls v8/v6 不会自动同步到 Neon；线上项目需要在线上重新生成或迁移。
- ❌ **品牌迁移边界**：产品名改为 Milo；历史生成应用 v1–v8 的页脚仍是旧的 Molecule，SDK 标识符保留 `window.Molecule.*`。

---

## 4. 验证记录

- 本地端到端：`pnpm build` 通过；`tsc --noEmit` 通过；构建台 / 公开页 / 预览无 hydration error。
- 真实生成：Team Polls 从 v1 到 v8，包含 schema、投票数据、版本、发布与回滚验证；当前版本 v8，已发布 v6。
- 动态 Agent：真实双 worker run（Pink Theme UI Worker → English Localization Worker）；v4/v5 动态角色与工具；图片问答 Lead 直接处理（0 worker）。
- Markdown 表格修复：并行审查 run 中执行过程 2 个表格 + 1 条分隔线、最终回复 2 个表格正常渲染；宽表 wrapper 可横向滚动（overflow-x: auto，scrollWidth > clientWidth），原始 `| --- |` 文本消失。
- 工具白名单：`pnpm test:allowlist` 通过（worker 7 工具、Milo 8 工具；worker 无 spawn_worker；read=3 / read+app=4 / 全能力=7）；真实数据问答「有多少本书」→ Milo 直接 `query_app_data`，0 worker。
- 只读并行 + reason：两个只读审查 worker 在同一 step 启动（11.12s 同时 started，33.48s / 39.23s 分别 finished），时间线显示 `并行`、reason 分别对应正确；Milo 最终汇总；临时项目已清理。Milo 直接 `save_artifact` 验证成功。
- 主对话 + 受限专家 worker：本地真实测试三种路径：
  - 改标题/副标题 → Milo 直接 `read_current_app → write_app`，0 worker，v3；
  - 加 `rating` 字段 → Milo 直接 `read_project_state → read_current_app → commit_schema → write_app`，0 worker，v4；
  - 新建待办应用 → Milo 委派「待办应用构建员」worker（`commit_schema → write_app`），v1；
  - 时间线显示「读取当前应用 / 提交数据模型 / 写入应用」与 `Milo 直接修改并回复`；临时新应用已清理。
- 新对话区：真实 v8 run 与一次临时新应用 live run 验证通过（运行中橙色状态点、成功后自动折叠、版本卡、预览、工作流 Milo 节点、中英文）；临时项目已清理。
- 语言一致性：真实两轮验证（新应用 + 审查编辑）中 worker 角色名为「阅读清单应用构建者」「阅读清单代码审查与修复师」，objective、instructions、worker 总结、版本摘要与 Milo 旁白全部为中文；技术标识符保持英文；临时项目已清理。
- 时序时间线 + 过程旁白：真实书签编辑 run（95s，2 worker）验证 4 条 Milo 旁白（读取状态前、读产物前、委派前、worker 回传后）与 2 次委派交错；UI 按真实顺序渲染、worker 名字与正文对齐、旧 run 可回放、直接处理显示 `Milo 直接回答`；mock 播放与真实 run 均验证；临时项目已清理。
- 执行过程滚动：Team Polls 内容 873px / 视口 420px，滚动到底渐变消失；电影项目 736px / 420px；版本 v3 完整摘要正常展示。
- 工作流画布：串行 run（Team Polls v8）4 节点、3 条边（Milo → Pink → English → 结束；边标「创建 / 串行 / 完成」），结束卡显示「最终版本 v8」；并行 run（阅读清单只读审查）Milo + 两个 worker 并排（x=-184 / 184）+ 结束（y=600），4 条边（创建×2、完成×2），工具栏/Lead 只显示 `2 个 worker`；直接 run（数据问答，0 worker）自动跟随显示 Milo → 结束（3.7s，最终回复）；自动跟随、run 切换、节点详情正常。
- 线上：首页 `200`、标题 `Milo — Atoms Demo`；`/api/health` `200`（数据库连接正常）、`/api/projects` `200`；线上真实生成 run 成功；Railway 使用 Node 22.24.0。

---

## 5. 如果继续投入时间：扩展方向与优先级

### P0：先完成交付（不新增功能）

1. 确认姓名；检查 GitHub 仓库为 public；把本文件复制/附到笔试结果回收处。
2. 如需公开示例应用，在线上创建并发布后补充 `/p/<projectId>`；否则首页本身即可作为可测试入口。
3. 提交前确认线上首页与 `/api/health` 可访问。


### P1：可靠性与体验

1. **失败重试 / 取消 / 流式输出**：run 失败后可重试，长任务可停止，最终回复 token 级流式。
2. **错误分类与可观测性**：模型 / 校验 / 数据库 / 超时分类；工具级失败事件；run 面板耗时、token、失败率。
3. **自动化测试**：Playwright/Puppeteer E2E 覆盖新建、修改、发布、回滚、公开页、错误态；CI。
4. **访问与成本控制**：构建台简单口令或限流、模型调用配额、成本展示；避免公开部署被刷。
5. **对话历史增强**：每轮执行过程回放、历史 run 摘要、移动端适配与可访问性。
6. **体验打磨**：摘要 / 版本卡 / 执行过程的更多折叠层级（基于真实内容而非固定行数）、键盘导航。

### P2：更有野心的延展

1. **并行写 + 冲突处理**：只读并行已支持；并行写仍不做，需要乐观锁、分支、合并、冲突回滚。
2. **多用户 / 工作区 / 权限**：登录、团队、项目归属；当前明确是单用户、无登录假设。
3. **生成应用部署 / 导出**：把生成应用发布到独立域名、导出多文件项目 / Git 仓库；目前是单文件 + 平台托管。
4. **更多 Agent 能力**：Plan 卡片审批、模板、数据分析 worker、外部集成、可选 AI reviewer / 修复循环（当前明确不做 AI QA）。
5. **模板与生态**：预设应用模板、分享 / 克隆、组件库，减少每次从零生成。
6. **平台化**：队列、预算、计费、审计日志、多实例部署（当前单实例进程内锁）。

### 优先级判断

当前 Demo 的核心体验和延展已经足够，**不建议继续加功能**；线上数据库与线上生成已经验证，剩下的是交付完整度：姓名确认 → GitHub public → 提交文档。P1 里最值得做的是重试/取消和错误分类；P2 的并行写、多用户、独立部署都应等真实需求和资源明确后再做。

---

## 6. 交付链接

- **在线 Demo**：https://milo-production-953e7645.up.railway.app/
- **GitHub 源码（public）**：https://github.com/Sammmmmmmy/milo
- **线上健康检查**：https://milo-production-953e7645.up.railway.app/api/health
- **简要说明文档**：本文件（`docs/SUBMISSION.md` / `docs/Milo-Atoms-Demo-Submission-Sam.docx`）

> 提交前检查：姓名已确认；GitHub 仓库为 public；`/api/health` 返回 `ok: true`。
