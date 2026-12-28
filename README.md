# Milo — Atoms-style App Builder

> 用自然语言描述一个应用，**Milo**（产品名，同时是固定的编排者；运行时内部角色 `Lead`）在运行时创建 worker，生成可交互、带真实 Postgres 数据的 **Vite + React 多文件项目**，并在前端项目内自动生成 `src/api/` 接口层（request 函数 + 契约）；提供工作区文件工具、`check_app`（校验 + 构建 + 生成项目单测 + 独立方向验收 + 无头运行时冒烟）、`commit_version`、版本历史、回滚和公开链接。无登录、无 AI 代码审查；测试与验收是提交门禁的一部分。

> **品牌命名**：产品名已定为 **Milo**（曾用工作名 Molecule）；为兼容已生成应用，注入 SDK 的标识符保留 `window.Molecule.db` / `window.Molecule.visitorId`。

**Status**: 已部署 Railway + Neon：https://milo-production-953e7645.up.railway.app/ ；本地预览：`http://localhost:3000`。验收示例：[私人电影节 2026](https://milo-production-953e7645.up.railway.app/p/prj_6cac7154-2de5-476b-85e1-6aba2874b783)、[React 2048](https://milo-production-953e7645.up.railway.app/p/prj_9a707b34-be38-4873-8fa2-e3a82406a202)。架构已升级为 **C 方案**：Milo 主对话 + 受限专家 worker；**运行级工作区 + 文件工具（list/read/search/write/edit/delete）→ `check_app` → `commit_version`**；真实 Vite + React 多文件源码（`app/` 直接作为 Vite 根）+ 自动生成的 `app/src/api/` 接口层；公开发布仍由用户在 UI 点击。部署方式见 [Deploy](#deploy)。

![Milo home: minimal Next.js-style landing](spikes/screenshots/final-home-milo-zh.png)

![Milo chat with collapsible execution and version card](spikes/screenshots/final-builder-timeline-collapsed-zh.png)

![Milo execution timeline with natural-language notes and worker branches](spikes/screenshots/final-builder-timeline-expanded-zh.png)

![Milo edits the app directly without a worker](spikes/screenshots/final-builder-direct-edit-zh.png)

![Milo runs two read-only audit workers in parallel with reasons](spikes/screenshots/final-builder-parallel-audit-zh.png)

![Workflow canvas with two parallel read-only audit workers and an end node](spikes/screenshots/final-workflow-end-parallel.png)

![Published Team Polls app (v6, Chinese)](spikes/screenshots/final-public-v6-zh.png)

---

## 提交文档

- [最终提交文档（Markdown，可直接导入飞书）](Milo-Atoms-Demo-FINAL-Sam.md)
- [笔试简要说明文档（Markdown，与最终提交文档同步）](docs/SUBMISSION.md)
- [笔试简要说明文档（DOCX）](docs/Milo-Atoms-Demo-Submission-Sam.docx)
- [笔试简要说明文档（PDF）](docs/Milo-Atoms-Demo-Submission-Sam.pdf)
- 在线 Demo：https://milo-production-953e7645.up.railway.app/
- 健康检查：https://milo-production-953e7645.up.railway.app/api/health
- GitHub：https://github.com/Sammmmmmmy/milo

---

## 功能

