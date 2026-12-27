# Milo — Atoms Demo 笔试提交文档 — Sam

> **在线 Demo**：https://milo-production-953e7645.up.railway.app/  
> **验收示例（已发布）**：https://milo-production-953e7645.up.railway.app/p/prj_25b42e43-2417-4c8d-8d3a-c14f1a70f318  
> **GitHub（public）**：https://github.com/Sammmmmmmy/milo  
> 日期：2026-12-27

---

## 摘要

Milo 是一个面向 Web 应用生成的 Multi-Agent 系统。系统以固定主对话 Agent（Milo）为控制核心，允许其在运行时直接修改现有应用、调整数据模型、查询应用数据，或在任务规模较大、需要上下文隔离或独立专项能力时创建动态 worker。生成物为单文件 HTML 应用，数据存储于独立 Postgres schema，具备版本历史、回滚、发布与公开访问能力。

本项目重点说明三类问题的设计取舍：**主对话与 worker 的职责边界**、**生成应用的安全与数据一致性**、**执行过程与工作流拓扑的真实性表达**。

---

## 1. 项目概述

### 1.1 产品定位

Milo 将“描述需求 → 生成可运行应用 → 持续迭代 → 发布上线”的完整链路置于同一工作台内，目标不是生成静态原型，而是生成具备真实数据读写和版本演进的 Web 应用。

- **用户输入**：自然语言需求、对话上下文、可选图片附件。
- **系统执行**：Milo 判断直接回答、直接修改或委派 worker；写入通过确定性校验后生成版本。
- **用户产出**：可用应用、版本历史、回滚能力、公开访问链接。

### 1.2 核心流程

```text
描述需求
  → Milo 判断：直接回答 / 直接修改 / 委派 worker
  → 生成应用与数据模型
  → 预览 / 版本历史 / 回滚 / 发布
  → /p/<projectId> 公开访问
```

已验证的应用类型包括：团队投票、阅读清单、待办清单、书签清单、私人电影节网站等；覆盖创建、投票、筛选、评分、删除、持久化、每浏览器一票等真实交互。

---

## 2. 在线体验与验收建议

