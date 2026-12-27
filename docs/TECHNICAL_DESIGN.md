# 系统技术方案（Atoms Demo · Milo）

> **命名说明（2026-12-27）**：产品名定为 **Milo**；固定的编排者也叫 **Milo**（内部运行时角色仍为 `Lead`，事件为 `lead_tool`）。为兼容已生成应用，注入 SDK 的标识符保留 `window.Molecule.db` / `window.Molecule.visitorId`。

> 状态：Draft for review · P0 已实现并本地验证  
> 日期：2026-12-26（2026-12-27 更新实现状态）  
> 目标时长：6–8h（P0）  
> 关联文档：[AGENT_ARCHITECTURE.md](./AGENT_ARCHITECTURE.md)（Agent 层设计）  
> 当前代码状态：P0 已实现并在本地通过端到端验证（生成、数据持久化、版本、发布、回滚、公开页、生产构建）；待部署到 Railway + Postgres（Vercel 因 +86 手机短信验证暂不可用）。详见根目录 README。

---

## 1. 目标与范围

构建一个可运行的 Atoms Demo：用户用自然语言描述需求，一个 **Lead Agent** 在运行时创建 **worker/sub-agent** 完成应用生成，最终产出**可交互、数据可持久化**的网页应用，并提供**公开部署链接**、**版本历史/回滚**、**生成应用自带数据库**。

硬约束（来自用户决策）：

- 无登录/注册；不实现 AI 自检/QA Agent。
- 必须实现：公开链接、版本历史/回滚、生成应用自带真实数据库。
- 部署在 Vercel 默认域名 `*.vercel.app`，无自定义域名。
- 使用 DeepSeek 生成；Lead 动态创建 worker，不写死 Emma/Bob/Alex 等角色。
- 目标 6–8h；当前范围偏大，只做 P0（见 §12）。

非目标（P0 之外）：Plan 卡片审批、队列、@mention、Team Mode 开关、Iris/Sarah/Adrian、Sync database、多输出类型、AI QA。

---

## 2. 设计原则与参考

| 原则 | 说明 | 参考来源 |
|---|---|---|
| Manager-as-Tool（Lead 保持控制） | Lead 通过调用 worker 工具委派，而不是把控制权交给子 Agent（handoff） | OpenAI Agents SDK 的 manager pattern |
| 单写者 | 同一时刻只允许一个 worker 写代码/schema，其他 agent 只读/分析 | Cognition《Multi-Agents: What's Actually Working》 |
| Orchestrator-worker + 隔离上下文 | Lead 拆解任务并创建子 Agent，每个子 Agent 有独立上下文 | Anthropic 多 Agent 研究系统 |
| Artifact 交接 | 子 Agent 产物写入外部 artifact，只把引用交回 Lead，避免传话 | Anthropic 多 Agent 研究系统 |
| Fresh agent per call + 有界任务 | 每次委派新建 worker，不跨调用保留上下文，任务要有明确边界 | Claude Code subagents、Vercel AI SDK 课程 |
| 能力目录 + 最小权限 | worker 只能从固定 capability 目录选择工具，写工具严格受限 | 安全最小权限原则 |
| 无状态进程 / 环境变量配置 / 后端服务独立 | 服务端不依赖本地文件、密钥走 env、DB 作为独立后端 | Twelve-Factor App |
| 只增不改的 schema（expand-contract） | schema 只新增表/列，不 drop/rename/改类型，回滚代码不回滚数据 | 数据库演进 best practice |
| 乐观并发/原子计数 | 投票计数等热点数据用原子递增或独立行，避免整行覆盖丢更新 | 数据一致性原则 |
| 沙箱不可信代码 | 生成代码运行在 iframe sandbox + CSP + 无 same-origin，数据经受控 API | Web 安全 / 最小权限 |
| 单文件应用 + 注入 SDK | 生成物是无外部依赖的单文件 HTML，持久化走注入 SDK | 与 Tinykit 思路一致，但强约束 |

---

## 3. 总体架构

```
浏览器
 ├── 构建台（chat + 动态 roster + 预览 + code/data/versions）
 │      │  SSE 流式
 │      ▼
 ├── 预览 iframe（sandbox="allow-scripts"，无 allow-same-origin）
 │      │  postMessage
 │      ▼
 └── 公开应用页 /p/[id]（读 published_version，同样注入 SDK）
        │
Next.js（Vercel Hobby, Node 22）
 ├── Agent 运行时（ToolLoopAgent：Lead → 动态 worker）
 │     └─ 工具：read_state / spawn_worker / artifact / schema / app / data
 ├── Data API（服务端，按 schema 校验，参数化 SQL）
 ├── 迁移运行器（additive migrations）
 └── 版本/发布服务
        │
Postgres（Neon）
 ├── platform schema：projects / messages / versions / agent_runs /
 │                     agent_tasks / agent_events / artifacts / schema_migrations
 └── app_<id> schema × N：生成应用的业务表（只增）
        │
DeepSeek API（deepseek-v4-pro / deepseek-flash）
```