- **主对话 + 受限专家 worker（player-coach）**：参考 Claude Code 的 main conversation + subagents，Milo 是固定主对话 Agent，拥有完整读写/提交工具；worker 是 fresh context、能力白名单专家，不能创建 worker。局部小改、简单 schema 增量由 Milo 直接完成；新应用/大改默认委派；只读 worker 可并行，写者串行单写者。
- **真实 Vite + React 多文件项目**：`package.json`、`vite.config.js`、`index.html`、`src/main.jsx`、`src/App.jsx`、`src/components/*`、`src/styles.css` 均为真实源文件；平台用 esbuild 构建预览；代码面板展示真实文件树，不再从 HTML 拆 CSS/JS。
- **C 工具集（17 / 14）**：Milo：`read_project_state / read_artifact / read_current_app / list_files / read_file / search_files / write_file / edit_file / delete_file / check_app / commit_version / save_artifact / commit_schema / query_app_data / plan_stage / qa_stage / spawn_worker`；worker 按 capabilities 派生（read 6 / artifact 1 / schema 1 / app 5 / data 1 = 14），永不含 `spawn_worker`。`pnpm test:allowlist` 断言 Milo 17、worker 14、read=6、read+app=11、全能力=14。
- **工作区 + 显式版本**：运行从当前版本初始化 staging workspace；`write_file` 新建/完整重写，`edit_file` 用 SEARCH/REPLACE（`old_string` 必须唯一匹配），`delete_file` 删除；`check_app` 校验 + esbuild 试构建 + **无头运行时冒烟检验**；`commit_version` 收尾成不可变版本；默认不公开，公开发布仍由用户在 UI 点击「发布」。运行结束未提交改动丢弃。
- **注册式 App API + 扁平 request 函数**：在原有 `POST /api/apps/:id/data`（Data API）之上，按 schema 注册 REST 路由（`GET/POST/PATCH/DELETE /api/apps/:id/api/<table>...`）；每个 API 对应一个生成在 `src/lib/api.js` 的 request 函数（如 `list_films(options?) → window.Molecule.api.films.list(options)`）；handler 复用 `queryAppData`；`server/api.md`、`openapi.json`、`schema.json` 与 `src/lib/api.js` 全部由同一注册表生成；`src/lib/api.js` 只读、随版本保存/回滚。
- **项目内 `src/api/` 接口层（app 根布局）**：新项目为 `app/` 直接作为 Vite 根 + `app/src/api/`（`request.js` + `api.md` + `openapi.json` + `schema.json`），不再有 `frontend/` 或 `server/`；`commit_version` 自动生成、只读、随版本回滚；代码面板直接从 `app/` 展示、不显示项目名根节点、不加平台标签；真实后端仍由平台注册式 App API + Data API 承载。旧 `app/frontend` 与根布局项目保持兼容。
- **真实数据持久化**：每个应用拥有独立 Postgres schema（`app_<projectId>`）；生成应用通过 `window.Molecule.db` 读写自己的数据。
- **版本历史 / 回滚 / 公开链接**：`commit_version` 创建版本（files + html + `src/api/` 接口层）；回滚只回代码与接口层；`/p/<projectId>` 匿名访问，与构建台共享数据；发布在 UI 手动操作。发布/状态刷新对网络抖动自动重试（最多 4 次退避，20s 超时），失败给出明确网络提示，避免裸 `Failed to fetch`。
- **无登录**：没有账号系统；右上角/首页没有登录入口。
- **工具白名单单一来源**：`src/lib/agent/tool-registry.ts` 是唯一 registry；prompt 工具清单、worker `requiredTools`、UI 中文标签均由 registry 派生；`pnpm test:allowlist` 断言白名单。
- **只读并行 + 单写者**：只读 worker 同一 step 并行；writer worker、Milo 文件写入与 `commit_version`/`commit_schema` 通过项目锁串行；`spawn_worker.reason` 显示在“委派给 X — 原因”；时间线给并发 worker 标 `并行`。
- **运行时隔离**：生成应用运行在 `sandbox="allow-scripts allow-forms"` iframe；CSP `default-src 'none'`、`form-action 'none'`、`connect-src 'none'`；允许 JS 处理表单事件，但真实表单提交与外部网络被阻止；数据只能走注入 SDK 的 postMessage 桥。
- **自动检验（单测 + 独立方向验收 + 运行时冒烟）**：
  - **生成项目单测**：新项目必须在 `app/tests/*.test.js` 写 `node:test` + `node:assert/strict` 单测；`check_app`/`commit_version` 用 esbuild 打包并在独立 Node 进程中运行；失败不建版本；测试随源码展示/导出；
  - **动态 Stage 工具（不再写死阶段顺序）**：`plan_stage`、`qa_stage` 与 `spawn_worker` 一样是 Lead 可调用的工具，由 Lead 按本轮意图/历史/风险选择：
    * 新应用/大改：`plan_stage → 构建（直接或 worker）→ qa_stage(full) → commit`；
    * 下一轮修 bug/小改：诊断/复现 → 修复 → `qa_stage(targeted)` → commit，不强行走完整 Plan；
    * 纯问答/回滚/发布咨询：不调 plan/qa；
    * 平台**不固定阶段顺序**；固定的是 Guardrail：commit 门禁（构建/单测/E2E/专项/冒烟）、QA 权限（只写测试/不能改源码/不能删弱化测试/不能提交）、隐藏回归、发布手动；若新版本没有通过 `qa_stage`，最终回复会被平台明确标记为“未独立 QA 验证”。
  - **Plan Stage 工具**：需求分析/方案（范围/假设/数据模型/交互/可测试验收标准/测试计划/风险）保存为 `spec` artifact；Lead 可把 artifact 传给 `qa_stage`，QA 同时基于原始需求 + 方案。
  - **QA Stage 工具**：独立 QA Agent（DeepSeek quality、独立上下文/受限工具）：只允许写 `app/tests/qa-*.test.js` 与 `app/tests/e2e/qa-*.json`；运行 `check_app`；通过后平台自动提交 QA 测试；失败返回 findings，Lead 修复后再次调用（最多 2 次）；QA 产出在代码面板/导出可见。
  - **Workflow 视图**：阶段工具产生 `plan / qa / finalize` 事件（保留在 run events 中），实际阶段通过 Plan/QA 独立 worker 节点呈现（原「编排阶段」横条按反馈已移除）；纯问答仅 Lead→结束；**布局从左到右**（串行阶段按列向右推进，同一阶段并行 worker 在同一列上下堆叠），箭头在节点顶部统一高度水平直连；运行中节点坐标每轮按当前任务图重算（避免新 worker/End 重叠），`padding` 用百分比字符串，并在切换 run / 节点变化时自动 fitView，工具栏有「适应画布」。
  - **产物（Agent 自注册，最终模型）**：产物只有 **`type` + `name` + `content`**：
    - `type` = 文件类型（如 `markdown`，也支持 json/text/code/html/csv）；
    - `name` = 产物名称（Agent 用用户语言自选，如「待办汇总文案需求与方案」「独立 QA 验收报告」）；
    - 任何 Agent（Lead / worker / Plan / QA）产出中间结果时自己调用 `save_artifact(type, name, content)` 登记；平台不预定义产物类型、不自动生成；
    - `artifacts` 表新增 `type`/`name`（旧 `kind`/`title` 仅兼容；旧数据迁移为 `type=markdown`，name 取旧 title/首行标题）。
    - 产物 tab：**左侧目录 + 右侧阅读**双栏交互（替代手风琴）：
      * 顶部 tab 显示 `产物 · N`（与 `版本 · N` 一致）；左栏不显示标题/说明，列表直接开始；每条 = 文档图标 + 产物名称 + type 文件类型 + Agent + Run；选中项细指示条 + 白色浅浮层；
      * 右栏：type 标签、Agent/Run/时间/字数、「复制」按钮、产物名称、Markdown 阅读区（max-w 720、行高舒适）；点击左栏切换；
      * 移动端：目录 → 点击进入阅读 → 返回；空状态/加载态简化；每 3s 刷新。
  - **E2E 场景（QA 编写）**：JSON DSL（fill/click/press/expectText/expectNoText/reload/wait），`check_app` 用 jsdom + mock SDK 执行；同一套场景可用真实 Chrome + 真实 API/DB 回放（`scripts/qa-e2e-scenarios.mjs`）。
  - **隐藏回归集**：`qa/hidden/`（例如 todo-crud.json）+ 平台内部 2048 方向/持久化门禁不进入生成项目；Builder/QA 不可见（防过拟合），但用户/evaluator/CI 可见可审；`pnpm test:qa-hidden`、`pnpm test:e2e`。
  - **独立方向验收**：对 2048 类应用，用固定单块棋盘直接调用生成项目导出的纯 `move(board, direction)`（支持 4×4 或扁平 16 数组、多种别名/返回形状），校验 right/down/left/up；失败给出具体坐标和“right/down 旋转互换”提示；
  - **持久化验收（2048 最高分）**：带 250ms 写延迟的 mock SDK + 40 次快速方向键 + 等待落盘 + 用同一份状态重新挂载（模拟刷新）；断言 `best_score` 只有一行、UI 最高分 == 持久化最大值、刷新不回退、加载不新增行；失败不建版本；
  - **运行时冒烟**：把构建 HTML 挂入 jsdom，注入 mock SDK，执行方向键与安全按钮交互并捕获运行时错误；
  - **首提交门禁**：新项目第一次 `commit_version` 必须包含单测；老项目保留兼容。
  - 另修复了两个平台自身问题：局部变量 `top` 被误判为 `window.top`；Next 服务端动态 import 校验模块失败（改为 VM 内执行 CJS bundle）。
  - 边界：单测由 builder 生成，仍可能有盲区；持久化验收目前覆盖 2048 最高分（单行/刷新一致/快速写），其他业务持久化与请求顺序仍靠后续 E2E；**独立 QA Agent（从需求另写验收测试）与完整 Playwright E2E/CI 尚未实现**；已有 2048 真实浏览器 E2E 回归脚本 `pnpm test:e2e`（Puppeteer + 真实 API/DB：快速连按 + 刷新 + 单行断言），但待办 CRUD/回滚等场景仍靠手工验证。
