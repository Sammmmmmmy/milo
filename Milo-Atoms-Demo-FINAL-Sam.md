# Milo — Atoms Demo 笔试提交文档 — Sam

> **在线 Demo**：https://milo-production-953e7645.up.railway.app/  
> **验收示例（已发布）**：https://milo-production-953e7645.up.railway.app/p/prj_25b42e43-2417-4c8d-8d3a-c14f1a70f318  
> **GitHub（public）**：https://github.com/Sammmmmmmy/milo  
> 日期：2026-12-27

---

## 摘要

Milo 是一个面向 Web 应用生成的 Multi-Agent 系统：用户用自然语言描述需求，Milo 生成可运行的应用；数据真实写入 Postgres，支持版本、回滚、发布与公开访问。

设计上有三个重点：

1. **主对话 + 受限专家 worker**：Milo 能直接完成小改、schema 增量和数据问答；需要上下文隔离、长输出或独立专项时，再动态创建 worker。
2. **真实应用，而非原型**：生成物是单文件 HTML，数据存于独立 Postgres schema，支持版本历史、回滚和公开链接。
3. **过程可解释**：对话区展示 Milo 旁白与 worker 执行过程；工作流画布按真实事件回放并行/串行拓扑与结束状态。

---

## 1. 项目概述

### 1.1 产品定位

把“描述需求 → 生成应用 → 持续迭代 → 发布上线”放在同一个工作台：既能生成新应用，也能在对话里修改已有应用、查看数据、回滚版本、发布公开页。

已验证的应用类型：团队投票、阅读清单、待办、书签、私人电影节网站；覆盖创建、投票、筛选、评分、删除、持久化、每浏览器一票等真实交互。

### 1.2 核心流程

```text
描述需求
  → Milo 判断：直接回答 / 直接修改 / 委派 worker
  → 生成应用与数据模型
  → 预览 / 版本历史 / 回滚 / 发布
  → /p/<projectId> 公开访问
```

---

## 2. 在线体验