关键点：**一个 Next.js 应用**跑在 Vercel；**一个 Neon Postgres** 承载平台表和每个应用的独立 schema；生成应用是**单文件 HTML**，在**沙箱 iframe** 内运行，通过注入的 `window.Molecule.db` SDK 访问数据，SDK 通过 `postMessage` 桥接到服务端 Data API。

---

## 4. 技术栈

| 层 | 选型 | 理由 |
|---|---|---|
| 框架 | Next.js 16 App Router + React 19 + TS | 已在跑，Vercel 原生 |
| 样式 | Tailwind 4 | 已有脚手架 |
| Agent 运行时 | Vercel AI SDK 7 `ToolLoopAgent` + `@ai-sdk/deepseek` | DeepSeek 原生支持、流式/工具循环、子 Agent 委派；已通过 spike |
| 校验 | `parse5`（HTML）+ `acorn`（JS AST） | 结构校验，非正则 |
| 数据库 | Neon Postgres（serverless 驱动/连接池） | Vercel 友好，multi-schema |
| 身份 | 匿名浏览器 ID（first-party cookie） | 无登录约束 |
| 部署 | Railway（免费、无需信用卡）+ Postgres（Railway Postgres 或 Neon）；Vercel 可运行但注册被 +86 短信验证卡住 | 约束 |

不采用：OpenAI Agents SDK（DeepSeek 兼容需额外验证，OpenAI 倾向强）、Mastra/LangGraph/Inngest（重）、CrewAI/AutoGen/ADK（Python/角色固定）、Tinykit（Svelte/PocketBase、early alpha、无动态 worker）——均已在 [AGENT_ARCHITECTURE.md](./AGENT_ARCHITECTURE.md) §3 论证。

---

## 5. 数据层

### 5.1 Multi-schema 多租户

- `platform`（默认 schema）保存平台数据。
- 每个生成的应用一个 schema：`app_<project_id>`，业务表只增不改。
- 理由：隔离清晰、迁移简单；Neon 对 schema 数量友好（demo 规模）。
- 备选（讨论过并拒绝）：每应用一个数据库（Neon 成本/管理重）；JSONB 大宽表（失去结构校验）。

### 5.2 平台表（platform schema）

| 表 | 关键字段 | 说明 |
|---|---|---|
| projects | id, name, browser_id, current_version_id, published_version_id, schema_revision, timestamps | 一个生成应用 = 一个 project |
| messages | id, project_id, role, content, created_at | 对话历史 |
| versions | id, project_id, number, html, schema_snapshot jsonb, summary, parent_version_id, source_run_id, created_at | 代码快照 |
| agent_runs | id, project_id, status, input_message_id, started/finished_at, usage jsonb, error | 一次用户请求 |
| agent_tasks | id, run_id, parent_task_id, role_title, capabilities jsonb, worker_spec jsonb, status, result jsonb, usage jsonb | 一个 worker 任务 |
| agent_events | id, run_id, task_id, seq, type, payload jsonb, created_at | Working Process 流式/回放 |
| artifacts | id, project_id, run_id, task_id, kind, content, created_at | worker 产物 |
| schema_migrations | version, app_id, statement, applied_at | additive 迁移审计 |

### 5.3 生成应用 schema（app_<id>）

- 每张业务表自动追加 `id text/整数 PK` 与 `created_at timestamptz`。
- 允许列类型：`text / integer / number / boolean / timestamp`。
- **只增不改**：允许 `CREATE TABLE`、`ALTER TABLE ADD COLUMN`；禁止 drop/rename/类型变更（要改就新加列，应用继续读旧列）。
- `commit_schema` 校验：表名/列名正则、保留字（id/created_at）、保留表名（users/teams/accounts/sessions 等）、列数/表数上限、无 FK。
- 迁移运行器：把“目标 schema”与已应用迁移 diff，生成并顺序执行 additive DDL，事务内写入 `schema_migrations`；幂等。

### 5.4 Data API 与 SDK 桥

生成应用在 iframe 内**没有同源权限**（不用 `allow-same-origin`），因此：