- **旧单文件兼容**：历史 `files=null` 的 HTML 版本继续可查看/回滚/发布；代码面板显示旧版虚拟视图；编辑旧项目需在 workspace 重建为 React 项目文件后 `commit_version`（`read_current_app` 读取旧 HTML）。
- **每浏览器匿名 ID**：宿主给每个浏览器一个随机 `visitorId`（存在宿主页面的 localStorage），可用于“每浏览器一票”等场景；它不是登录或鉴权。
- **对话区（Milo）**：最新一轮对话按“用户消息 → Milo 回复”组织；顶部大号 `Milo` 名字（无圆点，最大字号）下方是可折叠的 **查看/收起执行过程**（与 Milo 名字左对齐，不缩进），右侧只显示状态点和耗时；不展示 worker 数量。默认折叠，只展示 Milo 对话框与内嵌版本卡。
- **真实时间线**：展开后只有时间线内容缩进；按真实发生顺序交替展示 `Milo`（读取/委派，带自然语言旁白）→ `worker`（名字与正文左对齐，状态点 + `WORKER` 小标识）→ `Milo` 回来 → 下一个 worker → `Milo` 汇总并回复。worker 分支展示「目标 → 执行过程（实际工具调用）→ 总结」，完成后显示 `完成 · 回到 Milo`；失败显示 `失败 · 回到 Milo`。不展示 worker 卡片、tabs、capability 或工具列表；最多 3 个 worker，运行时串行。旧 run 也能按事件顺序回放（没有旁白）。
- **直接处理**：0 worker 的 run 也会显示执行过程入口；纯问答显示 `Milo 直接回答`；Milo 自己写应用时显示 `Milo 直接修改并回复`（动作包括 `读取当前应用 / 提交数据模型 / 写入应用`），不再出现“没有过程”或误写成“直接回答”的情况。
- **Milo 过程旁白**：每次工具调用前，Milo 用一两句自然语言说明正在做什么、为什么；runtime 在模型响应返回后、工具执行前通过 `onLanguageModelCallEnd` 捕获中间文本（`lead_note` 事件），不会等 worker 跑完才出现。读取状态/产物后会先说一句再委派；旁白只是 Milo 自己的话，不是工具、不是强制步骤、不暴露隐藏思维链。旧 run 不会补旁白，新 run 才有；直接回答且不调用工具时没有旁白，最终回复本身就是内容。
- **Markdown 渲染**：执行过程（worker 总结 / 版本摘要）、Milo 最终回复、工作流节点详情共用 `MarkdownLite`；支持 GFM 表格（宽表外层横向滚动，不压窄列、不截断原文）、分隔线、引用块、链接、代码块、行内 code / bold、列表和 1–6 级标题。表格用 `w-max min-w-full` + `overflow-x-auto` 包裹，窄屏可横向滚动。
- **结果预览**：最新 run 创建的版本以现有版本卡展示在 Milo 对话框内（版本号、完整版本摘要、预览）；只展示该 run 的最高版本，不展示 v7 → v8 之类的中间链；点击预览切到右侧预览面板。版本摘要与 worker 总结完整展示，不再折叠。
- **执行过程滚动**：展开后的执行过程区最高 420px，超出在区内滚动；未滚到底时底部显示一层淡出渐变；滚到底后渐变隐藏。Milo 旁白、动作、worker、返回、最终回复按真实顺序完整渲染。
- **细节打磨**：roster 去掉「智能体」标签，改为单行平铺 + 横向滑动；原生 `<select>` 换成自定义 run 菜单；「公开链接 / 发布 / 刷新」统一图标按钮；对话区移除旧 Working Process、worker lane/卡片、串行标签、全屏工作流页和聊天区工作流入口；展开/收起用裸箭头 icon，工具用扳手 icon（无边框/底色），Milo 动作是普通文本行；worker 总结与版本摘要使用紧凑 Markdown 字号；顶部 Milo 名字大于内部 actor 名字，worker 名字与正文左对齐。
- **统一视觉配色**：平台主色 indigo（用户气泡、Milo、主按钮、版本卡、选中态）；卡片白/浅灰底；emerald/amber/red 只用于状态点（成功/运行中/失败）；生成应用 v5 主按钮与强调色改为 indigo。
- **对话图片上传（多模态）**：构建台输入框左下角「图片」按钮，支持选择、粘贴、拖拽 PNG/JPG/WebP/GIF，最多 4 张；大图会先在浏览器压缩到最长边 1600px 的 JPEG。图片随消息存进 `messages.images`、显示在对话里；含图对话自动切换到 `deepseek-v4-flash-vision-exp`，Milo 和 worker 都能看图；后续纯文字追问仍可引用最近的图片。图片是对话输入，不会成为应用的独立素材，也不是 AI 生图/素材库功能。
- **中英文切换**：首页/构建台右上角可切换 `中文` / `EN`；通过 cookie 记忆，优先跟随浏览器 `Accept-Language`，服务端初始渲染不闪烁。界面、执行过程、版本区、Data 区均已翻译；新生成的应用文案与 Milo 回复跟随当前语言（旧应用内容不会自动翻译）。
- **动态工作流（构建台「工作流」Tab + 无限画布）**：构建台右侧标签栏新增「工作流」，点开是 React Flow 无限画布：**Milo 节点 + 运行时生成的 worker 任务节点**。画布按真实并发分组：只读 worker 重叠执行时**并排放在同一层**（拓扑本身表达并行），Milo→每个 worker 边都标「创建」；串行 run 仍是 Milo → worker 单列链，第一条边「创建」、后续边「串行」。工具条/Lead 节点只显示 worker 数量，不额外写「并行」文字；聊天时间线因为纵向堆叠，仍保留 `并行` 小标签。**结束节点**：最后组的 worker（并行时全部汇合）或直接回答时的 Milo 连到「结束」；结束卡显示成败、耗时、最终版本/最终回复；失败显示「运行失败」；点击结束卡也能打开 Lead 详情。支持拖拽/平移/缩放/小地图/缩放控制；点击节点打开详情面板（objective、tools、summary、artifact、最终回复）。工具栏可切换 run、**自动跟随始终选中最新 run**（包括 0 worker 的直接编辑/问答，显示 Milo → 结束）、2s 轮询实时刷新。数据来自 `agent_runs` / `agent_tasks` / `agent_events` / `artifacts`，不改变 Agent 运行时。
- **Code 视图（VS Code 风格文件树）**：**顶层直接展示 `app/`**，不再显示项目名根节点；内部嵌套 `src/`（`api/`、`components/` 等）与根文件；文件夹可逐级展开/折叠；文件标签、行号、语法高亮（highlight.js）、复制/下载/下载构建产物；底部「导出项目」打包下载完整项目 zip；不再从 HTML 拆 CSS/JS。旧 `app/frontend` 与根布局项目仍按各自实际内容展示；旧单文件版本显示“单文件应用 · 虚拟视图”。