1. 打开在线 Demo 首页，新建一个应用（例如：“团队投票应用：创建投票、添加选项、投票并查看结果”），等待生成完成。
2. 展开“执行过程”，查看 Milo 的过程旁白、工具动作、直接修改或委派 worker；在“工作流”查看拓扑（并行同层、串行链、结束节点）。
3. 发起一条局部修改（例如：“把标题改为……并将按钮文案改为……”），观察 Milo 直接修改；再发起一条涉及新表或较大构建的需求，观察委派 worker。
4. 在构建台发布当前版本，打开 `/p/<projectId>` 公开链接，验证匿名访问、数据持久化与刷新后保留。
5. 可直接查看线上验收示例：**[阅读清单 · 已发布公开页](https://milo-production-953e7645.up.railway.app/p/prj_25b42e43-2417-4c8d-8d3a-c14f1a70f318)**。该应用由线上新建项目经“委派阅读清单应用构建者 → 建表 → 写入 v1 → 发布”生成；公开页已验证添加书籍与刷新后数据保留。
6. 线上已有历史测试项目；建议评审时新建项目，以完整观察最新能力（过程旁白、直接编辑、并行只读 worker、工作流结束节点等）。

---

## 3. 实现思路与关键取舍

### 3.1 系统架构

- **Next.js 16 App Router + React 19 + TypeScript**：首页、构建台、公开页与 API 位于同一应用。
- **Vercel AI SDK 7 `ToolLoopAgent` + DeepSeek**：Milo 与每个 worker 均为独立 `ToolLoopAgent`。
- **Postgres（Neon）**：平台表 + 每个生成应用独立的 `app_<projectId>` schema。
- **React Flow**：工作流标签页回放运行拓扑与节点详情。

```text
Browser
  ├─ 构建台：Milo 对话 / 执行过程 / 预览 / 代码 / 数据 / 版本 / 工作流
  ├─ 生成应用 iframe（sandbox="allow-scripts"）
  │     └─ window.Molecule.db / visitorId ── postMessage ──► Data API ──► Postgres
  └─ 公开页 /p/<projectId>（已发布版本，同一套 SDK）

Next.js
  ├─ Milo（主对话）：read_project_state / read_artifact / read_current_app
  │                   save_artifact / commit_schema / write_app / query_app_data / spawn_worker
  ├─ Worker（每次新建，最小权限）：read / artifact / schema / app / data
  ├─ Data API（参数化 SQL、schema 校验）
  └─ 版本 / 发布 / 回滚

Postgres
  ├─ 平台表：projects / messages / versions / agent_runs / agent_tasks / agent_events / artifacts
  └─ 应用 schema：polls / options / votes 等
```

### 3.2 Agent 协作模型：主对话 + 受限专家 worker

系统参考 Claude Code 的 **main conversation + subagents** 模式：主对话拥有完整工具并可独立完成任务；worker 是带工具白名单、独立上下文和明确职责划分的专家，用于上下文隔离、长输出、独立调查与专项构建，而非弥补主对话能力缺失。

**Milo 工具集（8 个）**

`read_project_state` / `read_artifact` / `read_current_app` / `save_artifact` / `commit_schema` / `write_app` / `query_app_data` / `spawn_worker`

**Worker 工具集（按 capabilities 派生，7 个）**

| capability | 工具 |
|---|---|
| `read` | `read_project_state`、`read_artifact`、`read_current_app` |
| `artifact` | `save_artifact` |
| `schema` | `commit_schema` |
| `app` | `write_app` |
| `data` | `query_app_data` |

约束与机制：

- Worker 永不包含 `spawn_worker`，嵌套深度固定为 1；每次运行最多 3 个 active worker。
- Worker 使用独立上下文：仅获得能力对应的工具、任务说明、项目状态及显式传入的 artifact，不继承完整聊天记录。
- Worker 的 `roleTitle`、`objective`、`instructions`、`capabilities`、`reason`、`modelProfile` 均由 Milo 在运行时生成；代码中不存在固定角色名单。
- 工具白名单有唯一来源 `src/lib/agent/tool-registry.ts`：worker 工具集、Milo 工具集、prompt 工具清单与 UI 标签均由 registry 派生；`pnpm test:allowlist` 断言 read=3、read+app=4、全能力=7、worker 无 `spawn_worker`、Milo 8 个工具。

**直接执行与任务委派**（prompt 决策表，而非独立路由分类器）

| 场景 | 处理方式 | 设计依据 |
|---|---|---|
| 问答、解释、建议、确认 | Milo 直接回答 | 不改变应用状态 |
| 局部小改（文案、标题、样式、间距、小布局、小缺陷）、简单 schema 增量 | Milo 直接：`read_current_app → [commit_schema] → write_app` | 延迟低；上下文已在主对话中，避免不必要的 worker 开销 |
| 大多数新应用 | 默认委派 builder worker | 独立上下文与专注 brief 有助于提升生成质量 |
| 较大改造、重构、多区块构建、多步实现 | 委派 worker | 任务规模大，适合独立上下文 |
| 深度代码审查、研究、长输出、需产出 artifact | 委派 worker（read/artifact） | 上下文隔离；仅回传摘要与 artifact |
| 多个独立只读调查 | 同一 step 发起 2–3 个只读 worker，并行执行 | 只读任务可安全并发 |
| 多个独立写工作流 | 串行 worker | 写者单写者，避免冲突 |
| 请求意图不明确（问题或修改） | 先澄清再执行 | 避免误判需求方向 |

**写入流水线与并发控制**

- Milo 与 worker 共用 `commit_schema`、`write_app`、`save_artifact` 的底层实现，统一执行校验、版本创建、单写者锁和事件记录；主对话直接写入同样受校验约束。
- 只读 worker（`read / artifact / data`，无 `app / schema`）不获取项目锁，可在同一 step 并发；writer worker（`app / schema`）与 Milo 的写入均通过项目锁串行。
- 委派时由 Milo 提供一句 `reason`，显示于时间线“委派给 X — 原因”。
- 每次工具调用前，Milo 以自然语言说明操作目的；运行环境在工具执行前捕获模型中间文本（`lead_note`）并写入时间线。该内容为面向用户的过程说明，不包含隐藏思维链。

### 3.3 应用生成与数据层

- 生成物为单个自包含 HTML 文件（CSS/JS 内联、无外部资源），运行于 `sandbox="allow-scripts"` iframe；无 same-origin、cookies、localStorage 或任意网络访问能力。
- 应用通过注入的 `window.Molecule.db` 读写自有 Postgres schema；`window.Molecule.visitorId` 为宿主生成的随机浏览器标识，用于“每浏览器一票”等场景，不作为登录或鉴权机制。
- 宿主页面通过 `postMessage` 将 SDK 调用桥接至服务端 Data API；Data API 执行 schema 校验与参数化 SQL。
- `write_app` 使用 `parse5` + `acorn` 执行确定性校验：HTML 结构、JS 语法、禁用 API、外链资源、持久化 SDK 使用；校验失败返回结构化错误且不创建版本，模型可据此修复并重试。
- `commit_schema` 仅允许增量修改，最多 4 张表、每表 8 列，不支持外键、删除、重命名或类型变更。

### 3.4 版本、发布与回滚

- 每次成功 `write_app` 创建一个 version，`current_version_id` 指向当前版本。
- 回滚仅修改 `current_version_id`，只回滚应用代码，不回滚 schema 与数据。
- 发布由用户显式触发，`published_version_id` 指向当前版本；`/p/<projectId>` 仅展示已发布版本，与构建台共享同一份应用数据。
- 版本历史、预览、回滚与发布均在构建台完成，公开页无需登录。

### 3.5 执行过程与工作流可视化

**对话区**

- 最新一轮对话按“用户消息 → Milo 回复”组织；顶部 `Milo` 标识下方为可折叠的“查看/收起执行过程”，默认折叠，仅展示 Milo 回复与内嵌版本卡。
- 展开后按真实事件顺序交替展示：Milo（过程旁白 + 工具动作）→ worker（角色、目标、执行过程、总结）→ Milo 返回 → 下一个 worker → 结束。
- Milo 直接写入时结束项显示“直接修改并回复”；纯问答显示“直接回答”；存在 worker 时显示“汇总并回复”。
- 执行过程区最大高度 420px，超出后区内滚动，未滚动到底时底部显示淡出渐变；版本卡与 worker 总结完整展示 Markdown，宽表支持横向滚动。

**工作流画布**

- 节点由实际任务构成：Milo、每个实际 worker、结束节点；无 worker 的运行仅包含 Milo → 结束。
- 并行与串行关系由事件区间推导：`worker_started` 后、尚未 `worker_finished` 即启动的 worker 归入同一组，并排置于同一层；不重叠者进入下一层，构成串行链。
- Milo → 每个 worker 的边标注“创建”；串行组之间标注“串行”；最后组全部 worker 汇入“结束”（直接回答时为 Milo → 结束），边标注“完成”，失败时标注“失败”。
- 结束卡展示状态、耗时、最终版本或最终回复；运行中显示等待完成；点击结束卡可查看 Lead 详情。
- 自动跟随始终选择最新一次运行（包括无 worker 的直接修改/问答）；手动选择某次运行会固定视图，选回“自动跟随最新”或新运行到达时恢复跟随。
- 画布表达的是**执行拓扑**（启动顺序、并行关系、串行依赖与结束），不严格等价于“谁创建谁”的父子图；该边界属于有意取舍，详见 §4.2。

### 3.6 错误处理

- 启动前，chat API 校验 JSON、消息/图片数量与大小、图片格式、消息长度与项目存在性，返回 400/404/500。
- 工具错误以 `{ ok: false, errors }` 返回模型，由模型在本次运行内修复；不创建半成品版本。
- Worker 失败（具备 app 能力但未成功 `write_app`、运行异常、worker 上限、artifact 不存在等）会反馈给 Milo；失败 worker 保留任务记录与错误；prompt 允许 Milo 带具体反馈重试一次。
- 运行失败时写入 `agent_runs.status='failed'` 与 `error`，通过 SSE 发送 `run_failed`，前端显示失败状态与真实错误；用户消息保留，但不生成伪造的 assistant 回复。
- 当前未实现重试/取消按钮；错误信息未做分类与面向用户的翻译；`worker_tool` 仅记录工具名，未记录工具级失败明细。

### 3.7 关键设计取舍

| 取舍 | 原因 |
|---|---|
| 主对话 + 受限专家 worker | 参考 Claude Code：主对话具备完整 builder 能力，小改直接完成；worker 用于上下文隔离、长输出、独立工作流与专项 brief；两端共用校验、版本与锁 |
| 不做登录 / 多用户 | 需求明确无需注册；采用单用户 Demo 假设；`visitorId` 仅用于每浏览器一票，不作为鉴权 |
| 写者串行、只读并行 | 应用与 schema 仅有一份，并行写需要锁、合并与冲突回滚；只读调查可安全并发；writer 保持单写者串行 |
| 单文件 HTML，不做文件 bundle | 生成、预览、版本、公开页、沙箱与回滚链路更简单可靠；Code 视图仅为虚拟拆分 |
| schema 只增不改 | 避免破坏生成应用的数据结构；4 表 / 8 列覆盖常见小应用 |
| 不做 AI 自检 | 以确定的 parse5 / acorn / schema / SDK 校验替代 reviewer Agent；不保证功能完全正确，也不自动修复 |
| 回滚只回代码 | 数据为真实用户数据，不能随代码回滚；需用户重新发布 |
| 保留 `window.Molecule.*` SDK 标识符 | 产品更名为 Milo，但运行时 SDK 标识符兼容历史生成应用；产品 UI、prompt 与文档统一为 Milo |
| 部署从 Vercel 改为 Railway + Neon | Vercel 注册的 +86 短信验证不可用；Railway + Neon 满足无信用卡演示条件 |

---

## 4. 当前完成程度

### 4.1 已完成

- **在线 Demo、公开仓库与部署**：Railway + Neon 部署；首页 200、`/api/health` 200、`/api/projects` 200；线上真实生成运行成功。
- **真实交互与数据持久化**：生成应用支持创建投票、投票、筛选、评分、删除等；数据经 `window.Molecule.db` 写入 Postgres，刷新或更换浏览器后保留。
- **完整基本流程**：描述需求 → Milo 判断直接修改或委派 → 生成应用与 schema → 预览 → 对话迭代 → 版本历史 → 回滚 → 发布 → `/p/<projectId>` 公开访问。
- **主对话 + 受限专家 worker**：Milo 可直接修改标题/样式/小缺陷/简单 schema、查询数据、写入 artifact，也可委派 builder/审查 worker；worker 不能创建 worker；最多 3 个 active worker。
- **只读并行 + 写者串行**：两个只读审查 worker 可同时启动并分别完成；writer 与 Milo 写入通过项目锁串行。
- **真实时间线与过程旁白**：Milo 在读取、写入、委派前后输出自然语言说明；worker 目标/执行/总结完整展示；历史运行可回放但无旁白。
- **工作流拓扑**：并行同层、串行链、结束节点、运行中/失败状态、自动跟随最新运行；支持手动选择历史运行回放。
- **工具白名单单一来源与测试**：`pnpm test:allowlist` 通过；Milo 8 个工具、worker 7 个工具，worker 永不包含 `spawn_worker`。
- **语言一致性**：Milo 旁白/最终回复、worker 角色/目标/指令/artifact/总结、版本摘要、应用 UI 文案均跟随当前语言；技术标识符保留英文。
- **Markdown 渲染**：支持表格、分隔线、引用、链接、1–6 级标题、代码块、行内 code/bold；宽表支持横向滚动。
- **其他能力**：图片对话与多模态、中英文界面、虚拟 Code 视图、Data 面板、工作流无限画布、响应式小屏适配。

### 4.2 未实现项与已知限制

- **自动化测试不足**：目前依赖 `pnpm build`、`tsc --noEmit`、白名单测试与手动/脚本验证；`pnpm lint` 存在既有错误，不阻塞构建，但工程整洁度不足。
- **无重试 / 取消机制**：运行失败后需重新发起；长任务无法取消；错误信息未做分类与用户友好化。
- **无多用户、权限、限流与成本上限**：任何获取构建台地址的用户均可触发模型调用和修改项目；公开部署前建议增加访问控制与配额。
- **并行写未实现**：只读可并行；writer 仍串行，无乐观锁、分支合并与冲突回滚。
- **直接执行与委派的边界依赖模型判断**：由 prompt 决策表与模型判断共同决定，worker 数量与拆分不完全确定；“意图不明确时先澄清”目前为 prompt 约束，未强制。
- **工作流为执行拓扑，非严格创建拓扑**：串行运行的后续边表示“前一组完成后开始”，并非 Milo → 每个 worker 的父子边；并行组按事件区间重叠推导；实时并行组变化时已有节点位置可能不重新居中。
- **历史运行无过程旁白**：`lead_note` 仅对新运行生效；历史运行只回放动作、worker 与最终回复。
- **生成应用约束**：单文件 HTML、无外部网络/资源、schema 只增、最多 4 表/8 列、无外键、无 AI QA；嵌套列表层级暂不支持（渲染为同级列表），不支持图片、原始 HTML、task list。
- **线上数据**：本地演示数据未迁移；线上现有项目为历史测试项目，完整能力建议通过新建运行验证。

---

## 5. 验证记录

| 验证项 | 结果 |
|---|---|
| 构建与类型检查 | `pnpm build`、`tsc --noEmit` 通过 |
| 工具白名单测试 | `pnpm test:allowlist` 通过：worker 7、Milo 8；read=3、read+app=4、全能力=7；worker 无 `spawn_worker` |
| Milo 直接修改 | 修改标题/副标题：`read_current_app → write_app`，无 worker，生成 v3 |
| Milo 直接改 schema | 新增 `rating` 字段：`read_project_state → read_current_app → commit_schema → write_app`，无 worker，生成 v4 |
| 委派 worker | 新建待办应用：委派“待办应用构建员”，worker `commit_schema → write_app`，生成 v1 |
| 数据问答 | 询问书目/已读数量：Milo 直接 `query_app_data`，无 worker，直接回答 |
| 只读并行 | 两个只读审查 worker 于 11.12s 同时启动，33.48s / 39.23s 分别结束；时间线标记 `并行`，委派 reason 对应正确 |
| 工作流拓扑 | 并行运行：4 节点 4 边（创建×2、完成×2），结束卡“结束 · 成功 · 45.5s · 最终回复”；Team Polls v8 串行：4 节点 3 边（创建/串行/完成），结束卡“最终版本 v8”；直接运行自动跟随显示 Milo → 结束（3.7s） |
| Markdown 渲染 | 并行审查运行中执行过程 2 个表格 + 1 条分隔线、最终回复 2 个表格；无原始 `| --- |`；宽表外层 `overflow-x: auto` 可横向滚动 |
| 语言一致性 | Milo 旁白、worker 角色/目标/指令/总结、版本摘要均为中文；技术标识符保留英文 |
| 线上端到端验收 | 新建“阅读清单”：Milo `read_project_state` → 委派“阅读清单应用构建者”（含 reason）→ worker 建表并写入 v1 → 发布；公开页可访问；添加《三体》后刷新数据保留；无页面错误 |
| 线上状态 | 首页 200、`/api/health` 返回 `{"ok":true,...}`、`/api/projects` 200；验收示例公开页 200；Railway Node 22.24.0；GitHub public |

---

## 6. 未来优化和优先级

### P1：可靠性与体验

1. **失败重试、取消与流式输出**：运行失败后可重试，长任务可停止，最终回复支持 token 级流式输出。
2. **错误分类与可观测性**：区分模型、校验、数据库与超时错误；记录工具级失败事件；在运行面板展示耗时、token 与失败率。
3. **自动化测试与 CI**：使用 Playwright/Puppeteer 覆盖新建、修改、发布、回滚、公开页、并行/串行及错误态。
4. **访问与成本控制**：构建台访问口令或限流、模型调用配额与成本展示。
5. **体验打磨**：移动端专项适配；工作流实时并行组重新居中；并行写与冲突处理。

### P2：进一步扩展

1. **并行写与冲突处理**：只读并行已支持；并行写仍需乐观锁、分支、合并与冲突回滚机制。
2. **多用户、工作区与权限**：登录、团队、项目归属；当前明确采用单用户、无登录假设。
3. **生成应用独立部署与导出**：导出多文件、Git 仓库、独立域名；模板与分享；可选 AI reviewer / 修复循环；完整事件 trace 与回放。
4. **更完整的富文本能力**：嵌套列表、图片、task list 与代码高亮增强。

### 优先级判断

当前阶段不建议继续扩大功能范围，交付优先级应为：线上可访问、演示数据完整、提交文档与链接准确。P1 中优先处理失败重试/取消、错误分类和自动化 E2E；P2 的并行写、多用户与独立部署应在真实需求与资源明确后再推进。

---

## 7. 界面截图与相关文档

界面截图（GitHub）：

- [首页](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-home-milo-zh.png)
- [Milo 直接修改应用（无 worker）](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-builder-direct-edit-zh.png)
- [执行过程时间线与过程旁白](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-builder-timeline-expanded-zh.png)
- [并行只读 worker 时间线](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-builder-parallel-audit-zh.png)
- [工作流拓扑（并行 + 结束节点）](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-workflow-end-parallel.png)
- [Markdown 表格渲染](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-markdown-table.png)
- [已发布公开页（Team Polls v6）](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-public-v6-zh.png)
- [线上验收示例：阅读清单已发布页](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-live-demo-public-zh.png)

相关文档：

- 简要说明文档 PDF：https://github.com/Sammmmmmmy/milo/blob/main/docs/Milo-Atoms-Demo-Submission-Sam.pdf
- 简要说明文档 DOCX：https://github.com/Sammmmmmmy/milo/blob/main/docs/Milo-Atoms-Demo-Submission-Sam.docx
- Markdown 源稿：https://github.com/Sammmmmmmy/milo/blob/main/docs/SUBMISSION.md

---

## 8. AI 工具使用说明（可选）

- 使用模型：`deepseek-v4-pro`（Milo / 代码与审查 worker）、`deepseek-v4-flash`（fast worker，可选）、`deepseek-v4-flash-vision-exp`（含图片对话）。
- 调用方式：Vercel AI SDK 7 `ToolLoopAgent` 工具循环；用量记录于 `agent_runs.usage` / `agent_tasks.usage`，可在运行记录中查看。
- 未单独导出账单截图；如回收处要求 AI 工具账单，可从 DeepSeek 控制台导出后附上。

---

## 9. 交付链接

- **在线 Demo**：https://milo-production-953e7645.up.railway.app/
- **验收示例（已发布）**：https://milo-production-953e7645.up.railway.app/p/prj_25b42e43-2417-4c8d-8d3a-c14f1a70f318
- **GitHub 源码（public）**：https://github.com/Sammmmmmmy/milo
- **简要说明文档（附件）**：`Milo-Atoms-Demo-Submission-Sam.pdf` / `.docx`
- **健康检查**：https://milo-production-953e7645.up.railway.app/api/health