- 应用代码只调用注入的 `window.Molecule.db`（`list / get / insert / update / delete / count / increment`）。
- SDK 把调用封装成 `postMessage` 发给父页面（我们可信的 Next.js 页面）。
- 父页面校验消息来源与频率后，请求服务端 `/api/apps/[id]/data`。
- 服务端**再次校验**：表名/列名是否在已提交 schema 内、参数化 SQL、行数/频率限额、类型转换；应用无数据库凭证、无任意 SQL。

`increment(table, id, column, delta)` 为投票计数提供原子递增，避免 spike 中“整行覆盖丢更新”的问题（见 §15 风险 3）。

---

## 6. Agent 运行时

完整设计见 [AGENT_ARCHITECTURE.md](./AGENT_ARCHITECTURE.md) §4。这里只记接口与运行契约：

- **Lead / Milo**（主对话 / player-coach，当前）：工具由 `LEAD_TOOL_NAMES` 白名单决定：`read_project_state / read_artifact / read_current_app / commit_schema / write_app / query_app_data / spawn_worker`；可直接处理局部小改、简单 schema 增量与只读数据问答，也可委派 worker；写入走共享校验/版本/锁，不能绕过。
- **Worker**（fresh ToolLoopAgent，最小权限）：按 capabilities 授予 `read_project_state / read_artifact / read_current_app / save_artifact / commit_schema / write_app / query_app_data`；不能再创建 worker。
- **Worker**（每次 fresh `ToolLoopAgent`）：由 Lead 生成 `WorkerSpec`：
  ```ts
  { role_title, objective, instructions, capabilities, input_artifact_ids?, include_current_app?, model_profile? }
  ```
- **能力目录 → 工具**：
  | capability | 工具 |
  |---|---|
  | read | read_state, read_artifact, read_current_app |
  | artifact | save_artifact |
  | schema | commit_schema（只增校验） |
  | app | write_app（结构校验 + 建版本） |
  | data | query_app_data（只读，P1） |
- **Markdown 渲染（2026-12-27，当前）**：`MarkdownLite` 新增 GFM 表格（`w-max min-w-full` + 外层 `overflow-x-auto` 横向滚动；对齐、转义、code 内 pipe）、`---` 分隔线、引用块、链接、4–6 级标题；执行过程/最终回复/工作流详情共用。真实并行审查 run 验证 4 个表格 + 分隔线，无原始 `| --- |`。
- **自动跟随修复（2026-12-27，当前）**：`autoRun` 从“运行中 → 有 worker → runs[0]”改为 `runs[0]`，保证最新 0-worker 直接编辑/问答不被跳过；实测数据问答后自动跟随显示 Milo → 结束（3.7s，最终回复）；手动 pinned run 仍可回看旧 run。
- **工作流结束节点（2026-12-27，当前）**：`EndNode` 位于最后组下方居中（y=ROW_Y+组数×CHAIN_STEP）；收尾边来自最后组全部 worker（并行汇合）或 Milo（直接回答），标签「完成/失败」；显示成败、耗时、最终版本/最终回复；失败显示运行失败；点击 End 打开 Lead 详情。并行 run 4 节点/4 边；Team Polls v8 4 节点/3 边；直接 run Milo→End。
- **工作流并发拓扑（2026-12-27，当前）**：`WorkflowCanvas.groupWorkers` 根据 worker 事件 seq 检测重叠；并行 worker 并排居中（拓扑布局表达并发），Milo→每个 worker 都标「创建」，不再加「并行」边/徽标/计数；串行仍单列链（创建/串行）。并行审查 run 验证两 worker 并排（x=-184/184）+ 2 条「创建」边；Team Polls v8 串行 run 验证 3 节点/2 边（创建/串行）；截图 `final-workflow-parallel-zh.png`。
- **只读并行 + reason + save_artifact（2026-12-27，当前）**：只读 worker（无 app/schema）不拿项目锁，可在同一 step 并发；writer 仍走锁；`spawn_worker.reason` 显示；`save_artifact` 加入 Milo 白名单；时间线给并发 worker 标 `并行`，按 spawn 顺序匹配 worker_started。真实并行审查 run：两个 worker 11.12s 同时开始、33.48s / 39.23s 分别结束；Milo 直接 save_artifact 验证；工作流画布已支持并行分组（见「工作流并发拓扑」）。
- **工具白名单单一来源**：`src/lib/agent/tool-registry.ts` 定义 `TOOL_REGISTRY`（capability/label/description）、`CAPABILITY_TOOLS`（从 registry 派生）、`LEAD_TOOL_NAMES`（8 个，含 `save_artifact` / `query_app_data`）；worker 工具工厂 map 由 TypeScript 保证每个 worker 工具都有实现；worker prompt 的 requiredTools、Lead prompt 工具清单、`tool-labels` 均由 registry 派生；`pnpm test:allowlist` 断言白名单。
- **统一写入流水线 + 写者串行**：`makeCommitSchemaTool` / `makeWriteAppTool` 由 Lead 与 worker 共用；Lead 调用时带项目锁；writer worker（app/schema）在 spawn 的项目锁内；只读 worker 不拿项目锁、可在同一 step 并发（Lead `toolCallConcurrency: 3`）；同一时刻只有一个写入者，不做并行写/冲突合并。
- **委派 reason**：`spawn_worker.reason` 写入 `worker_started` 事件并显示在 `委派给 X — 原因`；只读并行时按 spawn 顺序匹配 `worker_started`，避免连续 spawn 导致角色/reason 错位。
- **上下文隔离**：worker 只看「平台安全提示 + WorkerSpec 指令 + 项目快照 + 显式传入的 artifact」，不含完整聊天史。
- **预算**：Milo 最多 3 workers、8 steps、输出 16k；每个 worker ≤10 steps、输出 16k；run ≤300s；DeepSeek thinking 关闭（已验证）。
- **流式**：`agent.stream()` + `createAgentUIStreamResponse`/`pipeAgentUIStreamToResponse` 输出 UI 事件；`agent_events` 落库供回放。
- 两个 spike 已通过：设计委派（`scripts/spike.mjs`）、完整应用生成（`scripts/spike-app.mjs`）；结果与发现见 [AGENT_ARCHITECTURE.md](./AGENT_ARCHITECTURE.md) §5.6/5.7。