---

## 技术栈

| 层 | 选型 |
|---|---|
| 框架 | Next.js 16.5.3 App Router、React 19.3.1、TypeScript |
| 样式 | Tailwind CSS 4.3.3 |
| Agent 运行时 | Vercel AI SDK 7.1.20 `ToolLoopAgent` + `@ai-sdk/deepseek` 3.0.105 |
| 模型 | DeepSeek `deepseek-v4-pro`（Milo / 写代码 worker）、`deepseek-v4-flash`（可选 fast worker）、`deepseek-v4-flash-vision-exp`（含图片对话自动切换） |
| 数据库 | Postgres（本地 Docker；部署 Railway Postgres 或 Neon） |
| 校验 | `parse5`、`acorn`、`acorn-walk`、`zod` |
| 工作流画布 | `@xyflow/react`（React Flow） |
| 部署 | Railway（推荐；免费计划、无需信用卡） + Postgres；Vercel 也可运行但注册被 +86 短信验证卡住 |

---

## 架构

```
Browser (builder + preview)
  ├─ Chat / dynamic roster / execution tree
  ├─ Preview iframe (sandbox="allow-scripts", srcdoc)
  │     └─ window.Molecule.db ── postMessage ──► parent page ── fetch ──► /api/apps/[id]/data
  └─ Public page /p/[id] (published version, same SDK bridge)
        │
Next.js (Vercel AI SDK ToolLoopAgent)
  ├─ Milo (main conversation agent / player-coach):
  │     read_project_state / read_artifact / read_current_app / list_files / read_file / search_files
  │     write_file / edit_file / delete_file / check_app / commit_version
  │     save_artifact / commit_schema (additive-only) / query_app_data (read-only) / spawn_worker
  ├─ Worker (fresh ToolLoopAgent per task, least-privilege capabilities):
  │     read: read_project_state / read_artifact / read_current_app / list_files / read_file / search_files
  │     artifact: save_artifact
  │     schema: commit_schema (additive-only)
  │     app: write_file / edit_file / delete_file / check_app / commit_version
  │     data: query_app_data (read-only)
  ├─ Workspace / Project Build: Vite+React 文件校验 + esbuild + 项目内 src/api/ 接口层
  ├─ Data API (schema-enforced, parameterized SQL)
  └─ Version / Publish / Rollback
        │
Postgres
  ├─ platform tables: projects, messages (text + images), versions, agent_runs, agent_tasks,
  │                    agent_events, artifacts, app_schema_migrations
  └─ app_<id> schemas: generated app tables (additive-only)
```

更多设计：
- [系统技术方案与评审](docs/TECHNICAL_DESIGN.md)
- [Agent 架构设计](docs/AGENT_ARCHITECTURE.md)

### 数据流（一次生成）

1. `POST /api/projects/[id]/chat` 创建 user message + `agent_runs`，返回 SSE。
2. Milo 判断：直接回答 / 自己改 / 委派。小改或简单 schema 增量：search/read → `edit_file` / `write_file` → `check_app` → `commit_version`；新应用/大改：`spawn_worker`。
3. 运行时为本次 run 初始化 staging workspace（来自当前版本）；worker 用文件工具编辑同一工作区；事件写入 `agent_events` 并实时 SSE；Milo 与 worker 共用工作区、单写者锁、`check_app`、`commit_version`。
4. `check_app` 校验 + esbuild 试构建 + 运行时冒烟；`commit_version` 同样跑完检查后生成 `src/api/` 接口层并创建 `versions` 行（`files` + `html`），`current_version_id` 指向它；worker 回传摘要/artifact。
5. Milo 汇总/验收，写入 assistant message；SSE 结束；UI 刷新状态、版本、代码面板与预览。
6. 用户点击「发布」后，`published_version_id` 指向当前版本，`/p/<id>` 可公开访问；`commit_version` 本身不改变公开链接。
7. 回滚只修改 `current_version_id`，不回滚 schema/数据；再发布才更新公开版本。