1. 打开在线 Demo，新建应用（例如：“团队投票应用：创建投票、添加选项、投票并查看结果”）。
2. 展开“执行过程”，查看 Milo 旁白、工具动作、直接修改或委派 worker；在“工作流”查看并行/串行拓扑与结束节点。
3. 发一条局部修改（例如改标题和按钮文案），观察 Milo 直接修改；再发一条涉及新表或较大构建的需求，观察委派 worker。
4. 发布当前版本，打开 `/p/<projectId>` 公开链接，验证匿名访问与数据持久化。
5. 可直接查看已发布验收示例：[阅读清单公开页](https://milo-production-953e7645.up.railway.app/p/prj_25b42e43-2417-4c8d-8d3a-c14f1a70f318)（线上新建 → 委派 worker 构建 → 发布；已验证添加书籍、刷新后保留）。
6. 线上已有历史测试项目；建议新建项目，以完整观察最新能力。

---

## 3. 实现思路与关键取舍

### 3.1 系统架构

- **Next.js 16 + React 19 + TypeScript**：首页、构建台、公开页、API 同仓。
- **Vercel AI SDK 7 `ToolLoopAgent` + DeepSeek**：Milo 与每个 worker 都是独立 Agent。
- **Postgres（Neon）**：平台表 + 每个应用独立的 `app_<projectId>` schema。
- **React Flow**：工作流画布回放运行拓扑。

```text
Browser
  ├─ 构建台：Milo 对话 / 执行过程 / 预览 / 代码 / 数据 / 版本 / 工作流
  ├─ 生成应用 iframe（sandbox="allow-scripts"）
  │     └─ window.Molecule.db ── postMessage ──► Data API ──► Postgres
  └─ 公开页 /p/<projectId>（已发布版本）

Next.js
  ├─ Milo：read / save_artifact / commit_schema / write_app / query_app_data / spawn_worker
  ├─ Worker：fresh context + 能力白名单
  ├─ Data API：参数化 SQL + schema 校验
  └─ 版本 / 发布 / 回滚
```

### 3.2 Agent 协作：Milo 主对话 + 受限 worker

参考 Claude Code 的 **main conversation + subagents**：主对话保留完整工具，能直接做事；worker 是全新上下文、带工具白名单的专家，用于上下文隔离、长输出、独立调查和专项构建。worker 不能创建 worker，每次运行最多 3 个 active worker。

**Milo 工具（8 个）**

`read_project_state`、`read_artifact`、`read_current_app`、`save_artifact`、`commit_schema`、`write_app`、`query_app_data`、`spawn_worker`

**Worker 工具（按能力派生，7 个）**

| 能力 | 工具 |
|---|---|
| `read` | `read_project_state`、`read_artifact`、`read_current_app` |
| `artifact` | `save_artifact` |
| `schema` | `commit_schema` |
| `app` | `write_app` |
| `data` | `query_app_data` |

- Worker 的 `roleTitle`、`objective`、`instructions`、`capabilities`、委派理由和模型配置均由 Milo 运行时生成，没有写死的角色名单。
- 工具白名单单一来源：`src/lib/agent/tool-registry.ts`；prompt 工具清单、UI 标签均由它派生；`pnpm test:allowlist` 断言 Milo 8 个、worker 7 个、worker 无 `spawn_worker`。

**什么时候 Milo 自己做，什么时候委派**（prompt 决策表，非独立路由分类器）

| 场景 | 处理 | 原因 |
|---|---|---|
| 问答、解释、确认 | Milo 直接回答 | 不改状态 |
| 局部小改、简单 schema 增量 | Milo 直接读 → 写 | 延迟低；上下文已在主对话 |
| 大多数新应用、较大改造、重构 | 委派 worker | 独立上下文 + 专注 brief |
| 深度审查、研究、长输出、artifact | 委派 worker | 上下文隔离，只回传摘要/artifact |
| 多个独立只读调查 | 同一 step 并行委派 | 只读可安全并发 |
| 多个独立写工作流 | 串行 worker | 写者单写者，避免冲突 |
| 意图不明确 | 先澄清 | 避免猜错方向 |

**统一写入与并发控制**

- Milo 和 worker 共用 `commit_schema`、`write_app`、`save_artifact` 的底层实现，统一校验、版本、锁与事件；Milo 直接写也不能绕过校验。
- 只读 worker（`read / artifact / data`）不拿项目锁，可并行；带 `app / schema` 的 writer 与 Milo 写入通过项目锁串行。
- 委派时 Milo 会写一句委派理由，显示在时间线“委派给 X — 原因”中。
- 每次工具调用前，Milo 会用自然语言说明下一步做什么；运行环境捕获这段中间文本作为过程旁白。它是面向用户的说明，不是隐藏思维链。

### 3.3 生成应用与数据

- 生成物是**单个自包含 HTML**，运行在 `sandbox="allow-scripts"` iframe 中，无 same-origin、cookies、localStorage 和任意网络访问。
- 应用通过 `window.Molecule.db` 读写自有 Postgres schema；`visitorId` 为随机浏览器标识，用于“每浏览器一票”等场景，不作为登录鉴权。
- 宿主用 `postMessage` 把 SDK 调用桥接到 Data API；Data API 做 schema 校验和参数化 SQL。
- `write_app` 用 parse5 + acorn 做确定性校验（HTML 结构、JS 语法、禁用 API、外链资源、SDK 使用）；失败返回结构化错误、不建版本，模型可修复重试。
- schema 只增不改，最多 4 表、每表 8 列，不支持外键、删除、重命名或改类型。

### 3.4 版本、发布与回滚

- 每次成功 `write_app` 生成一个 version；回滚只改当前版本指针，**只回滚代码，不回滚 schema 和数据**。
- 发布由用户显式触发；`/p/<projectId>` 只展示已发布版本，与构建台共享同一份数据。
- 版本历史、预览、回滚、发布均在构建台完成；公开页无需登录。

### 3.5 执行过程与工作流

**对话区**

- 默认折叠执行过程，仅展示 Milo 回复与内嵌版本卡；展开后按真实事件顺序交替展示 Milo（旁白 + 工具动作）与 worker（目标、执行、总结）。
- 结束项区分“直接回答”“直接修改并回复”“汇总并回复”；版本摘要与 worker 总结完整保留 Markdown。
- 旧运行可回放动作、worker 与最终回复，但没有过程旁白（旁白只在新运行中记录）。

**工作流画布**

- 节点：Milo、每个实际 worker、结束节点；没有 worker 的运行只有 Milo → 结束。
- 并行/串行由真实事件区间推导：尚未结束就启动的 worker 归入同一层并排；不重叠者进入下一层串行。Milo → worker 的边标“创建”，组间标“串行”，最后汇入“结束”标“完成/失败”。
- 结束卡显示状态、耗时、最终版本或最终回复；点击可查看最终回复。
- 自动跟随始终选择最新一次运行（包括无 worker 的直接修改/问答）；手动选择历史运行会固定视图。
- 表达的是**执行拓扑**（启动、并行、等待、结束），不是严格的“谁创建谁”父子图。

**Markdown**

- 执行过程、最终回复、工作流详情共用渲染器：支持表格、分隔线、引用、链接、1–6 级标题、代码块、行内 code/bold；宽表横向滚动。

### 3.6 错误处理

- 启动前校验消息、图片、项目存在性；工具错误（如校验失败）以结构化结果返回模型，由模型在本次运行内修复，不产生半成品版本。
- Worker 失败会带错误反馈给 Milo；失败任务保留记录；prompt 允许 Milo 带具体反馈重试一次。
- 运行失败写入失败状态并展示真实错误，不伪造 assistant 回复；当前没有重试/取消按钮，错误信息未做分类与用户友好化。

### 3.7 关键取舍

| 取舍 | 原因 |
|---|---|
| 主对话 + 受限 worker | 小改直接做，避免 worker 开销；复杂任务用 fresh context 和专注 brief；两端共用校验、版本、锁 |
| 不做登录 / 多用户 | 需求明确无需注册；采用单用户 Demo 假设；`visitorId` 仅用于每浏览器一票 |
| 写者串行、只读并行 | 应用和 schema 只有一份，并行写需要锁、合并与冲突回滚；只读调查可安全并发 |
| 单文件 HTML | 生成、预览、版本、公开页、沙箱、回滚链路更简单可靠；Code 视图只是虚拟拆分 |
| schema 只增不改 | 避免破坏生成应用的数据结构；4 表 / 8 列覆盖常见小应用 |
| 不做 AI 自检 | 用确定的 parse5 / acorn / schema / SDK 校验替代 reviewer Agent；不保证功能完全正确，也不自动修复 |
| 回滚只回代码 | 数据是真实用户数据，不能随代码回滚；修改后需重新发布 |

---

## 4. 当前完成程度

### 4.1 已完成

- **在线可用**：Railway + Neon 部署；首页、构建台、公开页、`/api/health` 正常；线上真实生成、发布、公开访问已验证。
- **真实交互与持久化**：生成应用可创建/投票/筛选/评分/删除；数据经 SDK 写入 Postgres，刷新或换浏览器保留。
- **完整闭环**：需求 → Milo 判断 → 直接修改或委派 → 应用与 schema → 预览 → 迭代 → 版本历史 → 回滚 → 发布 → 公开页。
- **Agent 协作**：Milo 直接改应用、改 schema、查数据、写 artifact；worker 动态生成且不能嵌套；工具白名单单一来源并有测试。
- **并发与可视化**：只读 worker 可并行、writer 串行；过程旁白、真实时间线、工作流并行/串行/结束节点、自动跟随最新运行。
- **其他能力**：图片对话与多模态、中英文界面、虚拟 Code 视图、Data 面板、Markdown 表格、响应式小屏适配。

### 4.2 未实现项与已知限制

- **自动化测试不足**：依赖 build、`tsc`、白名单测试和手动/脚本验证；`pnpm lint` 有既有错误；尚无 E2E 与 CI。
- **可靠性能力缺口**：无重试、取消、流式输出；无错误分类与工具级可观测性；无访问控制、限流和成本上限。
- **并行写未做**：writer 串行，无乐观锁、分支合并和冲突回滚。
- **路由依赖模型判断**：直接执行 vs 委派由 prompt 决策表和模型判断决定，worker 数量和拆分不完全确定；“先澄清”未强制。
- **工作流边界**：为执行拓扑，非严格创建拓扑；并行组按事件区间重叠推导；实时并行组变化时已有节点可能不重新居中；历史运行无旁白。
- **生成应用限制**：单文件 HTML、无外部网络/资源、schema 只增、4 表 / 8 列、无外键；嵌套列表暂不支持（会渲染为同级），不支持图片、原始 HTML、task list。
- **线上数据**：本地演示数据未迁移；线上存在历史测试项目，完整能力建议新建运行验证。

---

## 5. 验证记录

| 验证项 | 结果 |
|---|---|
| 构建与白名单 | `pnpm build`、`tsc --noEmit` 通过；`pnpm test:allowlist` 通过（Milo 8、worker 7，worker 无 `spawn_worker`） |
| Milo 直接修改 | 改标题/副标题：`read_current_app → write_app`，无 worker，生成 v3 |
| Milo 直接改 schema | 阅读清单新增 `rating` 字段：`commit_schema → write_app`，无 worker，生成 v4 |
| 委派 worker | 新应用由 worker `commit_schema → write_app` 生成 v1；Milo 输出旁白与委派理由 |
| 数据问答 | 询问书目/已读数量：Milo `query_app_data` 直接回答，无 worker |
| 只读并行 | 两个只读审查 worker 同时启动（11.12s），33.48s / 39.23s 分别结束；时间线标“并行”，委派理由对应正确 |
| 工作流拓扑 | 并行 run：4 节点 4 边（创建×2、完成×2）+ 结束卡；串行 run：4 节点 3 边（创建/串行/完成）+ 结束卡；直接 run：Milo → 结束；自动跟随最新 run |
| Markdown | 并行审查 run：执行过程 2 个表格 + 分隔线，最终回复 2 个表格；宽表可横向滚动，无原始表格文本 |
| 线上端到端 | 新建“阅读清单” → 委派“阅读清单应用构建者”（含理由）→ 建表并写入 v1 → 发布；公开页添加《三体》后刷新保留；无页面错误 |
| 线上状态 | 首页、公开页、`/api/health`、`/api/projects` 均 200；GitHub public；验收示例公开页 200 |

---

## 6. 未来优化和优先级

### P1：可靠性与体验

1. **重试、取消与流式输出**：失败可重试、长任务可停止、最终回复流式输出。
2. **错误分类与可观测性**：区分模型、校验、数据库、超时错误；记录工具级失败；展示耗时、token、失败率。
3. **自动化 E2E 与 CI**：覆盖新建、修改、发布、回滚、公开页、并行/串行与错误态。
4. **访问与成本控制**：构建台口令或限流、模型调用配额与成本展示。
5. **体验打磨**：移动端专项适配；工作流并行组重新居中；并行写与冲突处理。

### P2：进一步扩展

1. **并行写与冲突处理**：乐观锁、分支、合并、冲突回滚。
2. **多用户、工作区与权限**：登录、团队、项目归属。
3. **生成应用独立部署与导出**：多文件、Git、独立域名；模板与分享；可选 AI reviewer / 修复循环；完整事件 trace 与回放。
4. **富文本增强**：嵌套列表、图片、task list、代码高亮。

当前阶段不建议继续扩大功能范围，优先保证线上可访问、演示数据完整、文档与链接准确。P1 中优先处理重试/取消、错误分类与 E2E；P2 待真实需求明确后再推进。

---

## 7. 界面截图与相关文档

截图（GitHub）：

- [首页](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-home-milo-zh.png)
- [Milo 直接修改应用（无 worker）](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-builder-direct-edit-zh.png)
- [执行过程与过程旁白](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-builder-timeline-expanded-zh.png)
- [工作流拓扑（并行 + 结束节点）](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-workflow-end-parallel.png)
- [线上验收示例：阅读清单公开页](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-live-demo-public-zh.png)
- [Markdown 表格渲染](https://github.com/Sammmmmmmy/milo/blob/main/spikes/screenshots/final-markdown-table.png)

文档：

- 简要说明文档 PDF：https://github.com/Sammmmmmmy/milo/blob/main/docs/Milo-Atoms-Demo-Submission-Sam.pdf
- 简要说明文档 DOCX：https://github.com/Sammmmmmmy/milo/blob/main/docs/Milo-Atoms-Demo-Submission-Sam.docx
- Markdown 源稿：https://github.com/Sammmmmmmy/milo/blob/main/docs/SUBMISSION.md

---

## 8. AI 工具使用说明（可选）

- 使用模型：`deepseek-v4-pro`（Milo / 代码与审查 worker）、`deepseek-v4-flash`（fast worker，可选）、`deepseek-v4-flash-vision-exp`（含图片对话）。
- 调用方式：Vercel AI SDK 7 `ToolLoopAgent` 工具循环；用量记录于 `agent_runs.usage` / `agent_tasks.usage`。
- 未单独导出账单截图；如回收处要求，可从 DeepSeek 控制台导出后附上。

---

## 9. 交付链接

- **在线 Demo**：https://milo-production-953e7645.up.railway.app/
- **验收示例（已发布）**：https://milo-production-953e7645.up.railway.app/p/prj_25b42e43-2417-4c8d-8d3a-c14f1a70f318
- **GitHub 源码（public）**：https://github.com/Sammmmmmmy/milo
- **简要说明文档（附件）**：`Milo-Atoms-Demo-Submission-Sam.pdf` / `.docx`
- **健康检查**：https://milo-production-953e7645.up.railway.app/api/health