---

## 7. 应用生成与运行时

### 7.1 `write_app` 校验流水线（确定性，非 AI QA）

1. HTML 解析（`parse5`）：完整文档、`<script>`、资源属性。
2. 内联脚本 AST（`acorn`）：语法错误拒绝；禁止 `eval`/`new Function`/`fetch`/`XMLHttpRequest`/`WebSocket`/`localStorage`/`sessionStorage`/`indexedDB`/`parent`/`top` 等。
3. 资源检查：禁止外链 script/style/媒体/CSS `@import`。
4. SDK 对齐：静态提取 `Molecule.db.<method>('table')`，表名须在 schema 内（动态表名交给运行时 Data API 兜底）。
5. 尺寸/长度限制。
6. 失败返回结构化 `errors`，worker 修复后重试；全部通过才建 version。

### 7.2 沙箱与 SDK

- 预览/公开页用 `sandbox="allow-scripts"`（**不加** `allow-same-origin`、`allow-top-navigation`、`allow-popups`）。
- 响应头加 CSP；iframe 用 `srcdoc` 注入 HTML + SDK 脚本。
- SDK 只暴露 `window.Molecule.db`；数据经 postMessage 桥接到服务端 Data API。
- 生成应用无 npm、无后端、无任意网络。

### 7.3 预览 vs 公开

- **预览**：显示 `current_version`（草稿）；在构建台内。
- **公开**：`/p/[projectId]` 显示 `published_version`，匿名可访问；同样注入 SDK、共享全局数据。

---

## 8. 版本、发布、回滚

- 每次 `write_app` 成功 → `versions` 新增一行，`number` 递增，`current_version_id` 指向它。
- **发布**是用户动作：`published_version_id := current_version_id`（后续改动再点“Update”）。对齐 Atoms 的 Publish/Update 语义。
- **回滚只回代码**：把 `current_version_id`（可选 `published_version_id`）指回旧版本。**不回滚 schema/数据**——因为 schema 只增不改，旧代码读新列无碍；仅当旧版本 schema 落后于当前 schema 时给出提示（P1 再考虑 Sync database）。

---

## 9. 身份与安全

- **无登录**：构建台用 first-party cookie 里的匿名 `browser_id`（UUID）作为“所有权”，用于区分谁的项目；公开页任何人均可看。
- 生成应用的数据是**全局共享**的（符合“无账号、团队共享数据”）。
- 宿主向每个浏览器注入一个随机 `window.Molecule.visitorId`（存在宿主页面的 localStorage），生成应用可用它实现“每浏览器一票”等 per-browser 功能；它不是登录、不是鉴权，清 localStorage 会换新 ID。该机制已实现并在两个 Chrome context 中验证。
- **威胁模型与缓解**：
  - 生成代码不可信 → sandbox + CSP + 无 same-origin + Data API 白名单。
  - 越权/滥用 → 频率限制、行数/大小限制、token 预算。
  - 密钥泄露 → 密钥只存服务端 env，客户端只拿匿名 ID。
  - 数据注入 → 参数化 SQL + 类型/表/列白名单。