---

## 快速开始（本地）

要求：Node 22（见 `.nvmrc`）、pnpm 8、Docker（用于本地 Postgres）。

```bash
nvm use 22
pnpm install
cp .env.example .env
# 编辑 .env：填入 DEEPSEEK_API_KEY 和 DATABASE_URL
```

本地 Postgres（已有一个名为 `atoms-postgres` 的容器）：

```bash
docker run -d --name atoms-postgres \
  -e POSTGRES_USER=atoms -e POSTGRES_PASSWORD=atoms -e POSTGRES_DB=atoms \
  -p 5433:5432 -v atoms-pgdata:/var/lib/postgresql/data postgres:15-alpine
```

`.env` 示例：

```bash
DEEPSEEK_API_KEY=sk-...
DATABASE_URL=postgresql://atoms:atoms@127.0.0.1:5433/atoms
```

运行：

```bash
pnpm dev          # http://localhost:3000
# 或
pnpm build && pnpm start
```

平台表在首次请求时自动创建（`ensurePlatformSchema`，幂等）；应用 schema 在第一次 `commit_schema` 时创建。

---

## 验证记录（本地）

> 以下为历史与当前验证记录；旧记录中的 `Lead` 是 Milo 的内部角色名，`Working Process` / worker lane 是旧版对话 UI，已被当前执行过程 UI 取代。

