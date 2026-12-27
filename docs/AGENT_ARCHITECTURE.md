# Agent 架构：Milo（Lead）+ 动态 Workers

> **命名说明（2026-12-27）**：产品名定为 **Milo**；固定的编排者也叫 **Milo**（内部运行时/变量/数据库事件仍使用 `lead` / `lead_tool`）。为兼容已生成应用，SDK 标识符保留 `window.Molecule.db` / `window.Molecule.visitorId`。下文历史调研中的 `Lead` 指同一个固定编排角色。
>
> 状态：Draft for review（调研后修订版）  
> 运行时决定：**Vercel AI SDK 7（ToolLoopAgent）**，已确认  
> 日期：2026-12-26  
> 范围：Atoms Demo，目标 6–8h  
> 当前代码状态：P0 已实现并通过本地端到端验证（2026-12-27）；待部署 Railway；详见 README 与 TECHNICAL_DESIGN.md。

## 1. 目标与约束

- 用户用自然语言描述需求；由一个 **Lead Agent** 自己判断需要做什么、需要哪些 worker，并在运行时创建它们。
- **不写死 Emma / Bob / Alex 之类的固定角色**。Lead 生成 worker 的 role、objective、instructions、capability 和输入。
- 保留平台能力：应用生成、预览、对话迭代、生成应用自带 Postgres、版本历史/回滚、发布、无需登录；部署在 Vercel 默认域名；DeepSeek 做生成。
- 不做 AI 自检/QA Agent。
- 6–8h 攻坚版：只做本文的 P0，Atoms Team Mode 的完整交互（Plan 卡片、队列、@mention、Team Mode 开关等）后置。

## 2. 调研结论（先看这里）

### 2.1 动态 worker 是被验证过的模式，但要加边界

- Anthropic 的 Research 系统是 **orchestrator-worker**：Lead 规划后创建专门的 subagent，每个 subagent 有自己的上下文和工具；每个 subagent 的任务说明必须带 **目标、输出格式、工具/来源指引、边界**，否则会重复、遗漏或跑偏。Subagent 的产物应写到外部 artifact/filesystem，只把引用交回 Lead，避免“传话游戏”。[1][2]
- Anthropic 同时指出：多 Agent 系统 token 消耗可达聊天约 **15×**；多数 coding 任务缺少真正可并行的子任务，且依赖共享上下文，并不是多 Agent 的最佳场景。[1]
- Cognition 在 2026 年的复盘结论更直接：多 Agent 目前真正有效的形态是 **writes stay single-threaded**，其他 agent 提供 intelligence（研究、评审、工具调用），由 manager 拆分任务、子 agent 执行、manager 汇总；无结构 swarm 基本不用考虑。上下文传递和“经理是否给足上下文”仍是主要难点。[3]
- OpenAI Agents SDK 把多 Agent 分为两种：**Manager（agents as tools）** 保留一个中心 agent 控制流程；**Handoffs** 把控制权交给另一个 agent。Manager 模式适合“一个负责人决定找人做什么，并综合结果”的场景。[4]
- Vercel AI SDK 的 ToolLoopAgent 路线也是同一思路：Lead 通过一个 task 工具委派，工具的 execute 里创建/调用另一个 `ToolLoopAgent`；子 agent 是 **fresh agent per call**，上下文隔离、工具受限、模型可按角色选择。[5]
- Claude Code 的 subagent 文档也明确：子 agent 从隔离的上下文窗口开始，看不到主对话历史，需要主 agent 写清 delegation message；并且子 agent 有 spawn 深度上限。[6]
- Claude Managed Agents 的 multiagent 配置里，orchestrator 直接拥有 `create_agent`、`send_to_agent`、`list_agents`，worker 有 `send_to_parent`，说明“由 Lead 动态创建 worker”在工程上是可落地的；同时平台用预算和 subagent 定义控制成本。[7]

### 2.2 直接结论