- 明确限制：匿名 cookie 不是真正的鉴权；清除 cookie 会失去编辑权（demo 可接受，文档注明）。

---

## 10. API 与数据流

| 端点 | 说明 |
|---|---|
| `POST /api/projects` | 新建 project（携带匿名 browser_id） |
| `GET /api/projects/[id]` | project 元数据 + versions |
| `POST /api/projects/[id]/chat` (SSE) | 发起生成，流式返回 agent_events |
| `GET /api/projects/[id]` | 返回项目状态：messages/versions/tasks/events/latestRunId/latestRun（含 status、error、startedAt、finishedAt、inputMessageId） |
| `GET /api/projects/[id]/workflow` | 读取最近 20 次 run 的 tasks/events/artifacts/version，供工作流画布轮询 |
| `GET /api/projects/[id]/runs/[runId]` | 回放一次 run |
| `POST /api/apps/[id]/data` | Data API（SDK 桥调用，schema 校验） |
| `POST /api/projects/[id]/publish` | 设置 published_version_id |
| `POST /api/projects/[id]/rollback` | 回滚代码指针 |
| `GET /p/[id]` | 公开应用页（读 published_version） |
| `GET /p/[id]/versions` | 公开版本历史（只读） |

---

## 11. UI/UX

- 构建台：左侧 chat；右侧 Preview / Code / Data / Versions / Workflow 面板。
- **对话区（2026-12-27 时间线版，当前）**：最新一轮按“用户消息 → Milo 回复”组织；顶部大号 `Milo`（无圆点，字号最大）下方是可折叠的「查看/收起执行过程」（裸箭头 icon + 状态点 + 耗时；与 Milo 左对齐、不缩进；无 worker 数量、无工作流入口）；默认折叠，只展示 Milo 对话框 + 内嵌版本卡。展开后只有内容区缩进，按真实事件顺序渲染：`Milo`（旁白 + 工具动作）→ `worker`（名字与正文左对齐、状态点 + `WORKER` 小标识；目标/执行/总结；`完成 · 回到 Milo` / `失败 · 回到 Milo`）→ `Milo` 回来 → 下一个 worker → `Milo 汇总并回复`；0 worker 的 run 显示 `Milo 直接回答`。旧 run 按事件顺序回放但没有旁白；不使用 worker 卡片、tabs、capability 列表或「串行」文字。
- **语言一致性（2026-12-27，当前）**：Lead prompt 要求旁白、最终回复、worker roleTitle/objective/instructions 使用用户语言，并要求 worker 的 artifact、过程总结、最终回复跟随用户语言；worker prompt 明确 brief 为其他语言时也用用户语言回复；技术标识符保留英文。真实书签应用与审查编辑两轮验证中文一致；临时项目已清理。
- **主对话 + 受限专家 worker（2026-12-27，当前）**：按 Claude Code main conversation + subagents 重构：Lead 增加 `read_current_app` / `commit_schema` / `write_app`；`commit_schema`、`write_app` 抽成共享工厂；worker read 能力增加 `read_current_app`；Lead prompt 改为 player-coach 决策表（直接回答 / 自己改 / 委派）；Lead 8 steps、输出 16k；时间线新增读取当前应用/提交数据模型/写入应用与 `直接修改并回复`。真实测试：改标题 → Milo 直接改 v3（0 worker）；加 rating 字段 → Milo 直接 commit_schema + write_app v4（0 worker）；新建待办 → worker v1；worker 路径正常；临时新应用已清理。
- **Milo 过程旁白（2026-12-27，当前）**：Lead 的 `onLanguageModelCallEnd` 在模型响应返回后、工具执行前读取 `content` 里的 text 与 tool-call part，把含工具调用的中间文本以 `lead_note` 事件持久化（不包含最终回复）；`RunExecution` 将 `lead_note` 与 `lead_tool` 按事件顺序合并在同一个 Milo 时间线 item 中，因此读取后、委派前的话会出现在正确位置。Prompt 要求每次工具调用前用一句自然语言说明在做什么/为什么；读状态或 artifact 时先单独读，再说一句再委派。不是工具、不改工具集、不展示隐藏 CoT；旧 run 不会补；直接回答且无工具调用时没有旁白。
- 结果预览：该 run 创建的最高版本以现有版本卡展示在 Milo 对话框内（版本号、真实版本摘要、字节数、预览）；不展示 v7 → v8 链；点击预览切到右侧预览面板。
- 旧版 Working Process（Lead 编排 + worker lane/卡片）已移除；旧版全屏工作流页与聊天区工作流入口已移除。工作流画布按 `worker_started/worker_finished` 的 seq 区间分组：重叠的只读 worker 并排同一层（边仍标「创建」，布局表达并行）；串行 worker 仍画链（边标「创建/串行」）；当前只读可并行，writer 仍串行（最多 3 active），不做并行写。
- `commit_schema` → Data 面板展示表结构；`write_app` 成功 → version card / 版本历史 / 回滚 / 发布。
- 视觉系统：平台主色 indigo（用户气泡、Milo、主按钮、版本卡、选中态）；卡片白/浅灰底；emerald/amber/red 只用于状态点（成功/运行中/失败）；生成应用 v5 主按钮/强调色改为 indigo。
- 动态工作流：构建台右侧「工作流」Tab 使用 React Flow 画布（Milo 节点 + 动态 worker 任务节点 + 结束节点，拖拽/平移/缩放/小地图/节点详情，2s 轮询、自动跟随最新 run）。自动跟随始终选 `runs[0]`（含 0 worker 直接编辑/问答）；手动选择 run 会 pinned；手动选「自动跟随」或新 run 到达时回到最新。只读回放；独立的全屏工作流页已移除。
- 错误显示：worker 失败时名字后红点 + 真实错误；整个 run 失败时 Milo 区域显示错误文本；`ProjectState.latestRun` 提供 status/error/timing；无重试/取消按钮。