- **首页重做（2026-12-27，当前）**：Next.js 风格浅色极简——白底、细网格、居中大标题、黑字 + 单一蓝色强调、扁平白色输入卡和应用卡片；**无黑色背景、无渐变光晕、无渐变文字/按钮、无 3D**；去掉品牌副标题、右上角标签、顶部说明条、`无需登录。`、应用区说明等文案；保留标题、输入表单、示例与「你的应用」；中英文与移动端无横向溢出验证通过。
- **小屏堆叠布局修复（2026-12-27，当前）**：<1024px 时构建台改为上下堆叠；原先右侧预览区只有 `min-h-[70vh]` 且 `flex-1` 覆盖高度，iframe 退化为默认 150px，预览下方出现大片空白。改为右侧 `h-[70vh] min-h-[420px] shrink-0`、`lg:flex-1` 后，iframe 在 900 / 627 / 390 宽度下分别为 548 / 523 / 484px，正常填满预览区；桌面端行布局不变。
- **Markdown 表格与分隔线修复（2026-12-27，当前）**：`MarkdownLite` 新增 GFM 表格（对齐、转义 `\|`、反引号内 `|` 不拆列、表头/表体）、`---` 分隔线、引用块、链接、4–6 级标题；宽表外层 `overflow-x-auto` 横向滚动、不截断列。真实并行审查 run 验证：执行过程 2 个表格 + 1 条分隔线、最终回复 2 个表格；无原始 `| --- |`；表格 wrapper `overflow-x: auto`、scrollWidth > clientWidth 可横滚；截图 `final-markdown-table.png`。
- **自动跟随修复（2026-12-27，当前）**：`autoRun` 之前按“运行中 → 有 worker → runs[0]”选择，导致最新 0-worker run（直接编辑/数据问答）被跳过、自动跟随停在旧 worker run。改为始终 `runs[0]`；实测数据问答（`query_app_data`，0 worker）后，工作流自动显示最新 run 的 Milo → 结束（3.7s，最终回复），不再回退到旧并行 run；手动选择 run 仍会固定（pinned）。最新 run 的 End 卡也正常显示「结束 / 最终回复」。截图 `final-workflow-direct-autofollow-zh.png`。
- **工作流结束节点（2026-12-27，当前）**：新增 `EndNode` 与收尾边（标签「完成」，失败为「失败」）；并行 run 两个只读 worker 汇入结束（4 节点 4 边：创建×2 + 完成×2），End 显示「结束 · 成功 · 45.5s · 最终回复」；Team Polls v8 串行 run 为 4 节点 3 边（创建 / 串行 / 完成），End 显示「最终版本 v8」；直接回答 run 为 Milo→结束。点击结束卡打开 Lead 详情。
- **工作流并发拓扑（2026-12-27，当前）**：`groupWorkers` 用 `worker_started` / `worker_finished` 的 `seq` 判断重叠；重叠 worker 并排同一层，Milo→每个 worker 都标「创建」（拓扑布局本身表达并行，不再加「并行」边/徽标/计数）；串行 run 仍按单列链 + 「创建 / 串行」边（Team Polls v8 验证 3 节点 2 边）。并行审查 run 验证：2 个 worker 并排 x=-184/184，2 条「创建」边，工具栏显示 `2 个 worker`。截图 `final-workflow-parallel-zh.png`。
- **只读并行 + reason + Milo save_artifact（2026-12-27，当前）**：`spawn_worker` 增加 `reason`（worker_started 落库并显示在委派行）；只读 worker 不拿项目锁、可在同一 step 并发；writer 仍走项目锁；`save_artifact` 抽成共享工厂并加入 Milo 白名单（8 工具）；时间线按 spawn/worker_started 顺序匹配并给并发 worker 标 `并行`。真实并行审查 run：2 个只读 worker 在 11.12s 同时开始，33.48s / 39.23s 分别结束；reason、并行标记、最终汇总正常；Milo 直接 `save_artifact` 验证成功；临时项目已清理。
- **工具白名单 registry（2026-12-27，当前）**：新增 `src/lib/agent/tool-registry.ts`；worker 工具集改为由 capabilities 经 registry 生成（工厂 map 由 TypeScript 保证每个工具都有实现），prompt `requiredTools` 与 Lead 工具清单从 registry 派生，`tool-labels` 从 registry 取 label；Milo 增加只读 `query_app_data`；`pnpm test:allowlist` 通过。真实测试：数据问答「有多少本书」→ Milo 直接 `query_app_data`，0 worker；新建书签应用 → Milo 说明“保持干净上下文”并委派「极简书签应用构建员」worker（commit_schema + write_app），v1；临时项目已清理。
- **主对话 + 受限专家 worker（2026-12-27，当前）**：按 Claude Code main conversation + subagents 架构：Milo 获得 `read_current_app` + `commit_schema` + `write_app`（+ 原有 `read_project_state/read_artifact/spawn_worker`），worker 保留 capabilities 白名单（读工具新增 `read_current_app`）；`write_app`/`commit_schema` 抽成共享工厂，Lead 与 worker 共用校验、版本事件、单写者锁；Lead prompt 改为 player-coach 决策表；时间线新增「读取当前应用 / 提交数据模型 / 写入应用」与 `直接修改并回复`。真实测试：改标题/副标题 → Milo 直接改，0 worker，v3；加 rating 字段 → Milo 直接 `commit_schema + write_app`，0 worker，v4；新建待办应用 → 仍委派「待办应用构建员」worker，v1；worker 路径在新共享工厂下正常。临时新应用已清理。
- **时序时间线 + 过程旁白（2026-12-27，当前）**：执行区改为按事件真实顺序的 actor 时间线；顶部 Milo 字号最大且无点，执行过程标题左对齐、仅内容缩进；worker 名字与正文对齐；去掉 worker 数量标签；新增直接处理 run 的执行过程；捕获 Milo 中间文本为 `lead_note`，在读取状态、读产物、委派、worker 回传之间自然说话。真实编辑 run（书签应用 v4，95s）：4 条 Milo 旁白 + 2 个 worker + 2 次委派，事件顺序与 UI 一致；旧 run / Team Polls v8 / 电影 v3 仍按时间线；mock 播放与真实 run 均验证；临时项目已清理。旧对话区描述（单竖线 + worker 横线分支）已被此版本取代。
- **执行过程滚动 + 版本摘要完整（2026-12-27，当前）**：移除摘要内联展开按钮；执行过程最高 420px、内部滚动，底部淡出渐变在未到底时显示、滚到底隐藏；版本卡与 worker 总结完整展示（保留 Markdown）；worker prompt 要求 `write_app` 版本摘要简洁（1–2 句、≤180 字符），详细根因放最终回复。验证 Team Polls（执行区 873px 内容/420px 视口、滚动到底渐变消失）与电影项目（736px/420px、v3 完整版本摘要）。
- **品牌更名（2026-12-27，当前）**：产品名由 Molecule 改为 **Milo**；页面标题、首页/构建台 Logo、Code 视图虚拟 README、Agent prompt、README/技术文档同步；为兼容已生成应用，`window.Molecule.db` / `window.Molecule.visitorId` 标识符保留。历史生成应用 v1–v8 的页脚仍为旧品牌，后续新生成/修改生效。
- **对话区重做（2026-12-27，已被时序时间线取代）**：Milo 命名；默认折叠 `查看执行过程`，展开为 `收起执行过程`；左侧单竖线 + 每个 worker 一根横线，横线与名字后的状态点对齐；状态点绿/橙/红；worker 分支只展示目标、执行过程（实际工具调用，如写入应用）、总结；版本 v8 现有版本卡内嵌在 Milo 对话框内；移除旧 Working Process、worker 卡片、`1/2` 序号、`串行` 文案、聊天区工作流入口；真实 v8 run 与一次临时新应用 live run 验证（运行中橙色点、成功后折叠、版本卡、预览、工作流 Milo 节点、中英文）；临时项目已清理。
- 生成：Lead → 动态 worker `Poll App Builder` → `commit_schema`（polls / options / votes）→ `write_app`；产出单文件 app。
- 迭代：`Update the app: header gradient + emerald buttons` → 版本 2；schema 不变。
- 数据：浏览器 A 创建 poll、浏览器 B 与 A 各投一票；两票写入 `votes`，`options.vote_count` 原子递增；同一浏览器刷新后显示已投票。
- 版本：`current_version_id` 与 `published_version_id` 独立；发布 v2 → 回滚到 v1（public 仍是 v2）→ 发布 v1；版本数量/内容正确。
- 公开页：`/p/<id>` 可访问，iframe 内运行生成应用，数据通过 API 读取。
- 构建：`pnpm build` 通过；`pnpm start` 下首页/构建台/公开页无 hydration error。
- 图片对话（2026-12-27）：上传首页截图问“左上角品牌名” → Lead 回答 `Molecule`（消息 `images` 持久化，刷新后仍显示）；不附图片追问副标题 → 仍能引用上一张图，回答 `Atoms 风格应用生成器`。
- 图片 + worker：上传截图并要求“参考截图改配色” → vision worker 读取图片并产出 v4（21s），保留 5 个内联 SVG 与全部功能；发布 v4，公开页中文显示正常、一票逻辑正常。
- 配色统一（2026-12-27）：Worker 完成卡从整块绿底改为白卡 + 绿色 ✓ 小图标；roster worker 标签改白底 + 状态点；用户气泡/Lead/版本卡/选中态统一 indigo；Team Polls v5 主按钮与强调色从 emerald 改为 indigo；公开页、5 个内联 SVG、数据模型与一票逻辑保持不变。
- 多 worker 展示（2026-12-27）：真实 2-worker run（「页脚改造规划师」先产出 artifact →「页脚实现工程师」改代码）→ v6 页脚新增「由 Molecule 生成」；Working Process 显示 2 条 Lead 编排 + 2 个 worker lane，summary 默认折叠（`[false,false]`），点击可展开；roster 显示 Lead + 2 个 worker；发布 v6，页脚/indigo 主按钮/5 个 SVG/一票逻辑正常。
- 动态工作流页（2026-12-27）：10 次真实 run 均可切换；v4 run 展示动态角色「配色与样式更新工程师」、工具 `read_project_state` / `write_app`、14 条事件、版本 v4、最终回复与时间线；v5 run 展示「配色统一工程师」；v6/v8 run 展示双 worker 的串行链；v1 run 展示 schema revision 1；图片问答 run 展示 Lead 直接处理（0 worker）；运行期间新 run 通过轮询自动出现；中英文和构建台入口正常。
- 工作流 Tab 无限画布（2026-12-27，历史；当前自动跟随始终最新 run）：构建台右侧「工作流」Tab 渲染 React Flow；当时默认自动跟随有 worker 的 v8 run（Pink Theme UI Worker → English Localization Worker），画布显示 Lead + 2 个 worker 的串行链（3 节点、2 条边：创建 → 串行）；滚轮缩放、小地图、Controls、节点详情、run 下拉均正常；中英文标签正常，无页面错误。
- 串行可视化修正（2026-12-27，历史）：此前画布把串行的 Pink v7 → English v8 画成 Lead 下的并行分支；当时改为串行链。当前已进一步支持**只读 worker 并行**，工作流画布会按真实事件区间把重叠 worker 并排展示并标 `并行`；writer 仍串行画链。
- UI 细节打磨（2026-12-27）：roster 单行平铺/横向滑动、无「智能体」标签；自定义 run 下拉（无原生 select、无冗长选项）；公开链接/发布/刷新按钮统一风格；移除提示性/解释性文案；自定义 Worker 总结折叠箭头；中英文与 run 切换、自动跟随回归通过。
- 已知限制见下文。