1. **Lead 是唯一的固定 Agent；子 Agent 是运行时创建的 Worker。** 不存在写死的角色类、角色 prompt 或固定名单。
2. 使用 **Manager-as-Tool**，不用 handoff：Lead 保持控制权和最终回复权。
3. **单写者**：同一时刻只允许一个 worker 持有写能力（改代码/改 schema）；其他 worker 只能读、分析、产出 artifact。
4. 默认 **串行、少 worker**：复杂新应用 2–3 个；小改动 1 个；问答 0 个。避免为多 Agent 而多 Agent。
5. Worker 上下文必须**隔离**，但任务 brief 和输入 artifact 必须**显式、足够**；不要依赖“它应该知道”。
6. 产物通过 **artifact / version** 交接，不靠多次转述；运行时记录 tasks/events，UI 才能讲清 Working Process。
7. 不因为用了多 Agent 就自动获得可靠性：要有明确的步骤上限、时间/ token 预算、错误回传和 trace。

## 3. 开源方案调研

### 3.1 Agent 运行时/框架

| 方案 | 栈 / License（截至 2026-12-26） | 动态 worker / Manager 支持 | 结论 |
|---|---|---|---|
| [Vercel AI SDK](https://github.com/vercel/ai) | TS，Apache-2.0，~28.7k stars；AI SDK 7.1 | `ToolLoopAgent`；官方/课程中的 task 工具可在 execute 里创建并调用另一个 `ToolLoopAgent`，fresh agent per call；模型、工具、权限可按角色选 | **主选运行时**：与 Next.js/Vercel 最匹配；DeepSeek 通过 provider；缺点是没有现成的跨调用持久化/复杂图编排，需要我们用 Postgres 和事件系统补齐 |
| [OpenAI Agents SDK (JS)](https://github.com/openai/openai-agents-js) | TS，MIT，~4.2k stars（Python 版 ~31.6k）；活跃 | Manager（agents as tools）/ Handoffs；运行时 Agent；Tracing、Guardrails、Sessions | 备选：最贴近 Manager-as-Tool 概念；但默认偏 OpenAI Responses API。DeepSeek 可通过 `OpenAIChatCompletionsModel` 接入，已有兼容性 issue（handoff、json_schema 等），必须 spike |
| [LangChain Deep Agents](https://github.com/langchain-ai/deepagents) | Python 核心 ~32.3k stars；JS 文档存在；MIT | Subagents、context quarantine、dynamic subagents、计划/文件工具 | 参考候选：概念接近；但自带文件系统/计划/中间件体系，对 6–8h 的应用生成产品偏重 |
| [Mastra](https://github.com/mastra-ai/mastra) | TS，Apache-2.0，~30.4k stars；活跃 | Supervisor/subagents、delegation hooks、memory、workflows、observability、evals；subagent 通常是预定义对象 | 适合长期产品；6–8h Demo 里概念和依赖偏多，不是第一选择 |
| [Inngest AgentKit](https://github.com/inngest/agent-kit) | TS，Apache-2.0，~982 stars；最近更新 2026-04 | Agents / Networks / Routers / State；运行时组合能力 | 可做运行时编排，但依赖 Inngest 体系、社区更小，不建议作为首个 Demo 的底座 |
| CrewAI / AutoGen / Agno / AgentScope / Google ADK | 多为 Python；CrewAI MIT，~62k；AutoGen 已归档；ADK Apache-2.0 | 角色/团队/AgentTool 等；动态能力不等价于运行时 Lead 创建任意 worker | 与本项目的 TS/Next.js 栈不匹配，或偏研究型/重型，不选 |
| Claude Agent SDK | 主要是 Claude 生态；MIT；~8.9k stars | Subagents；Claude Code 风格 | 我们的 Key 是 DeepSeek，且子 agent 定义通常预先配置；不选 |

### 3.2 Atoms/Bolt 类开源应用生成器

| 项目 | 栈 / License / 规模 | 与我们的匹配度 | 结论 |
|---|---|---|---|
| [Tinykit](https://github.com/tinykit-studio/tinykit) | Svelte + PocketBase，MIT，~541 stars，仍标注 early alpha | 最接近的开源 agentic app builder：AI 生成代码/表、实时数据库、时间旅行、部署、可接 DeepSeek | 适合做**参考**；但其技术栈（Svelte/PocketBase）和固定 Agent 方式不适合在 6–8h 内直接改造成我们的 Lead + 动态 worker，也不建议整仓 fork |
| [bolt.diy](https://github.com/stackblitz-labs/bolt.diy) | TypeScript，MIT，~20.2k stars | 浏览器内 WebContainers 生成全栈应用；没有我们要的 Lead 动态委派/平台内置 DB 组合 | 只参考 UI/流式体验；不作底座 |
| [Open Lovable](https://github.com/firecrawl/open-lovable) | TypeScript，MIT，~29.1k stars | 偏网站克隆/Lovable 复刻 | 与本次目标不完全匹配 |
| Atoms 复刻类仓库（如 OpenAtoms、openAtoms 等） | 多为个人/小规模项目，星标很少；常见固定 Mike/Emma/Bob/Alex 角色 | 不是官方项目，成熟度和维护状态不明 | **不建议作为底座或直接交卷**；可作界面/交互参考，避免拿同题作品充数 |

**选型结论（已确认）**：没有现成的开源项目能同时覆盖“Lead 运行时创建 worker + 生成应用自带 DB + 版本/回滚 + 发布 + DeepSeek/Next.js”。因此不整仓 fork；运行时采用 **Vercel AI SDK 7（ToolLoopAgent）**，在它之上实现动态 worker factory 和产品层。OpenAI Agents SDK 保留为备选；下一步用 spike 验证 DeepSeek + ToolLoopAgent + 动态 worker。

## 4. Agent 架构

```
用户请求
   │
   ▼
┌────────────── Lead Agent（唯一的固定 Agent，ToolLoopAgent） ──────────────┐
│  工具：get_project_state / read_artifact / spawn_worker / finish          │
│  - 判断是问答、简单修改还是需要多步工作                                   │
│  - 决定要不要创建 worker，创建几个、每个做什么、给什么能力/输入             │
│  - 不能写代码、不能改 schema、不能发布                                     │
└───────────────┬─────────────────────────────────────────────────────────┘
                │ spawn_worker(WorkerSpec)
                ▼
┌──────────── Worker Runtime（每个 worker 是 fresh ToolLoopAgent） ─────────┐
│  role_title / objective / instructions 由 Lead 生成                        │
│  capabilities 决定可用工具；worker 没有 spawn_worker 工具（深度 1）        │
│  tools：get_project_state / read_artifact / save_artifact /                │
│         commit_schema / write_app / query_app_data                         │
│  独立上下文；只看到 brief + 指定 artifacts + 当前项目状态                   │
│  返回：summary + artifact ids + version id（可选）                         │
└──────────────────────────────────────────────────────────────────────────┘
                │
                ▼
   Postgres：agent_runs / agent_tasks / agent_events / artifacts /
             projects / versions / messages；每个 app 一个 schema
```

### 4.1 运行中的对象

- **Lead**：固定的 Manager Agent；不直接改项目。
- **Worker（sub-agent）**：由 Lead 在运行时创建的一次性 agent，每次调用重新创建，执行完不保留对话。
- **WorkerSpec**：Lead 生成的结构化任务说明：
  ```ts
  {
    role_title: string;        // UI 展示用，由 Lead 生成
    objective: string;         // 一句话目标
    instructions: string;      // 任务/约束/边界/验收标准
    capabilities: Capability[];// 只能从固定能力目录中选择
    input_artifact_ids?: string[];
    include_current_app?: boolean;
    model_profile?: "fast" | "quality";
  }
  ```
- **Capability**：固定安全目录，而不是固定角色：
  - `read`：项目状态、当前 schema/version 摘要、读 artifact、必要时读当前 HTML；
  - `artifact`：写 PRD/架构/分析等 artifact；
  - `schema`：`commit_schema`，只增不改地修改 app 数据 schema；
  - `app`：`write_app`，校验 HTML 并创建新版本；
  - `data`：只读查询 app 数据（P1，可后置）。
- **Artifact**：Worker 的结构化产物，带 id；Lead 可以把 id 传给下一个 worker，不靠长对话转述。
- **Version**：应用代码快照；`write_app` 成功才产生。
- **Run / Task / Event**：一次用户请求、其中的每个 agent 任务、步骤/工具调用记录。

### 4.2 动态创建流程

1. Lead 收到用户请求，读取项目状态，判断意图（问答/修改/新建）。
2. Lead 决定 worker 数量与任务，调用 `spawn_worker(WorkerSpec)`。
3. Runtime 校验 spec：角色名/指令长度、capabilities 是否在目录、项目归属、预算；拒绝嵌套 spawn。
4. 用固定平台安全提示 + Lead 生成的 role/instructions + 项目状态 + 指定 artifacts 构造一个**新的** `ToolLoopAgent`。
5. Worker 在自己的上下文里运行工具循环；运行时把事件实时推给 UI；完成后返回 summary + artifact ids（`write_app` 则返回 version id）。
6. Lead 检查结果，可再创建 worker 或结束；必要时把错误/新约束写进下一条 brief。
7. 全部完成，Lead 输出最终回复；如产生了版本，则关联 Version card。

**不写死角色的含义**：运行时代码中没有 `Emma`、`Bob`、`Alex` 的类、prompt 或固定名单；只有 `WorkerSpec` 和 capability 目录。Lead 写什么 role 就是什么 role。但 **capability 目录和工具权限是固定的安全边界**，这不是角色写死。

### 4.3 单写者和并行策略（调研后的关键约束）

- `write_app`、`commit_schema` 属于写能力；**同一时间只允许一个 worker 拥有/使用写能力**。
- 默认串行：Lead 等一个 worker 结束再创建下一个；不允许两个 worker 同时写代码或改 schema。
- 历史设计：只读 worker 理论上可并行，P0 先不做；**当前已实现只读并行**（read/artifact/data 无项目锁，可在同一 step 并发；writer 仍串行）。
- Worker 不能创建 worker（最大深度 1）；后续如果加，必须有限制与审批。
- 这借鉴 Cognition 的结论：多 agent 只有在写操作单线程、其他 agent 主要贡献 intelligence 时才更稳；也契合 Anthropic 对 coding 任务共享上下文的警告。

### 4.4 上下文与记忆

- **Lead 上下文**：用户请求、项目摘要（当前 schema/version/plan）、可用 capability 目录、已有 artifact 摘要、历史 worker 结果、预算。Lead 不拿全部 worker 的内部工具日志。
- **Worker 上下文（隔离）**：平台安全系统提示、Lead 写的 brief、当前项目状态、Lead 明确指定的 artifacts；不再附加完整聊天记录。
- 这是刻意的：Claude Code/Anthropic 的 subagent 上下文隔离能避免主上下文爆炸，也逼 Lead 写清交接信息。
- 不引入向量库/RAG。应用状态和 artifacts 是结构化数据，DeepSeek 1M context 足够；RAG 只会增加复杂度。
- 持久化到 Postgres：`agent_runs`、`agent_tasks`、`agent_events`、`artifacts`、`projects`、`versions`、`messages`；生成的 app 数据在各自的 `app_<id>` schema。所有事件流同时推给 UI，并可按需回放。

### 4.5 示例：Lead 如何决定 worker

| 用户请求 | 可能的 Lead 决策（不是固定流程） |
|---|---|
| “做一个团队投票工具，数据要保存” | 创建 2–3 个 worker：需求/数据设计 worker（read + artifact）、实现 worker（read + app + 可选 schema）；把前者的 artifact 作为后者的输入 |
| “把按钮改成绿色” | 只创建一个实现 worker（read + app），brief 里要求保持其他内容不变 |
| “这个应用的投票数据是怎么存的？” | Lead 用项目状态直接回答；或创建一个只读 worker |
| “帮我分析一下投票结果” | Lead 创建只读数据 worker（read + data，P1）并返回报告 |
| “数据库加一个截止时间字段” | Lead 先创建 schema worker（read + schema），再把生效 schema 传给实现 worker（read + app） |

Lead 的任务复杂度判断、worker 数量和角色命名都是模型决策；P0 用提示词和预算防止过度委派。一个“小改动”只应产生 1 个 worker，一个复杂新应用才产生多步 worker。

### 4.6 Worker 工具与能力边界

| 能力 | 工具/作用 | 约束 |
|---|---|---|
| read | 读项目状态、schema/version 摘要、artifact、当前 HTML | 只读；按 Lead 指定的范围 |
| artifact | 写 PRD/架构/分析 artifact | 不改代码/schema |
| schema | `commit_schema` | 只增不改（不删表/列、不改已有类型）；校验标识符；事务执行 |
| app | `write_app` | 校验 HTML 完整性和基本结构；保存新 version；单写者 |
| data | `query_app_data` | 只读；P1 |

- Lead 的工具只有：`get_project_state`、`read_artifact`、`spawn_worker`、`finish`；**没有写工具**。
- Worker 的工具由 capabilities 精确派生；**没有 `spawn_worker`**。
- Worker 不能发布、不能读取系统密钥、不能使用 shell/任意网络/任意 SQL；生成应用仍运行在 sandbox iframe 中，通过受控数据 API 访问自己的 schema。
- 没有 AI QA；`write_app`/`commit_schema` 只做确定性校验。

### 4.7 运行控制

- P0：Lead 最多创建 4 个 worker；普通请求通常 1–3 个；每个 worker 最多 6 步；整体 run 预算 ≤ 240s，Vercel 函数 `maxDuration = 300`。
- 模型：DeepSeek；Lead 和写代码 worker 用 `deepseek-v4-pro`，只读分析/规划 worker 可用 `deepseek-flash`；都可配置。
- 失败：工具错误回传给当前 worker，让它自行修正；若仍失败，worker 返回失败摘要，Lead 决定重试/换任务/结束；不保存半成品 version。
- 每个 run 保存 trace、各任务结果和 token/耗时（P1 可加成本汇总）。

### 4.8 UI 对齐 Atoms（但 roster 是动态的）

- Markdown 渲染：执行过程、最终回复、工作流详情共用 `MarkdownLite`，支持 GFM 表格（宽表横向滚动）、分隔线、引用块、链接、代码块、1–6 级标题；不再把表格/分隔线显示为原文。
- 当前 UI（2026-12-27 时间线版；工作流画布已支持并发拓扑）：工作流画布按 worker 事件区间分组，重叠 worker 并排同一层（边仍标「创建」），串行 worker 仍单列链；聊天时间线纵向排列，保留 `并行` 小标签；画布末尾新增「结束」节点（并行汇合 / 串行收尾 / 直接回答），显示成败、耗时与最终版本或最终回复。对话区显示 **Milo** 和每个被创建的 worker；最新一轮由用户消息、可折叠的「查看/收起执行过程」、Milo 白底对话框（内嵌版本卡）组成。默认折叠；展开后只有内容区缩进，按真实事件顺序交替展示 Milo（自然语言旁白 + 工具动作）与 worker（名字与正文对齐；目标、执行过程、总结；完成后回到 Milo）；0 worker run 显示 Milo 直接回答；Milo 自己写入时显示 Milo 直接修改并回复。状态为名字后的红/橙/绿点；不使用 worker 卡片、tabs、capability 列表或「串行」文字。
- 过程旁白（2026-12-27）：Lead 的 `onLanguageModelCallEnd` 在工具执行前捕获含工具调用的中间文本为 `lead_note`；prompt 要求每次工具调用前用一句自然语言说明在做什么/为什么，读取状态后先说一句再委派；不新增工具、不展示隐藏 CoT；旧 run 不会补旁白。真实编辑 run 验证 4 条旁白与 2 次委派按顺序显示。
- 结果以现有版本卡内嵌在 Milo 对话框内；只显示该 run 的最高版本；支持 Preview、版本历史、回滚、发布。
- 右侧仍是 Preview / Code / Data / Versions / Workflow；工作流画布仍按 Milo → worker 1 → worker 2 串行链展示。
- 历史设计（已被当前 UI 取代）：早期 Chat 中显示 Lead 和每个 worker 的身份标签，worker 发言带 Working Process/活动卡片（步骤、工具调用），聊天区拆分 Lead 编排 + worker lane。
- P0 不做 Plan card 的 Approve/Decline、Queue、@mention、Team Mode 开关、模型选择；这些是 P1。**没有固定角色名单**，因此 @mention 固定职业也没意义；未来可以做对动态 worker 的引用。
- 这是对 Atoms Team Mode 的有意改写：保留“Lead 协调、任务简报、版本卡片、执行过程”的交互语义，把固定专家名单改成运行时 worker roster；用户可见名称为 Milo。

### 4.9 与平台功能的衔接

- Lead/worker runtime 只负责规划与生成；应用 schema/数据 API/SDK/版本/发布仍是之前的平台层。
- `commit_schema` 由带 schema 能力的 worker 调用；`write_app` 由带 app 能力的 worker 调用；版本创建后才更新 current version。
- 发布是用户动作，不是 worker 能力；遵循“发布当前版本，之后改动再 Update”。
- 无登录：匿名浏览器 ID；生成的应用数据共享；不引入账号系统。
- 不实现 AI 自检：没有 reviewer/QA worker，也没有自动修复循环；只保留构建/结构校验。

## 5. 6–8h 范围、验收与风险

### 5.1 P0（必做）

- Lead（ToolLoopAgent）+ 动态 worker factory；WorkerSpec；capability 目录（read/artifact/schema/app）。
- 单写者、串行、深度 1、预算限制；任务/事件/artifact 持久化。
- Worker 隔离上下文 + Lead 显式 context/artifact 传递。
- UI：动态 worker roster、身份、任务 brief、活动卡、Version card。
- 平台：生成应用、预览、迭代、per-app Postgres schema、版本历史/回滚、发布、无登录。
- 真实 DeepSeek 调用 + 3 类 prompt 的 smoke test。
- **不做**：QA/自检、Plan 卡片、Queue、Team Mode 开关、@mention、并行写、Iris/Sarah/Adrian、Sync database、Import/Export、Issue Report、多输出类型。

### 5.2 P1（有余力）

- `data` 能力与只读数据 worker；
- 只读 worker 并行；
- worker 复用/持久 worker profile；
- Plan 卡片 Approve/Decline、Queue、Stop；
- 模型选择/power 模式；
- 更完整的 artifact 查看/回放。

### 5.3 验收

1. 同一套流程在“新应用 / 小改动 / 问答”三种请求下产生不同数量的 worker，而不是固定序列。
2. 任意 worker 的 role/instructions 由 Lead 生成；代码里没有固定角色名单。
3. 只含 read 的 worker 无法调用写工具；worker 无法创建 worker；写工具同一时刻只有一个。
4. Worker 的 artifact 能被 Lead 取回、传给下一个 worker；version 只由 `write_app` 产生。
5. 刷新后 run/task/event/artifact/version 仍在；应用数据在 `app_<id>` schema 中持久化；发布后无痕窗口可访问。
6. 至少 5 个 prompt 的真实调用通过：2 个新应用、2 个修改、1 个问答；记录延迟/token/失败。
7. 没有 AI QA/自动修复 agent；没有登录。

### 5.4 风险与先验证的事

- **最大风险：框架与 DeepSeek 的工具调用/流式兼容性**。先做 30–60 分钟 spike：AI SDK `ToolLoopAgent` + Lead 的 `spawn_worker` 工具 + 1 个 worker + DeepSeek，验证工具调用、嵌套 worker、流式事件、耗时。
- 若 AI SDK 不满足：切 OpenAI Agents SDK（`OpenAIChatCompletionsModel`，需验证 DeepSeek）；再不行退回自建最小 loop。
- 多 agent 可能过度 spawn / 延迟过高；用 Lead prompt、worker 数上限和 240s 预算控制。
- no QA → 生成质量波动；用确定性结构校验 + 手动 smoke test + 小规模评估集缓解；不要伪装成“自动测试”。
- 6–8h 非常紧：按 P0 先做通，任何额外交互都进 P1；如果还超时，先合并 worker（例如 Lead 直接创建一个完成 schema+app 的 builder worker），再砍 UI 细节。不要砍单写者和 capability 边界。
- 需要用户提供 DeepSeek Key；Vercel/Neon 账号用于最终部署。

### 5.5 下一步

1. 运行时已确认：**Vercel AI SDK + ToolLoopAgent**；OpenAI Agents SDK 作为备选。
2. Spike 已通过（见 5.6）；DeepSeek Key 已在本地 `.env` 中配置（不提交）。
3. 下一步按 P0 开始实现：先写 Lead/worker runtime 和平台最小闭环，再加 UI。
4. 实现尚未开始；代码仍停在 Next.js 空骨架。

### 5.6 Spike 结果（2026-12-26）

- 运行 `scripts/spike.mjs`：Lead 用 `deepseek-v4-pro`，worker 用 `deepseek-v4-flash`，thinking 关闭；通过 direct `@ai-sdk/deepseek` provider 接入。
- Lead 调用 `spawn_worker` **一次**；worker 在工具执行中新建 fresh `ToolLoopAgent`，调用 `save_artifact`，返回 summary + artifact。
- Lead 最终输出：2 个 step、`spawnedWorker=true`、`stoppedBy=model`、总耗时 36.7s。
- Lead usage：input 7,702（其中 cache read 1,024）、output 789、total 8,491。Worker 单独的 usage 尚未单独打印。
- 通过验证：DeepSeek 直连、ToolLoopAgent 工具循环、自定义 `spawn_worker`、嵌套 worker、artifact 交接、模型最终总结。
- 未验证：实际 app 代码生成、`write_app`/`commit_schema`、version/公开发布、UI 与流式输出（这些尚未实现）。
- 重要发现：spike 没有给 worker 平台约束，它自行设计了 `User/Team/TeamMember`、复合 FK、唯一约束等；真实实现必须在系统提示中硬约束（无登录/团队/鉴权、仅允许平台支持的简单表/字段类型、无 FK），否则生成的 schema 会超出能力目录。Lead 的最终回答也偏长，UI 需要做好内容折叠/格式。
- 成本：未单独跑账单；按 token 量级判断很低（一次几十秒、几千 token），仍会设置额度与次数限制。

### 5.7 完整应用生成 spike 结果（2026-12-26）

- 运行 `scripts/spike-app.mjs`（Lead / worker 都用 `deepseek-v4-pro`，thinking 关闭）：
  - Lead 创建 1 个 worker：roleTitle `Team Polling App Builder`，capabilities `read/schema/app`；Lead 2 steps，只调用 `spawn_worker` 一次。
  - worker 4 steps，调用 `get_project_state → commit_schema → write_app`；schema 只有 `polls(question text, options text, votes text, total_votes integer)`，无 user/team/FK；生成 1 个 version，18,927 bytes。
  - 总计 78.3s；Lead 3,416 tokens，worker 18,101 tokens。
  - 产物：`spikes/team-polls-raw.html`、`spikes/team-polls-preview.html`；截图在 `spikes/screenshots/`。
- 用 mock `window.Molecule.db`（localStorage）实际运行验证：列表加载、创建 poll（2 个选项）、投票、显示结果、刷新后新 poll 与票数仍在。mock 只用于预览，不是真实平台数据 API。
- 发现的问题（进入 P0 前处理）：
  1. Lead final summary 声称 "one vote per poll"，但实际代码没有 voter identity，也没有 one-vote 限制；`voted` 变量是死代码，可以重复投票。这是 **summary 过度承诺**，不是用户 prompt 的要求。
  2. `options` / `votes` 以 JSON 字符串存在 `polls` 行内；`update` 覆盖整个数组，并发投票可能丢更新。若做团队共享投票，最好拆 `votes` 表或给 SDK 提供原子计数能力（仍可保持 no-FK 的简单模型）。
  3. `write_app` 目前仍是正则 + 长度校验，没有 HTML parser / JS AST；正式实现必须补上 5.4 计划中的硬校验。
  4. 生成的 app 符合“单文件、无外链、不用浏览器存储、通过 Molecule.db”的约束；但实际使用需要宿主注入 SDK 和真实数据 API。
- P0 产品决定：one-vote 是否要做？如果要，建议 **匿名浏览器 ID**（不需要登录，由宿主注入），而不是登录/账号。这个决定会影响 votes 数据模型和 SDK 设计。

## 6. 参考

- Atoms 帮助中心：[Working with Agents](https://help.atoms.dev/en/articles/12129548-working-with-agents)、[Project Chat](https://help.atoms.dev/en/articles/12129550-project-chat)、[Input Chat](https://help.atoms.dev/en/articles/12129552-input-chat)、[Project History](https://help.atoms.dev/en/articles/12129557-project-history)、[Choose an LLM](https://help.atoms.dev/en/articles/12129549-choose-an-llm)
- Anthropic：[How we built our multi-agent research system](https://www.anthropic.com/research/multi-agent-research-system)、[Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)、[Evidence from scaling agents](https://www.anthropic.com/institute/scaling-agents)
- Cognition：[Don't Build Multi-Agents](https://cognition.com/blog/dont-build-multi-agents)、[Multi-Agents: What's Actually Working](https://cognition.com/blog/multi-agents-working)
- OpenAI Agents SDK：[Agent orchestration](https://openai.github.io/openai-agents-js/guides/multi-agent)、[Models](https://openai.github.io/openai-agents-js/guides/models)、[JS issue #42 (DeepSeek compatibility discussion)](https://github.com/openai/openai-agents-js/issues/42)
- Vercel：[AI SDK](https://vercel.com/docs/ai-sdk)、[AI SDK Academy: ToolLoopAgent / Subagent Delegation](https://vercel.com/academy/llms-full.txt)、[AI SDK KB: long-running agents](https://vercel.com/kb/guide/startups-on-vercel-ai-sdk)
- Claude：[Create custom subagents](https://code.claude.com/docs/en/sub-agents)、[Orchestrator pattern (Managed Agents)](https://platform.claude.com/cookbook/managed-agents-cma-plan-big-execute-small)
- 开源：[Vercel AI SDK](https://github.com/vercel/ai)、[OpenAI Agents SDK JS](https://github.com/openai/openai-agents-js)、[Deep Agents](https://github.com/langchain-ai/deepagents)、[Mastra](https://github.com/mastra-ai/mastra)、[Inngest AgentKit](https://github.com/inngest/agent-kit)、[Tinykit](https://github.com/tinykit-studio/tinykit)、[bolt.diy](https://github.com/stackblitz-labs/bolt.diy)、[Open Lovable](https://github.com/firecrawl/open-lovable)

[1] Anthropic, *How we built our multi-agent research system*.
[2] Anthropic, *Building effective agents*.
[3] Cognition, *Multi-Agents: What's Actually Working* (2026-04-22).
[4] OpenAI Agents SDK, *Agent orchestration* / *A Practical Guide to Building Agents*.
[5] Vercel AI SDK, *AI SDK* / *ToolLoopAgent & Subagent Delegation*.
[6] Claude Code, *Create custom subagents*.
[7] Claude Cookbook, *Orchestrator pattern: big models for planning, small models for execution*.