---

## 12. 6–8h 交付范围

**P0（必做）**：平台表 + multi-schema + 迁移运行器；Lead/动态 worker runtime；capability 目录；单写者；`write_app` 结构校验；数据 API + SDK 桥；无登录匿名 ID；版本/发布/回滚；动态 roster + 活动卡 + 版本卡 + 预览四面板；Vercel + Neon 部署；5 个真实 prompt 的 smoke。

**P1（有余力）**：`data` 只读 worker；只读 worker 并行；Plan 卡片/队列/Stop；模型选择；Sync database；AI 用量账单页。

**明确不做**：QA/自检、Iris/Sarah/Adrian、多输出类型、Import/Export。

**风险应对**：若超时，先砍到「Lead + 一个 builder worker（read+schema+app）」的单 worker 路径，再砍活动卡细节；**不砍单写者、能力目录、沙箱**。

---

## 13. 非功能需求

- 延迟：P0 单 run ≤240s（Vercel `maxDuration=300`）；spike 全量生成 78s，留余量。
- 成本：记录每个 run/task 的 `usage`；DeepSeek flash 给只读 worker、pro 给 Lead/写代码 worker；上限可配。
- 可观测：`agent_events` 落库；SSE 实时；错误回传 worker/Lead；关键路径日志。
- 可恢复：无状态服务端，状态全在 Postgres；serverless 重试幂等（迁移、版本创建均幂等）。

---

## 14. 测试与验收

1. 新应用 / 修改 / 问答三种请求产生不同数量 worker，而非固定序列。
2. 只读 worker 无法调写工具；worker 无法 spawn；写工具同一时刻只有一个。
3. artifact 可被 Lead 取回并传给下一个 worker；version 只由 `write_app` 产生。
4. 刷新后 run/task/event/artifact/version 仍在；应用数据在 `app_<id>` 持久化；公开页无痕可访问。
5. 至少 5 个真实 prompt 通过；记录延迟/token/失败。
6. 无登录、无 AI QA；回滚只回代码不回数据。
7. Playwright e2e：构建台、预览、公开页、版本、回滚、数据持久化。

---

## 15. 评审（自评）

### 强项

1. 需求全覆盖且技术路线已被两个 spike 验证（DeepSeek + ToolLoopAgent + 动态 worker + 单文件 app + mock 运行）。
2. 安全边界清晰：沙箱 + CSP + 无 same-origin + Data API 白名单 + 参数化 SQL，生成代码拿不到凭证/任意 SQL。
3. schema 只增不改 + 代码回滚不回数据，规避了回滚丢数据。
4. 无状态、Vercel/Neon 友好，符合 serverless 约束。

### 风险与弱项