---

## Deploy

### 推荐：Railway（App）+ Postgres / Neon

Railway 免费计划无需信用卡（官方 Free/Trial 都不需要），免费额度每月 $5，服务空闲会休眠。

1. Railway → GitHub 登录 → New Project → Deploy from GitHub repo（把本仓库推到公开 GitHub 仓库）。
2. 新建 Postgres（Railway 插件）或使用 Neon：
   - Railway Postgres：连接串填 `DATABASE_URL`；
   - Neon：Sign in with GitHub → 创建 project → 复制 **pooled** 连接串填 `DATABASE_URL`。
3. 环境变量：
   - `DEEPSEEK_API_KEY`
   - `DATABASE_URL`
   - 可选：`LEAD_MODEL` / `WORKER_MODEL` / `FAST_MODEL` / `VISION_MODEL`
4. 构建 `pnpm build`，启动 `pnpm start`（`railway.json` 已配置 startCommand/healthcheck）。
5. Railway 会生成 `*.up.railway.app` 域名；打开首页创建/查看应用，发布后得到 `/p/<projectId>` 公开链接。

> Vercel 也能运行（`maxDuration = 300`），但注册时的 +86 短信验证当前无法通过；因此本项目采用 Railway。代码本身无 Railway 专用依赖，后续可迁移。

### 环境变量

| 变量 | 必需 | 说明 |
|---|---|---|
| `DEEPSEEK_API_KEY` | 是 | DeepSeek API Key |
| `DATABASE_URL` | 是 | Postgres 连接串；本地 / Railway / Neon |
| `DEEPSEEK_BASE_URL` | 否 | 自定义 DeepSeek 兼容地址 |
| `LEAD_MODEL` / `WORKER_MODEL` / `FAST_MODEL` | 否 | 模型覆盖 |
| `VISION_MODEL` | 否 | 含图片对话时使用的视觉模型，默认 `deepseek-v4-flash-vision-exp` |

`.env` 已被 gitignore；不要提交密钥。

---

## 目录结构

```
src/
  app/
    page.tsx                     首页：创建/查看应用
    projects/[id]/page.tsx       构建台
    p/[id]/page.tsx              公开应用页
    api/projects/...             项目、chat SSE、发布、回滚
    api/apps/[id]/data/route.ts  Data API
  components/
    BuilderClient.tsx            构建台：chat / roster / 执行过程 / 预览 / 版本
    RunExecution.tsx             Milo 回复：时间线、过程旁白、状态点、版本卡
    WorkflowCanvas.tsx           工作流 Tab：React Flow 画布
    HomeClient.tsx
    AppFrame.tsx                 sandbox iframe + SDK postMessage 桥
    MarkdownLite.tsx
  lib/
    agent/runtime.ts             Milo（内部 Lead）+ worker runtime、tools、prompts
    agent/event-sink.ts          SSE + agent_events 持久化
    db.ts / repo.ts              Postgres 连接、平台表、数据访问
    schema.ts                    只增 schema 校验/DDL
    app-validation.ts            parse5 + acorn 校验
    data-api.ts                  参数化 Data API
    sdk-script.ts                window.Molecule SDK 注入
    tool-labels.ts               工具名 → 中英文展示文案
    types.ts
scripts/                         spike / 验证脚本
spikes/                          spike 产物与截图
docs/                            技术方案与 Agent 架构
```

---

## 设计取舍与已知限制