1. **6–8h 非常紧**：动态多 Agent + 平台 + UI + 部署，可能超时。缓解：单 worker 降级、砍 P1、先做最小闭环。
2. **匿名 ID 不是鉴权**：清 cookie 丢编辑权；公开链接任何浏览器可看（这是“公开部署”的必然）。需明确这是可接受的产品语义。
3. **数据一致性**：spike 里 `options/votes` 用 JSON 字符串存同一行，整行更新会丢并发投票。缓解：SDK 提供 `increment` 原子计数，或拆 `votes` 表；需在 P0 定。
4. **one-vote 语义未定**：Lead 生成摘要宣称 “one vote per poll”，代码未实现。需要产品决定（匿名浏览器 ID 去重 vs 允许重复）。
5. **write_app 校验目前是正则**：正式版必须上 parse5/acorn；即便加了，静态校验也不能保证“功能正确”，需要手动/Playwright smoke，不冒充自动 QA。
6. **DeepSeek 延迟/工具调用稳定性**：已通过 spike；但复杂生成可能逼近 300s，需预算 + 可中止 + 降级。
7. **multi-schema 规模**：每个应用一个 schema，demo 无碍；长期要评估 Neon 的 schema/连接上限。
8. **Lead 摘要可能“过度承诺”**：模型可能声称未实现的功能。缓解：最终回复模板要求“只陈述已提交的版本/schema/能力”，可做确定性校验。
9. **回滚与 schema 漂移**：只回代码，若新代码依赖新列而回滚到旧代码，旧代码读旧列仍可，但数据是“后来写的”可能缺新列值；P0 用提示处理，P1 才做 Sync database。
10. **公开页共享数据 + 无鉴权**：任何人都能写公开应用的数据。这是“无登录 + 公开部署 + 共享数据”的权衡，demo 接受，需注明。

### 需要用户确认的决策

1. one-vote 语义：匿名浏览器 ID 去重（推荐）还是允许重复投。
2. 数据模型：投票计数用 `increment`（推荐）还是拆表。
3. 匿名 ID 所有权：清 cookie 丢编辑权是否可接受。
4. 产品名已定为 Milo；公开 URL 前缀待部署时确定；SDK 标识符保留 `window.Molecule.*` 兼容旧应用。
5. P0 优先级确认：Plan 卡片/队列等一律后置。
6. Vercel / Neon 账号与最终部署时间。

---

## 16. 实现状态（2026-12-27）

- 已完成：platform 表 + `app_<id>` multi-schema；`commit_schema` 只增校验；`write_app`（parse5 + acorn + 资源/AST 校验）与版本；Data API + `window.Molecule.db` SDK + sandbox iframe + postMessage 桥；Lead/worker runtime（动态 WorkerSpec、capability 工具、artifact、单写者、SSE、agent_events）；版本/发布/回滚；首页、构建台、公开页；匿名 `visitorId`；生产构建。
- 已验证：生成（Lead → 动态 worker → schema → app → version）、两条 prompt（新应用与视觉编辑）、跨浏览器 one-vote（两个独立 visitorId）、publish/rollback、公开页、首页自动发起、生产构建与 hydration。
- 尚未完成：Railway + Postgres 公网部署（需用户 GitHub/Railway 授权）；README 中的 live URL；提交文档（待用户姓名）。
- 与本文的偏差：投票计数通过 SDK `increment` 原子更新；每浏览器身份通过 `visitorId`；Lead 最多 3 workers、6 steps，worker 10 steps；本地方案用 Docker Postgres。
- 后续增强（2026-12-27）：平台 UI 支持中英文切换（cookie + Accept-Language）；chat 请求带 `language`，Lead/worker 按当前语言回复并生成对应语言的应用文案；旧版本应用内容不自动翻译。
- 后续增强（2026-12-27）：Atoms 风格 Code 视图（`app/` 虚拟文件树 / 标签 / 行号 / highlight.js 语法高亮 / 复制下载）；不展示 `assets/` 文件夹——源码是单文件 HTML，内联 SVG/图片保留在 `index.html` 中；Team Polls 已生成 v3 中文版。
- 后续增强（2026-12-27）：动态工作流画布（构建台「工作流」Tab）+ `GET /api/projects/[id]/workflow`；按 run 展示 Lead → 动态 worker 串行链、工具、版本/schema/artifact、节点详情；运行历史 + 2s 轮询。独立全屏页已移除。已验证 10 次真实 run、v4/v5 动态角色与工具、v6/v8 双 worker 串行链、v1 schema 产出、图片问答 Lead 直接处理、运行期间新 run 自动出现、中英文与构建台入口。
- 后续增强（2026-12-27）：多 worker 聊天/画布展示——Working Process 改为 Lead 编排 + worker 任务 lane（≥2 worker 总结默认折叠）；真实双 worker run（规划 → 实现）产出 v6 页脚；画布 3 节点 2 条串行边；消息区不刷屏。
- 修正（2026-12-27）：工作流画布曾把单写者串行的 worker 误画成 Lead 下的并行分支；现改为 Lead → worker 1 → worker 2 串行链，边标「创建」/「串行」，画布/Working Process 均显示「串行」。运行时未改，仍串行。
- UI 细节（2026-12-27）：roster 去标签、单行平铺/横向滑动；自定义 run 菜单替代原生 select；按钮统一图标样式（公开链接/发布/刷新）；移除冗余说明文案；Worker 总结改自定义折叠箭头；画布/聊天区同步。
- 后续增强（2026-12-27）：配色统一——Worker 完成卡改白卡 + 绿色状态点、worker roster 标签白底 + 状态点、版本卡/用户气泡/Lead/选中态统一 indigo；Team Polls v5 主按钮改 indigo；公开页与一票逻辑回归通过。
- 后续增强（2026-12-27）：构建台「工作流」Tab + React Flow 无限画布（`WorkflowCanvas`）：Lead / worker 任务节点、自动布局、边标记、拖拽/缩放/平移/小地图、节点详情抽屉、run 下拉、自动跟随最新、2s 轮询；已验证节点渲染、缩放、节点详情、run 切换与自动跟随、中英文。
- 对话区重做（2026-12-27，已被时序时间线取代）：`RunExecution` 组件 + `latestRun` 状态字段；Milo 命名；默认折叠；版本卡内嵌对话框；移除旧 Working Process/worker lane/串行标签/全屏页/聊天区工作流入口；`worker_tool` 展示实际工具调用；中英文工具标签。
- 时序时间线 + 过程旁白（2026-12-27，当前）：执行区按真实事件顺序交替渲染 Milo / worker；顶部 Milo 无圆点且字号最大，执行过程标题左对齐、仅内容缩进；worker 名字与正文对齐；去掉 worker 数量标签；0 worker run 显示执行过程；`onLanguageModelCallEnd` 捕获 `lead_note` 并在工具前展示。真实书签编辑 run（95s，2 worker）验证 4 条旁白（读取状态前、读产物前、委派前、worker 回传后）与 2 次委派交错；mock 播放与真实 run 均验证；旧 run 可回放时间线但没有旁白；临时项目已清理。
- 后续增强（2026-12-27）：对话图片上传。`messages.images` JSONB 保存压缩后的 data URL；构建台支持选择/粘贴/拖拽，最多 4 张；Lead 以真实多模态 messages 读取对话（最近 8 条），worker 接收最近用户消息里的图片；含图时自动切到 `deepseek-v4-flash-vision-exp`（`VISION_MODEL` 可覆盖）。已验证：图片问答、跨轮图片追问、vision worker 参考截图生成 v4；图片仅作为对话上下文，不进入生成应用源码。

## 17. 参考

- OpenAI Agents SDK：manager / agents-as-tools — https://openai.github.io/openai-agents-js/guides/multi-agent
- Cognition：single-writer 结论 — https://cognition.com/blog/multi-agents-working ；https://cognition.com/blog/dont-build-multi-agents
- Anthropic：多 Agent 研究系统 / building effective agents — https://www.anthropic.com/research/multi-agent-research-system ；https://www.anthropic.com/engineering/building-effective-agents
- Vercel AI SDK / ToolLoopAgent / 子 Agent 委派 — https://vercel.com/docs/ai-sdk ；https://vercel.com/academy/llms-full.txt
- Claude Code subagents（隔离上下文/深度限制） — https://code.claude.com/docs/en/sub-agents
- Claude Managed Agents（create_agent/send_to_agent） — https://platform.claude.com/cookbook/managed-agents-cma-plan-big-execute-small
- Tinykit（最接近的开源 app builder 参考） — https://github.com/tinykit-studio/tinykit
- Bolt.diy / Open Lovable（参考，未采用） — https://github.com/stackblitz-labs/bolt.diy ；https://github.com/firecrawl/open-lovable
- Mastra / Inngest AgentKit（对比后未采用） — https://mastra.ai/docs/subagents ；https://agentkit.inngest.com
- DeepSeek API / tool calls — https://api-docs.deepseek.com/guides/tool_calls/
- Twelve-Factor App — https://12factor.net