- **6–8h P0 范围**：只做核心闭环；Plan 卡片、队列、@mention、Team Mode 开关、Sync database、Iris/Sarah/Adrian 全部后置。
- **无登录**：所有项目/数据共享；`visitorId` 只是随机浏览器 ID，不能用于鉴权；清除浏览器存储会换一个新 `visitorId`。
- **数据共享**：生成应用的数据对所有访问者共享，适配“就当一个用户”的设定。
- **schema 只增不改**：最多 4 张表、每表 8 列；只支持简单类型与无 FK；不能 drop/rename/改类型。
- **回滚只回代码**：不恢复 schema 和数据；提示用户重新发布当前版本。
- **图片仅作为对话上下文**：每消息最多 4 张，单张 data URL ≤ 2.5MB、总量 ≤ 6MB；浏览器会压缩大图；支持 PNG/JPG/WebP/GIF，不支持 SVG；图片存 Postgres `messages.images`，不会进入生成应用的 assets，也不提供 AI 生图或图片素材库。含图对话会切换视觉模型，成本和输出质量与 `deepseek-v4-pro` 不同。
- **检验边界 / 无 shell**：`check_app`/`commit_version` 做确定性校验 + esbuild 构建 + jsdom 冒烟（挂载、方向键、安全按钮、mock SDK、运行时错误）；不是真实浏览器 E2E，不连真实数据库、不检查视觉/业务逻辑/所有交互，也不做 AI 审查或自动修复。重建 2048 的 v1 通过冒烟但仍有最高分持久化/并发 bug（v2–v4 修复），因此冒烟能拦运行时崩溃，但不能保证业务逻辑一次零错误；不开放任意 shell。
- **单实例/串行**：每个项目用进程内锁串行化 worker；单机演示足够；多实例部署需要换成 DB advisory lock。
- **写锁与多标签页**：同一项目同时发起多个 run 的行为未做互斥；P0 假定单用户。
- **成本**：用量记录在 `agent_runs.usage` / `agent_tasks.usage`；未做成本上限/配额 UI；一次生成约 60k tokens，一次编辑约 30k tokens（观测值）。
- **工具白名单测试**：`pnpm test:allowlist`（断言 Milo 17、worker 14、read=6、read+app=11、全能力=14、worker 无 spawn_worker）。
- **运行时限制**：循环保护预算可配置且对 Agent 明示：`MILO_LEAD_MAX_STEPS`（默认 30）、`MILO_WORKER_MAX_STEPS`（默认 40）；max output 20k；最多 3 workers。Lead 保留自主决策（可直接构建也可委派 worker），不再强制“新应用必须委派”；预算耗尽时错误会明确给出步数与配置项。
- **直接改 vs 委派是策略判断，不是硬编码**：Milo 拥有完整 builder 工具，是否自己改由 prompt 决策表 + 模型判断；新应用默认走 worker，极小的单表应用才建议直接建；模糊请求应先问一句（当前为 prompt 约束，未做强制）。
- **工作区限制**：staging workspace 存在进程内存（单实例 Railway）；服务重启或 run 结束会丢弃未提交改动；暂不支持跨 run 草稿。
- **过程旁白由模型生成**：句数和长短不固定；旧 run 没有 `lead_note`，不会补；直接回答且不调用工具时不会产生旁白，最终回复就是内容。
- **无登录/无所有权**：任何知道 `/projects/<id>` 的人都可以编辑/发布；这是“无登录 + 单用户 Demo”的取舍。
- **生成应用功能**：真实 Vite + React（JSX）多文件项目；仅允许 react / react-dom / 相对模块；不支持其他 npm 包、Tailwind、自定义 Node 后端、外部网络或 CDN；服务端为平台托管注册式 App API + Data API；项目内 `src/api/` 是接口层与契约，不是独立服务。
- **旧项目编辑**：旧单文件 HTML 版本可查看/回滚/发布，但编辑需在 workspace 重建为 React 项目文件后 `commit_version`。
- **语言**：平台 UI 支持中文/English；Milo 的旁白和最终回复、worker 的 roleTitle / objective / instructions / artifact、worker 过程总结、版本摘要以及生成应用 UI 文案都跟随当前语言；技术标识符（表名/列名/SDK 方法名）保留英文；已有版本不会自动重写。
- **写者串行，只读可并行**：工作区写入、`check_app` 构建、`commit_version`、`commit_schema` 由项目锁串行化（Milo 与 writer worker 共用）；只读 worker 可同一 step 并行；最多 3 个 active。工作流按事件区间分组：重叠 worker 并排同一层（边「创建」），串行仍单列链（「创建 / 串行」）；时间线保留 `并行` 小标签。不做并行写/乐观锁/冲突合并。
- **品牌迁移边界**：产品名已改为 Milo；运行时 SDK 标识符仍为 `window.Molecule.*`（兼容旧应用）；历史版本 v1–v8 的生成应用页脚仍是旧名 Molecule，尚未重写历史版本。
- **对话区只展示最新一轮执行过程**：聊天区只保留消息历史，最新 run 的 tasks/events 用于执行过程；更早 run 的完整任务/工具/最终回复在「工作流」Tab 回放；刷新后不保留旧版展开状态。
- **小屏仍是堆叠布局**：<1024px 时聊天区和预览区上下排列，需要滚动查看预览；本次修复了预览 iframe 高度和下方空白，但没有做移动端专属的输入/标签/手势优化。
- **旧 run 不补过程旁白**：`lead_note` 只对新增 run 生效；此前已完成的 run（如本地 Team Polls v8、电影 v3）没有 Milo 的中间文本，只回放动作、worker 和最终回复。
- **错误处理**：工具校验错误回传给模型修复；worker 失败后该分支显示红色状态点与真实错误；整个 run 失败时显示红色状态点和错误文本。没有重试/取消按钮，失败后需要重新发送；`worker_tool` 事件只持久化工具名，不单独记录每次工具调用失败，因此执行过程不展示工具级重试细节。
- **工作流为只读回放**：画布 Tab 读取已持久化的 run/task/event/artifact；不提供重跑、取消、编辑或跨项目聚合；每 2 秒轮询（不是 SSE），最多展示最近 20 次 run；模型名未单独持久化，展示的是已记录的工具/事件/usage。
- **工作流没有单独鉴权**：任何能打开该项目构建台的人都能通过「工作流」Tab 看到 run 历史；`GET /api/projects/[id]/workflow` 与项目其他 API 同级，无登录保护。
- **画布节点只读**：节点可拖动调整位置（仅前端视图，不持久化），不能连线或编辑；刷新/切换 run 后位置会重置为自动布局。

---

## 相关文档

- [docs/TECHNICAL_DESIGN.md](docs/TECHNICAL_DESIGN.md) — 系统技术方案与自评（数据层、Agent、安全、范围、风险）
- [docs/AGENT_ARCHITECTURE.md](docs/AGENT_ARCHITECTURE.md) — 动态 Agent 架构与两个 spike 结果
- `spikes/` — 早期设计与应用生成 spike、截图
- `docs/TECHNICAL_DESIGN.md` §15 — 评审、开放问题与后续计划

---

## License / 备注

本项目为个人笔试 Demo；第三方依赖遵循各自 License（Next.js MIT、AI SDK Apache-2.0、DeepSeek provider Apache-2.0 等）。生成的应用代码由模型生成，请在公开部署前自行审查。
