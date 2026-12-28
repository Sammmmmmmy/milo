# Milo — Atoms Demo 笔试提交文档 — Sam

> **在线 Demo**：https://milo-production-953e7645.up.railway.app/  
> **验收示例·私人电影节（已发布）**：https://milo-production-953e7645.up.railway.app/p/prj_6cac7154-2de5-476b-85e1-6aba2874b783  
> **React 2048 示例（已发布）**：https://milo-production-953e7645.up.railway.app/p/prj_9a707b34-be38-4873-8fa2-e3a82406a202  
> **GitHub（public）**：https://github.com/Sammmmmmmy/milo  
> 日期：2026-12-27

---

## 摘要

Milo 是一个用自然语言生成 Web 应用的 Multi-Agent 产品。生成物是**真实的 Vite + React（JSX）多文件项目**，`app/` 直接作为 Vite 根目录：`package.json`、`vite.config.js`、`index.html`、`src/main.jsx`、`src/App.jsx`、`src/components/*`、`src/styles.css` 都是真实源文件；平台用 esbuild 构建预览，并在前端项目内自动生成 `src/api/`（扁平 request 函数 + `api.md` + `openapi.json` + `schema.json`）作为项目与平台 App API 之间的接口层。不再有独立的 `server/` 目录。

三个设计重点：

1. **真实的 React 多文件项目**：生成、校验、构建、版本、代码面板、回滚全部围绕真实源码；代码面板展示完整的 `app/`（含 `src/` 与 `src/api/`），不再从 HTML 拆 CSS/JS。
2. **工作区 + 文件工具 + 显式版本 + 测试门禁**：Milo / worker 用文件工具编辑工作区；`check_app` 做校验、esbuild 构建、**生成项目单测**、**2048 固定棋盘方向验收**和**无头运行时冒烟**；`commit_version` 收尾成不可变版本；`/p` 公开发布仍由用户在 UI 点击。
3. **注册式 App API + 项目内接口层**：平台在原有 Data API 之上按 schema 注册 REST 路由（如 `GET /api/apps/<id>/api/films`），每个路由对应一个扁平 request 函数（`list_films()` → `window.Molecule.api.films.list()`），生成在 `app/src/api/request.js`；同目录的 `api.md`、`openapi.json`、`schema.json` 也由同一份注册表生成。后端由平台统一承载，不为每个应用运行独立进程，也没有独立 `server/` 或 `frontend/` 层。

---

## 1. 项目概述

### 1.1 产品定位

把“描述需求 → 生成应用 → 持续迭代 → 保存版本 → 发布上线”放在同一工作台。应用是真实项目文件，数据真实写入独立 Postgres schema，具备版本历史、回滚、发布和公开链接。

已验证的应用类型：2048、私人电影节、团队投票、阅读清单、待办、书签等；覆盖游戏、内容管理、投票、筛选、评分、删除、持久化、每浏览器一票等场景。

### 1.2 核心流程

```text
描述需求
  → Milo 判断：直接执行 / 委派 worker
  → 文件工作区：list/read/search → write/edit/delete
  → check_app（校验 + esbuild 构建 + 无头运行时冒烟检验）
  → commit_version（同样跑冒烟检验；通过才生成 src/api/ 接口层 + 创建版本）
  → 用户点击「发布」→ /p/<projectId> 公开访问
  → 代码面板：app/（含 src/ 与 src/api/）
```

---

## 2. 在线体验

1. 打开在线 Demo，新建应用（例如：“做一个 2048 游戏”或“做一个私人电影节网站”），等待生成。
2. 在预览里直接操作；2048 需要先点一下游戏区域再按方向键（或使用屏幕按钮）。
3. 展开“执行过程”，查看 Milo 的旁白、文件工具调用、worker、`check_app` 与 `commit_version`。
4. 打开“代码”Tab：左侧是 VS Code 风格文件树，**顶层直接是 `app/`**（不再显示项目名根节点），可逐级展开/折叠，文件夹里有什么就展示什么；`app/src/` 是 React 源码，`app/src/api/` 是自动生成的接口层（request 函数 + 契约）；底部「导出项目」可下载完整项目 zip。
5. 发一条局部修改（例如改标题），Milo 会用 `search_files → read_file → edit_file → check_app → commit_version` 直接保存新版本；公开发布仍由用户点击“发布”。
6. 打开“版本”Tab 可回滚；回滚后代码、`src/api/` 接口层与数据模型一起回退，数据不回滚。
7. 可直接查看两个已发布线上示例：

- **私人电影节 2026**：https://milo-production-953e7645.up.railway.app/p/prj_6cac7154-2de5-476b-85e1-6aba2874b783  
  （React + Vite 多文件；添加影片、标记已看、评分、类型筛选、自定义删除确认、刷新后保留）
- **React 2048**：https://milo-production-953e7645.up.railway.app/p/prj_9a707b34-be38-4873-8fa2-e3a82406a202  
  （React + Vite 多文件；方向键/屏幕按钮、合并计分、重新开始、最高分持久化、游戏结束提示）

线上另有一些历史项目（旧单文件版本）；建议新建项目或直接体验上面两个示例。

---

## 3. 实现思路与关键取舍

### 3.1 系统架构

- **Next.js 16 + React 19 + TypeScript**：首页、构建台、公开页与 API 同仓。
- **Vercel AI SDK 7 `ToolLoopAgent` + DeepSeek**：Milo 与每个 worker 都是独立 Agent。
- **Vite + React（JSX）项目文件 + esbuild 构建**：生成真实源码；平台服务端用平台自带的 React 打包成预览 HTML。
- **Postgres（Neon）**：平台表 + 每个应用独立的 `app_<projectId>` schema；`versions.files` 存真实源码，`versions.html` 存构建产物。
- **React Flow**：工作流画布回放执行拓扑。

```text
Browser
  ├─ Milo Web UI（Next.js React）：对话 / 执行过程 / 预览 / 代码 / 数据 / 版本 / 工作流
  ├─ 代码面板：顶层 app/（无项目名根）→ src/ + src/api/ 接口层
  └─ Preview iframe（sandbox="allow-scripts allow-forms"，CSP 限制）
       └─ 构建后的 React App + 注入 SDK（window.Molecule.api / db）

Next.js Server（Railway）
  ├─ API Routes：chat / data / app REST API / publish / rollback / workflow / public
  ├─ App API：按 schema 注册的 REST 路由（GET/POST/PATCH/DELETE），每个 API 对应一个生成的 request 函数
  ├─ Agent Runtime：Milo + workers + 文件/工作区/校验/提交工具
  ├─ Project Build：结构/import/AST 校验 + esbuild 构建 + src/api/ 接口层生成
  └─ Data API：参数化 SQL + schema 校验（App API handler 内部复用）
Postgres（Neon）
  ├─ 平台表：projects / versions(files, html) / agent_runs / agent_tasks / agent_events / artifacts
  └─ 应用 schema：app_<projectId>（films / high_score / polls / ...）
```

### 3.2 Agent 协作：Milo 主对话 + 受限 worker

参考 Claude Code 的 main conversation + subagents：Milo 是固定主对话 Agent，拥有完整工具，可直接完成小改、schema 增量、数据问答；复杂任务、新应用、独立调查默认委派 fresh-context 的 worker。worker 不能创建 worker，每次运行最多 3 个 active worker。

**Milo 工具（15 个）**

```text
读：read_project_state, read_artifact, read_current_app, list_files, read_file, search_files
写：write_file, edit_file, delete_file
校验/提交：check_app, commit_version
其他：save_artifact, commit_schema, query_app_data, spawn_worker
```

**Worker 工具（14 个，按 capabilities 派生）**

| 能力 | 工具 |
|---|---|
| `read` | `read_project_state`、`read_artifact`、`read_current_app`、`list_files`、`read_file`、`search_files` |
| `artifact` | `save_artifact` |
| `schema` | `commit_schema` |
| `app` | `write_file`、`edit_file`、`delete_file`、`check_app`、`commit_version` |
| `data` | `query_app_data` |

工具白名单唯一来源 `src/lib/agent/tool-registry.ts`；prompt、worker `requiredTools`、UI 标签均由 registry 派生；worker 永不包含 `spawn_worker`。`pnpm test:allowlist` 断言：Milo 17、worker 14、read=6、read+app=11、全能力=14、worker 无 `spawn_worker`。

**工作区与文件工具（参考 Cline / Claude Code / Dyad / Aider）**

- 每次运行从当前已提交版本初始化 staging workspace；文件工具只改工作区，不产生版本；运行结束未提交的改动丢弃。
- `write_file`：新建或完整重写；`edit_file`：SEARCH/REPLACE，`old_string` 必须逐字符唯一匹配；`delete_file`：删除；工具描述和 prompt 明确引导“局部修改用 `edit_file`，整文件写只用于新建/重写”。
- `check_app`：结构/import/AST 校验 + esbuild 构建 + **无头运行时冒烟检验**（jsdom 挂载 + mock SDK + 方向键/安全按钮交互）；不创建版本、不发布；返回文件/行级与运行时错误。
- `commit_version`：校验 + 构建 + 运行时冒烟检验 + 生成 `src/api/` 接口层（request.js + api.md + openapi.json + schema.json）+ 创建不可变版本；**不改变公开链接**；任一检查失败不建版本。
- 公开发布仍由用户在 UI 点击「发布」；回滚、发布、版本历史继续由平台管理。
- 没有 shell：生成应用只允许受控构建（`check_app` / `commit_version` 内部 esbuild），不开放任意命令、依赖安装或网络访问。
- `read_current_app` 保留用于旧单文件 HTML 项目兼容与转换；React 项目优先 `list_files/read_file/search_files`。
- 旧单文件版本继续可查看、回滚；编辑旧项目需要先在 workspace 里重建为 React 项目文件再 `commit_version`。

**直接执行与委派**

| 场景 | 处理 | 依据 |
|---|---|---|
| 问答、解释、确认 | Milo 直接回答 | 不改状态 |
| 局部小改、简单 schema 增量 | Milo：search/read → edit_file → check_app → commit_version | 延迟低；上下文已在主对话 |
| 大多数新应用、较大改造、重构 | 委派 builder worker | fresh context + 专注 brief；多文件工作区工具 |
| 深度审查、研究、长输出、artifact | 委派 worker（read/artifact） | 上下文隔离，只回传摘要/artifact |
| 多个独立只读调查 | 同一 step 并行委派 | 只读可安全并发 |
| 多个独立写工作流 | 串行 worker | 单写者，避免冲突 |
| 意图不明确 | 先澄清 | 避免猜错方向 |

- Milo 与 worker 使用同一套工作区/校验/提交实现；writer worker 与 Milo 的文件写入、`commit_version` 通过单写者锁串行；只读 worker 可并行。
- 委派时 Milo 提供一句 `reason`，显示在时间线“委派给 X — 原因”。
- 工具调用前 Milo 会用自然语言说明下一步；运行环境捕获中间文本作为过程旁白（不是隐藏思维链）。

### 3.3 生成项目与项目内 API 层（app 根布局）

**生成项目结构（新项目；代码树顶层直接从 `app/` 开始）**

```text
generated-project/
└─ app/                          Vite + React 项目根（没有 frontend/、server/ 层）
   ├─ package.json              react + react-dom；devDependencies 可含 vite / @vitejs/plugin-react 等
   ├─ vite.config.js            @vitejs/plugin-react（独立运行 Vite 项目时使用）
   ├─ index.html                <div id="root"> + <script type="module" src="/src/main.jsx">
   └─ src/
      ├─ main.jsx               createRoot + import "./styles.css"
      ├─ App.jsx
      ├─ components/*.jsx
      ├─ api/
      │  ├─ request.js          自动生成的扁平 request 函数（每个 API 一个；只读）
      │  ├─ api.md              注册路由、request 函数、底层 SDK 映射、请求示例
      │  ├─ openapi.json        OpenAPI 3.1（真实 endpoint + schema）
      │  └─ schema.json         当前数据模型 / 自动列 / 限制
      ├─ game.js / use2048.js 等
      └─ styles.css
```

- 没有 `frontend/` 或 `server/` 层：`app/` 直接就是 Vite + React 项目；真实服务端由平台承载；接口层与契约放在 `app/src/api/`，代码面板/导出/版本都把它当作项目的一部分。
- 代码面板顶层直接展示 `app/`，不再额外显示项目名根节点（项目名在页面上方/标题处）。
- 旧项目保持兼容：更早的 `app/frontend/` 布局与根布局（`package.json` + `src/` + `server/`）都不强制迁移。

**校验与构建**

- 校验：必需文件与入口、`package.json` 依赖白名单、import 白名单（仅 react / react-dom / 相对模块；`vite.config` 允许 vite 插件）、源码 AST 禁用 API（fetch/localStorage/eval 等）、必须使用生成的 request 函数或注入 SDK、HTML/CSS 外链检查、文件数量/大小限制。
- 构建：平台用 esbuild 把 `app/src/main.jsx` 打包为 IIFE JS + CSS，注入 `index.html`，产物作为 `versions.html` 供 iframe / 公开页使用；单个项目无需 `npm install`。
- **运行时冒烟检验（自动）**：构建通过后，把产出的 HTML 挂载到 jsdom，注入内存 mock SDK（按当前 schema 生成 `window.Molecule.api` / `db`），等待首屏渲染，依次派发方向键（←↓→↑）并点击最多 8 个安全按钮（跳过删除/确认/取消/登录等）；捕获 `error`、`unhandledrejection` 和 jsdom 未捕获异常。发现错误则 `check_app` / `commit_version` 失败，返回类似 `Runtime smoke test failed during keyboard interactions: TypeError: Cannot read properties of undefined (reading '0')` 的错误，模型须在本次运行内修复后重新检查；不创建半成品版本。
- 冒烟检验不是完整 E2E：不连真实数据库、不渲染真实浏览器布局/视觉，也不覆盖所有交互；它专门拦截“能构建但一挂载/一操作就崩”的高频问题。
- 约束：最多 30 文件、单文件 120K 字符、总计 400K 字符；schema 只增不改、最多 4 表/8 列、无外键。

**App API（注册式 REST 封装，底层原 Data API 不变）**

平台在原有 `POST /api/apps/<projectId>/data`（Data API）之上，按当前 schema 自动**注册**一组 REST 路由；每个路由有独立 handler 和一个扁平 request 函数，应用代码只 import 这些函数：

| REST 路由（示例表 `films`） | 生成的 request 函数（`src/api/request.js`） | 底层 SDK |
|---|---|---|
| `GET /api/apps/:id/api/films` | `list_films(options?)` | `window.Molecule.api.films.list(options)` |
| `GET /api/apps/:id/api/films/:id` | `get_films(id)` | `window.Molecule.api.films.get(id)` |
| `POST /api/apps/:id/api/films` | `create_films(row)` | `window.Molecule.api.films.create(row)` |
| `PATCH /api/apps/:id/api/films/:id` | `update_films(id, patch)` | `window.Molecule.api.films.update(id, patch)` |
| `DELETE /api/apps/:id/api/films/:id` | `delete_films(id)` | `window.Molecule.api.films.delete(id)` |
| `GET /api/apps/:id/api/films/count` | `count_films(options?)` | `window.Molecule.api.films.count(options)` |
| `POST /api/apps/:id/api/films/:id/increment` | `increment_films(id, column, delta?)` | `window.Molecule.api.films.increment(...)` |

- 路由表、HTTP 分发、`src/api/api.md`、`src/api/openapi.json`、`src/api/schema.json` 和 `src/api/request.js` 都由同一份注册表（`buildAppApiRoutes` + `buildAppApiRequestWrappers`）生成，**接口方法与实际路由一一对应**。
- handler 内部直接复用原 Data API（`queryAppData`），不重复实现 SQL；原 `POST /data` 与 `window.Molecule.db` 仍保留。
- 应用代码示例：`import { list_films, create_films } from "./api/request.js"`；`const rows = await list_films({ where: { genre: "科幻" }, order: "created_at:desc", limit: 50 })`。
- `src/api/request.js` 及同目录契约由平台生成、随版本保存/回滚，模型只读（文件工具会拒绝修改）；重新生成时与 schema 同步。
- 统一响应：成功 `{ ok: true, result }`；失败 `{ ok: false, error }` + HTTP 400/404/500；GET 列表支持 `where`（JSON）/`order`（`column:asc|desc`）/`limit`。

**接口层与平台后端**

- 前端：React 组件 `import` 生成的 request 函数（如 `list_films()`），函数内部调用 `window.Molecule.api.films.list()`；
- 桥：`AppFrame` 拦截 postMessage → `GET/POST/PATCH/DELETE /api/apps/<projectId>/api/...`；
- 服务端：注册式 App API handler 复用原 Data API（schema 校验 + 参数化 SQL）→ `app_<projectId>` schema；
- 契约：`src/api/` 文件由平台在 `commit_version` 时根据真实注册路由、当前 schema 自动生成，随版本保存/回滚；
- 公开页 `/p/<projectId>` 与预览共用同一套前端构建产物、App API 与数据；
- 没有每应用独立 Node 服务，也没有项目内独立 `server/` 目录；如果未来需要自定义服务端逻辑，在注册表中扩展 endpoint 并生成 request 函数，由平台统一运行时执行。

### 3.3.1 测试门禁与独立验收（对齐“可验证的生成”）

**生成项目单测（builder 生成，随项目交付）**

- 新项目路径：`app/tests/*.test.js`（legacy：`tests/*.test.js`），使用 Node 内置 `node:test` + `node:assert/strict`；
- 只能 import `node:test`、`node:assert` 和相对项目模块；测试纯逻辑（2048 方向/合并/canMove、reducer、校验函数等），不依赖 React/DOM/网络；
- `check_app` / `commit_version` 用 esbuild 打包后在独立 Node 子进程运行，失败不建版本；新项目第一次提交**必须**至少有一个测试；
- 测试文件进版本、代码面板（`app/tests/`）和导出 zip；evaluator 可直接查看/重跑；
- 平台侧跑通记录：好测试通过、故意写错的断言失败并阻止提交、无测试首提交被拒。

**独立方向验收（不依赖 builder 的测试）**

- 针对 2048 类项目，平台加载项目导出的纯 `move(board, direction)` / `moveBoard`（4×4 或扁平 16 数组、方向别名与 `{board}` 返回形状均兼容），在固定单块棋盘上检查 left/right/up/down 的目标坐标；
- 反馈具体坐标与常见原因（right/down 旋转映射互换），不再让模型猜检查器；
- 实测：evaluator 复测反馈的 `prj_2f81de09` v1 与 `prj_12a45be7` v1 均被该项准确拦下（right 把方块推到底部）；修复后 v2 全部通过并已发布；其余 4 个 2048 项目固定棋盘四方向均通过；
- 该验收只覆盖 2048 类方向语义；其他业务语义仍需单测与 E2E。

**持久化验收（2048 最高分，模拟真实延迟 + 刷新）**

- 用带 **250ms 写延迟**的 mock SDK 挂载应用，快速连按 40 次方向键，等待落盘后检查：
  - `best_score` 只能有 **1 行**（防止快速连按并发 create）；
  - UI 显示的最高分 == 持久化最大值（防止写队列积压/旧闭包）；
  - 用同一份状态**重新挂载**（模拟刷新），最高分不回退、加载不新增行（防止按旧行加载）。
- 失败则不建版本；实测：线上新 2048 v1（3 行、刷新 2442884→?）被拦，旧 2048 v4 与本地 2048 v1 通过；线上 v1 按提示修复为 v2 后通过，并发布。
- 这层是确定性独立验收，不依赖 builder 自写测试；仍只覆盖 2048 最高分这类单例持久化。

**运行时冒烟**

- jsdom 挂载 + mock SDK + 方向键 + 安全按钮；拦截“能构建但挂载/按键就崩”；边界见 4.2。

**步数预算（透明、可配置，不是产品规则）**

- Agent 循环需要安全上限，避免异常 tool loop 无限运行；该参数原先隐藏为 Lead 12 / worker 24，导致 Lead 自建应用时耗尽且报“空响应”；
- 现在默认 `MILO_LEAD_MAX_STEPS=30`、`MILO_WORKER_MAX_STEPS=40`，在 prompt 中向 Agent 明示，并在预算耗尽时给出明确错误；Lead 恢复自主决策（可直接做，也可委派 worker），不再强制“新应用必须委派”；
- 修复了导致本地上线前反复失败的平台 bug：局部变量 `top` 被误判为 `window.top`；Next 服务端动态 import 校验模块失败（改为 VM 内执行 CJS bundle）。

**当前尚未完成（诚实边界）**

- 单测由 builder 自己生成，存在“自证正确”的盲区；**独立 QA Agent（从需求另写验收测试）尚未实现**；
- 持久化验收目前只覆盖 2048 最高分；待办 CRUD / 回滚后编辑 / 发布页等场景的真实浏览器 E2E 仍未自动化，目前靠本地/线上手工验证；
- **完整 Playwright E2E + CI 回归尚未实现**；但已有 2048 真实浏览器 E2E 回归脚本 `pnpm test:e2e`（Puppeteer + 真实 API/DB）：快速连按 60 次 → 刷新 → 断言最高分不回退、DB 仅 1 行；实测 PASS（初始 780 → 刷新 780 → 1 行 780）。
- 现有验证顺序：生成单测 → 固定棋盘方向验收 → 模拟延迟/刷新的持久化验收 → jsdom 冒烟 → 浏览器 E2E（2048）/手工验证（待办/回滚）。下一步：独立 QA Agent + 把待办/回滚/发布页固化进 Playwright CI。

### 3.3.1.1 需求分析 / 方案阶段（Plan）与动态工作流
- **先分析再开发**：新应用或会修改应用的请求，平台在写代码前自动运行独立 Plan Stage；纯问答跳过。Plan 输出《需求分析与方案》：范围/不做项、关键假设、数据模型（≤4 表/8 列、仅追加）、页面与交互、**可测试验收标准**（含常见失败模式：方向映射、合并、最高分单行/刷新、快速输入、CRUD/回滚等）、测试计划、风险。
- Plan 保存为 `spec` artifact，同时注入 Lead（按方案实现、把验收标准传给 worker）与独立 QA（按原始需求 + 方案验收）；Plan 作为独立任务节点出现在时间线/工作流中。
- **Dynamic workflow 接入工作流视图**：运行时仍写入 `workflow_stage` 事件（stage=plan/qa/finalize，status=started/succeeded/failed/skipped，round、detail、耗时）供审计/数据使用；但**「编排阶段」横条 UI 已按要求移除**（用户在节点里已能看到 Plan/QA）。Workflow 视图（ReactFlow）**从左到右布局**（串行阶段按列向右，同阶段并行 worker 在同一列上下堆叠）；节点连接点统一在顶部 40px、`straight` 直线边；运行中节点坐标按当前任务图每轮重算，修复了新增 worker/End 时旧坐标重叠、刷新才正常的问题；`fitView` 的 padding 改为百分比字符串并自动/按钮适配。
- **产物（Agent 自注册，最终模型）**：产物只有 **`type` + `name` + `content`**：
  - `type` = 文件类型（`markdown`，可选 json/text/code/html/csv）；`name` = 产物名称（Agent 用用户语言自选）；平台不预定义产物类型，也不再自动创建 `spec`/`qa-report`；
  - Plan/QA/Lead/worker 产出时自己调用 `save_artifact(type, name, content)`；实测 Plan 登记 `type=markdown`、name「空状态快捷键提示需求与方案」，QA 登记 `type=markdown`、name「独立 QA 验收报告」；
  - 旧数据迁移：`type=markdown`，name 取旧 title/首行标题（「需求分析与方案」「独立 QA 验收报告」），不再出现 `spec`/`qa-report` 或中英混杂；
  - 产物 tab 改版为**左侧目录 + 右侧阅读**双栏（替代手风琴，更简约高级）：
    * 顶部 tab 显示 `产物 · N`（与 `版本 · N` 一致）；左栏不显示标题/说明，列表直接开始；每条 = 文档图标 + 产物名称 + type 文件类型 + Agent + Run；选中项细指示条 + 白色浅浮层；
    * 右栏：type 标签、Agent/Run/时间/字数、复制按钮、产物名称、Markdown 阅读区（max-w 720、舒适行高）；
    * 移动端：目录 → 点击进入阅读 → 返回；实测 7 个产物、切换/复制/阅读正常，截图 `final-artifacts-reading.png`。
- 仍属**固定策略 + 动态执行**（平台决定阶段；分支/循环/跳过由状态驱动），还不是 durable workflow engine：阶段状态目前落在 `agent_events`，没有独立 stage 表、阶段级 timeout/cancel/resume；线上曾出现 check_app 后 run 长时间 running，下一步应补阶段状态机与超时/取消。

### 3.3.2 独立 QA Agent（自动编排，适用于任意应用，2048 只是一个 case）

**定位**：QA 是独立 Agent + 可被 Lead 通过 `qa_stage` 动态调用的 Stage 工具；不是 builder 自测。

**自动流程**
1. Lead 通过 `qa_stage(scope/focus/acceptance)` 调用独立 QA Stage（新应用 full；bug 修复 targeted）；平台不写死顺序；若产生新版本但未跑 QA，最终回复会被标记未验证；
2. QA 拿到**原始用户请求原文** + 当前项目（不依赖 builder 摘要），用独立上下文/角色/工具（DeepSeek quality）；
3. QA 只能：读项目/工作区；写 `app/tests/qa-*.test.js`（纯逻辑单测）与 `app/tests/e2e/qa-*.json`（通用 E2E 场景）；跑 `check_app`；**不能改业务源码、schema、删/弱化测试、提交**（工具级限制，非仅 prompt）；
4. `check_app` 对 QA 产物执行：单测（builder + QA）+ E2E 场景（jsdom + mock SDK）+ 专项验收（2048 方向/持久化）+ 运行时冒烟；
5. 通过 → 平台自动 `commit_version` 提交 QA 测试/场景（版本 +1），最终回复追加 QA 结果；失败 → QA 发现回给 Lead 修复（不得删除/弱化 QA 测试）→ 再跑一轮 QA；仍失败则 run 失败，不假装通过。
6. 时间线/Workflow：QA 是独立 worker 节点（独立 task、worker_started/finished），与 builder 分开呈现。

**E2E 场景（通用，不限 2048）**
- JSON DSL：`fill`（placeholder/label/aria/name/selector）、`click`（text/selector/nth）、`press`、`expectText`、`expectNoText`、`reload`、`wait`；`check_app` 用 jsdom + mock SDK 执行（含模拟刷新）；
- 同一场景可用真实 Chrome + 真实 API/DB 回放（`scripts/qa-e2e-scenarios.mjs` / `pnpm test:qa-hidden`）；
- 本地验证（动态 Stage 工具）：新应用——Lead 自己调 `plan_stage → 构建 worker → qa_stage(full)`（无硬编码钩子），QA 自动提交 v2；下一轮 bug 修复——Lead 跳过 plan，诊断后直接修改+补测试，未调 qa_stage 时平台在最终回复标记“未独立 QA 验证”，Workflow 显示 `qa skipped → finalize`；另一次改标题——Plan→Build v5→QA→v6→Finalize，QA 生成 5 个验收产物；真实浏览器回放 QA 场景 PASS。

**隐藏回归集（为什么"不可见"）**
- "不可见"= 对 Builder/QA Agent 不可见（不在 workspace/项目/prompt 中），**不是对用户/evaluator 保密**；存放在平台仓库 `qa/hidden/` 与平台门禁，用户/evaluator/CI 可见可审；
- 目的：① 防针对可见测试过拟合（builder 能改自己的测试，不能作为唯一 oracle）；② 打破"自证正确/错误相关性"（AAS/BOBA 等研究）；③ 复现 evaluator 反馈并做回归（防旧 bug 复发）；④ 保留一份独立于生成器的验收基线；与项目内可见 QA 测试互补，不替代用户验收；
- 当前：`qa/hidden/todo-crud.json`（真实浏览器：添加→刷新→完成→删除→DB 0 行，本地 PASS）；2048 方向/持久化/单测/冒烟门禁在平台 `src/lib/` 中（不进项目），真实浏览器回归 `MILO_2048_PROJECT_ID=<id> pnpm test:e2e`；`qa/hidden/README.md` 说明如何运行和扩展；
- 风险控制：隐藏用例必须与需求/验收标准可追溯，避免"隐藏陷阱"；每次 evaluator 反馈→新增/更新 spec；用户/评测方可以查看并运行。

**与业界对照（调研要点）**
- AAS（NeurIPS 2026 双 Agent）指出独立性分模型/上下文/激励三层；合成基准严重缺陷逃逸率 18.7%→5.1%，其中约 2/3 来自跨模型提供方独立；我们当前 QA 仍用 DeepSeek（同提供方），模型独立性未做，是明确差距；
- 生成-验证差距（ACL 2026）：更强生成≠更强无执行验证；我们要求 QA 跑单测/E2E/专项验收而不是只靠 review；
- CriticGPT/Momentic/Bugbot/CodeRabbit：独立 critic、clean-context 只允许反对、多轮/集成、证据核验；我们做了独立上下文+工具限制；未做多模型/多数投票与证据截图/录像；
- Replit Agent 3/Lovable/Devin：浏览器自测、自动写测试、test loops/playbook/CI；我们对应做 QA E2E 场景 + 真实浏览器 runner + 隐藏回归，但尚无云端浏览器矩阵、回滚/发布 E2E 尚未全固化。

**剩余差距**：跨模型/提供方 QA；QA E2E DSL 扩展（拖拽/画布/登录/路由/多步回滚）；真实浏览器 CI 矩阵；QA 质量度量（seeded defect 召回/误报/逃逸）；隐藏集扩展（回滚、发布页、投票、CRM）；QA 多轮/多数投票。

### 3.4 版本、发布与回滚

- `commit_version` 创建不可变版本（真实源码 `files` + 构建产物 `html` + 自动生成的 `src/api/` 接口层；旧项目为 `server/` 契约）；它和 `check_app` 都跑运行时冒烟检验，失败不建版本；`check_app` 本身不建版本。
- 版本历史、恢复、发布在构建台完成；「发布」由用户显式点击，公开页展示已发布版本；`commit_version` 本身不改变公开链接。
- 回滚只修改当前版本指针：**代码、`src/api/` 接口层随版本回退；schema 与数据不回滚**。
- 旧版单文件 HTML 项目的 `files = null`，继续可查看、回滚、发布；代码面板显示旧版虚拟视图。

### 3.5 执行过程与工作流

- 最新一轮默认折叠执行过程，展示 Milo 回复与内嵌版本卡；展开后按真实事件顺序展示 Milo（旁白 + 工具动作）与 worker（角色、目标、执行、总结）。
- 结束项区分“直接回答”“直接修改并回复”“汇总并回复”；Milo 直接调用文件工具/`commit_version` 也会识别为直接修改。
- 版本摘要与 worker 总结完整保留 Markdown；表格宽表横向滚动。
- 工作流画布：Milo + 实际 worker + 结束节点；按 worker 事件区间把重叠 worker 并排（并行），不重叠的进入下一层串行；Milo → worker 边标“创建”，组间“串行”，汇入“结束”标“完成/失败”；自动跟随最新运行；表达执行拓扑而非严格创建父子图。

### 3.6 错误处理

- 校验/构建错误由 `check_app` / `commit_version` 以文件/行级结构化错误返回，模型修复后重试；失败不创建半成品版本，工作区保留。
- Worker 失败（具备 app 能力但未成功 `commit_version`、运行异常、worker 上限、artifact 不存在等）会反馈给 Milo；失败任务保留记录；prompt 允许 Milo 带反馈重试一次。
- 运行失败写入 `agent_runs.status='failed'` 与 `error`，SSE 发 `run_failed`；用户消息保留，不伪造 assistant 回复。
- 当前没有重试/取消按钮；错误信息未做分类与用户友好化；未提交的工作区改动在 run 结束时丢弃。

### 3.7 关键取舍

| 取舍 | 原因 |
|---|---|
| 真实 Vite + React 多文件项目 | 满足“React 多文件项目 + 真实代码面板”；生成、校验、构建、版本、回滚统一围绕真实源码 |
| 工作区 + 显式 `commit_version` | 参考 Cline/Claude Code/Aider：局部修改用文件工具；`check_app` 先试构建；提交边界明确；版本不产生半成品 |
| 不开放 shell | 只允许受控构建；避免命令执行、依赖安装、网络与平台资源风险；`check_app`/`commit_version` 覆盖验证需求 |
| 平台托管后端 + 项目内 `src/api/` 接口层 | 真实 App API/Data API/独立 schema/发布由平台承载；项目内展示 request 函数与契约，模型可读可审；不为每个应用运行 Node 服务，也没有独立 `server/` |
| 不做登录 / 多用户 | 需求明确无需注册；采用单用户 Demo 假设；`visitorId` 仅用于每浏览器一票 |
| 写者串行、只读并行 | 工作区/版本只有一份，写者单写者；只读调查可并发；无并行写/冲突合并 |
| schema 只增不改 | 避免破坏生成应用数据结构；4 表 / 8 列覆盖常见小应用 |
| 不做 AI 自检 | 用确定性文件/import/AST/esbuild 校验替代 reviewer Agent；不保证功能完全正确，也不自动修复 |
| 回滚只回代码与契约 | 数据是真实用户数据，不能随版本回滚；修改后需重新发布 |

---

## 4. 当前完成程度

### 4.1 已完成

- **真实 React/Vite 项目生成**：12–15 个真实文件（`app/` 下 package.json、vite.config、index.html、src/main、App、components、game/use、CSS + `app/src/api/` 接口层）；平台 esbuild 构建；在线 2048 与电影节均已验证。
- **工作区 + 文件工具 + 版本**：`list_files / read_file / search_files / write_file / edit_file / delete_file / check_app / commit_version`；Milo 直接编辑与 worker 构建均走同一工作区；版本、回滚、旧版本兼容。
- **自动检验**：`check_app` / `commit_version` 内置 jsdom 运行时冒烟检验（挂载 + mock SDK + 方向键 + 安全按钮 + 错误捕获）；能复现并拦截线上 2048 v1 的“方向键崩溃”，失败时不创建版本；模型被要求在本次运行内修复后重试。
- **项目内 API 层（app 根布局）**：每个新项目自动带 `app/src/api/request.js`、`api.md`、`openapi.json`、`schema.json`；不再有 `frontend/`、`server/`；代码面板从 `app/` 直接开始、不显示项目名根节点、不加平台标签；旧 `app/frontend` 与根布局项目保持兼容。
- **版本/发布分离**：`commit_version` 只保存版本；UI「发布」更新公开页；已验证新 2048 / 电影节 v1、旧项目多版本与回滚。发布与状态刷新带自动重试（网络错误/502–504，最多 4 次退避）和明确提示，避免 Railway 重启/短时断连时只显示裸 “Failed to fetch”。
- **完整闭环**：需求 → Milo 判断 → 直接编辑或委派 → 工作区 → 校验/构建 → 版本 → 回滚 → 发布 → 公开页。
- **Agent 协作**：Milo 17 工具、worker 14 工具、白名单单一来源并有测试；只读并行、写者串行；过程旁白、真实时间线、工作流结束节点、自动跟随。
- **其他能力**：图片对话、中英文界面、虚拟 Code 视图、Data 面板、Markdown 表格、响应式小屏适配、sandbox 表单事件修复。

### 4.2 未实现项与已知限制

- **工作区在进程内存**：单实例 Railway；服务重启会丢失未提交改动；运行结束未提交改动丢弃；暂不支持跨 run 的未提交草稿。
- **无 shell / 任意依赖**：只支持 React / react-dom 与本地模块；不支持其他 npm 包、Tailwind、外部资源、自定义 Node 后端；服务端是平台注册式 App API + Data API；项目内 `src/api/` 是接口层，不是独立服务。
- **旧 HTML 项目**：可查看/回滚/发布；编辑需在 workspace 重建为 React 项目；不能直接改旧 HTML。
- **自动检验的边界**：现有“Plan/QA Stage 工具（动态调用）+ 生成项目单测 + 2048 方向/持久化验收 + QA E2E 场景 + jsdom 冒烟 + 真实浏览器隐藏回归 + 2048 E2E”；未运行 `qa_stage` 的新版本只标记未验证、不阻断；QA 仍为同提供方 DeepSeek；E2E DSL 不覆盖拖拽/画布/登录/路由/回滚全链路；隐藏集仅 todo + 平台 2048 门禁；测试与验收不能证明所有业务逻辑正确。`pnpm lint` 有既有错误；尚无重试/取消/流式输出。
- **无多用户 / 权限 / 限流 / 成本上限**：任何获取构建台地址的用户均可触发模型调用和修改项目。
- **Agent 路由依赖模型判断**：直接执行 vs 委派由 prompt 决策表与模型判断；worker 数量/拆分不完全确定；“意图不明确先澄清”未强制。
- **并发与拓扑**：只读可并行；writer 串行，无并行写/乐观锁/冲突回滚；工作流是执行拓扑，非严格创建父子图；实时并行组变化时已有节点可能不重新居中。
- **生成约束**：最多 30 文件 / 120K 字符每文件 / 400K 总计；schema 4 表 × 8 列；嵌套列表暂不支持（渲染为同级）；不支持图片、原始 HTML、task list；App API 目前是固定 CRUD 路由注册，暂不支持自定义 endpoint。
- **旧项目兼容**：更早的 `app/frontend/` 项目与根布局项目（`src/` + `server/`）保留原路径；新项目为 `app/` + `app/src/api/`；多套构建/版本路径都保留，避免破坏历史数据。
- **线上数据**：本地演示数据未迁移；线上存在历史项目，完整能力建议新建项目或使用两个已发布示例。

---

## 5. 关键验证

- **工程**：`pnpm build`、`tsc --noEmit`、`pnpm test:allowlist` 通过（Milo 17、worker 14；read=6、read+app=11、全能力=14；worker 无 `spawn_worker`）。
- **2048 重建验收（自动检验上线后，app 根布局）**：在最新部署后线上新建「2048 · 自动检验验收」，`app/` 下 16 个真实文件，无 `frontend/`/`server/`；v1 由 worker 生成并**通过 check_app 的构建 + 运行时冒烟**（无方向键崩溃），随后实测发现最高分持久化问题并在线修复到 v4：
  - v2：加载从 `created_at:asc` 改为 `score:desc`，最高分不再取旧行；row id 改 ref + 串行写，避免重复 create；
  - v3：`performMove` 改用 ref 保存最新 `board/score/bestScore/gameOver`，解决快速连按读到闭包旧值（内存 536 / 数据库 276）；
  - v4：把“每次新最高分都排队 PATCH”改为 `queuedBestRef + writingRef + flushBest` 的合并最新值写循环，解决快速连按 70 次时队列积压、刷新回退（776 → 456）。
  - **最终 v4 实测**：快速连按 70 次后最高分 536 → 刷新后仍为 536；`best_score` 仅 1 行；实际请求 `GET + PATCH /api/apps/:id/api/best_score`；无运行时报错；代码树 `app → src → api`，无项目名根节点；导出 zip 含 16 个文件；v4 已发布。
  - **教训**：自动冒烟只拦截运行时异常，不验证持久化/并发业务逻辑；v1 虽然通过冒烟，仍需要实测/修复，因此不能承诺“业务逻辑一次零错误”。
- **2048 直接编辑**：重建验收中 v2–v4 均由线上 Milo 直接 `read_file/edit_file → check_app（含冒烟）→ commit_version` 完成；旧项目上的标题/标签编辑、v1↔v2 回滚与手动发布也保留验证记录。
- **私人电影节 2026（最新部署后线上新写，app 根布局）**：`app/` 下 14 个真实文件（App、FilmCard、FilmForm、GenreFilter、ConfirmDialog、CSS 等 + `app/src/api/` 4 个）；无 `frontend/`/`server/`；初始《花样年华》（已看 5★）、《星际穿越》（未看）；import `list_films/create_films/update_films/delete_films`；实测 2 部、已看/均分/类型筛选、添加影片、评级、自定义删除确认弹窗与刷新保留（更早的 B 布局版本完成添加/删除流程验证）；测试数据已清理。
- **平台问题修复**：局部变量 `top` 误判 window.top、Next 动态 import 方向校验模块失败（改 VM 执行 CJS）；表单在 sandbox iframe 中因缺 `allow-forms` 被拦截；已为 AppFrame 增加 `allow-forms`，CSP 仍为 `form-action 'none'`；修复后电影节表单添加正常。
- **代码面板 / 项目内 API 层**：重建 2048 文件树**顶层直接是 `app/`**（无项目名根节点），`app` → `src` → `api`（`api.md`/`openapi.json`/`request.js`/`schema.json`）、`components`、`App.jsx`、`gameLogic.js`、`styles.css`；`app` 下 `index.html`/`package.json`/`vite.config.js`；没有 `frontend/`、`server/`、没有“平台托管”标签；`request.js` 显示 `list_best_score()` 等函数；`api.md` 按 `Method / Path / Request function / Underlying SDK` 列出注册路由；「导出项目」生成完整项目 zip（16 个文件）；旧根布局项目仍显示 `src/` + `server/`。
- **自动运行时冒烟检验**：对旧 2048 v1 的构建产物运行 smoke，稳定复现 `Runtime smoke test failed during keyboard interactions: TypeError: Cannot read properties of undefined (reading '0')`（与真实崩溃一致）；修复后的 v2 通过（1 个安全按钮）；电影节 v1 通过（8 个安全按钮）；`validateAndBuildProject` 集成验证 v1 失败、v2 通过；本地/线上 `check_app → commit_version` 实际执行并通过（重建 2048 v1–v4，16 文件；v4 已发布）。冒烟错误会阻止提交，需在本次运行内修复后重试。
- **生成单测 / 方向验收 / 平台修复**：
  - 本地测试先行：新 2048 在本地生成，Lead 自主委派 worker；worker 写 `app/tests/gameLogic.test.js` 并通过；固定棋盘四方向、合并、canMove 测试通过；`keyMap` ArrowLeft/Right/Up/Down 映射正确；UI 连按 60 次最高分 500、刷新保留、DB 仅 1 行；代码树可见 `app/tests/`；测试门禁/方向验收/冒烟均在 Next 本地服务实际执行通过。
  - 线上（部署后）新生成 `prj_9a707b34…`：15 个文件含 `app/tests/gameLogic.test.js`；v1 通过单测 + 方向验收 + 冒烟后提交并发布；连按 60 次最高分 444、刷新保留；`ArrowRight→right`、`ArrowDown→down` 正确；代码树含 `app/tests/`。
  - evaluator 反馈的 right/down 互换：检查全部带导出 move 的 2048 项目（6 个），仅 `prj_2f81de09` v1 与 `prj_12a45be7` v1 异常；均已在线修复为 v2 并发布，固定棋盘四方向 PASS；其余 4 个 PASS。
  - 平台 bug 修复：`top` 局部变量误报、Next 动态 import 失败（VM CJS 执行）；evaluator 反馈项目/本地/线上三轮验证。
  - 持久化验收（模拟延迟 + 40 次快速方向键 + 刷新）：线上新 2048 v1（3 行）被准确拦截并给出“必须单行”错误；旧 2048 v4 与本地 2048 v1 通过；线上 v1 按提示修复为 v2 后通过并发布。最终实测快速连按 70 次最高分 780，刷新 780，`best_score` 仅 1 行，实际请求 `GET + PATCH` 同一 id；无运行时报错；代码树 `app/tests/gameLogic.test.js` 可见。
  - 真实浏览器 E2E 回归 `pnpm test:e2e`：Puppeteer + 真实 API/DB，实测 2048 初始 780 → 快速连按 → 刷新 780 → DB 仅 1 行 780，PASS。
  - 尚未覆盖：独立 QA Agent、待办 CRUD/回滚/发布页的浏览器 E2E/CI；单测为 builder 自写；持久化验收目前只覆盖 2048 最高分。
- **动态 Stage 工具 / Guardrail / 工作流**：
  - 新应用（本地待办）：Lead 调用 `plan_stage` → 构建 worker → `qa_stage(full)` → QA 自动提交 v2；无自动 Plan/QA 前后钩子；Workflow 阶段条显示需求分析/独立 QA/收尾；QA 产出 2 个验收产物；
  - 下一轮 bug 修复：Lead 未调 plan，直接读码→修复→补测试→commit v3；未调 qa_stage，平台 Guardrail 在最终回复标记“未独立 QA 验证”，Workflow 显示 `qa skipped → finalize`（Lead 不再被强制走固定流程）；
  - 改标题 run：`plan_stage → build(v5) → qa_stage(R1) → v6 → finalize`，QA 生成 5 个验收产物；真实浏览器回放 QA 场景 PASS；隐藏 todo 回归 PASS；
  - 运行中/产物：带 Plan+QA 的功能变更运行中 4 节点 0 重叠（修复旧坐标保留）；Plan Agent 自注册 `type=markdown` /「空状态快捷键提示需求与方案」，QA Agent 自注册 `type=markdown` /「独立 QA 验收报告」；产物 tab 简约列表、纯文本 count、默认折叠，点击/全部展开/全部收起正常；Workflow 编排阶段横条已移除。
  - 仍缺：独立 stage 状态机/阶段级超时取消；QA 跳过时是否要更强门禁（当前仅标记未验证，不阻断）；跨模型 QA。
- **独立 QA Agent / E2E / 隐藏回归**：
  - 自动编排：本地待办改标题 run——Lead 提交 v3 → 自动 QA 阶段（独立 worker，DeepSeek quality）生成 3 个独立验收文件（`qa-title.test.js`、`qa-todoLogic.test.js`、`e2e/qa-title.json`）→ check_app（单测+E2E场景+冒烟）通过 → 平台自动提交 v4（19 文件）→ 最终回复附 QA 总结。
  - E2E 场景：jsdom+mock 执行待办「添加→刷新→标记完成→删除」PASS；故意错误断言 FAIL；真实 Chrome + 真实 API/DB 回放 QA 的 `qa-title.json` PASS；隐藏 `qa/hidden/todo-crud.json` 真实浏览器流程 PASS（含 DB 0 行断言）。
  - 说明：QA 仍用 DeepSeek；E2E 目前覆盖 jsdom 常见 DOM 流程 + 真实浏览器 runner；隐藏集当前为 todo + 平台 2048 门禁；回滚/发布页/跨模型 QA 尚未做。
- **App API 实测**：本地/线上 `GET /api/apps/:id/api/<table>`、`/count`、`/:id`，`POST`、`PATCH`、`DELETE`、`POST /:id/increment` 全部通过；404/未知端点返回结构化错误；新 2048 最高分经 `list_best_score/create_best_score/update_best_score` 持久化（线上 64 刷新保留）；电影节通过 `list_films/create_films/update_films/delete_films` 读写；`src/api/request.js` 每个 API 一个扁平函数。
- **版本/回滚**：旧项目 v1 ↔ v2 回滚正常；新项目版本、代码/接口层与 schema 随版本回退、数据不回滚；公开版本保持不变直到手动发布。
- **兼容性**：旧根布局 React 项目（`src/` + `server/`）与 `app/frontend` 项目保持可构建、可提交；旧单文件项目仍可预览；旧版本 `files = null` 走虚拟视图；新项目走 `app/` + `app/src/api/`。
- **发布网络抖动**：排查“人工发布 Failed to fetch”时复现到 Railway 短时连接重置（SSL EOF），publish 接口重试/curl 返回 200；已加客户端重试（4 次退避、20s/次超时、502–504 重试）、refreshState 重试与“网络连接中断/已发布但刷新失败”的明确提示；用请求拦截模拟连续 4 次失败验证：出现中文提示，解除后重试发布成功；用户新建的两个 2048 项目已发布并可访问。
- **线上状态**：首页、电影节公开页、2048 公开页、`/api/health`、`/api/projects`、`/api/apps/:id/api/...` 均正常；GitHub public。

---

## 6. 未来优化和优先级

### P1：可靠性与体验

1. **工作区持久化 + 草稿**：Redis/DB 存 staging workspace，支持跨 run 未提交改动、冲突提示与恢复；运行级隔离更稳。
2. **重试、取消与流式输出**：失败可重试、长任务可停止、最终回复流式输出；工具级错误分类与耗时/token 展示。
3. **真实浏览器 E2E 与 CI**：在 jsdom 冒烟之上增加 Playwright + 真实浏览器（布局/视觉/表单/存储/公开页）与 CI；覆盖文件工具、check/commit、版本、回滚、发布与旧项目兼容。
4. **访问与成本控制**：构建台口令或限流、模型调用配额与成本展示；移动端专项适配。
5. **工作流细节**：并行组实时重新居中；并行写与冲突处理。

### P2：进一步扩展

1. **受控服务端扩展**：在 App API 注册表里增加自定义 endpoint 并生成对应 request 函数，由平台统一运行时执行（仍然不为每个应用部署独立服务，也不引入 `server/` 目录）。
2. **并行写与冲突处理**：乐观锁、分支、合并、冲突回滚。
3. **多用户、工作区与权限**：登录、团队、项目归属。
4. **生成应用导出与独立部署**：下载完整源码项目、Git、独立域名；模板与分享；可选 AI reviewer / 修复循环；完整事件 trace 与回放。
5. **富文本与框架**：嵌套列表、图片、task list；可选 TypeScript 模板 / Tailwind（需扩展依赖白名单与构建配置）。

当前阶段不建议继续扩大功能范围，优先保证线上可访问、演示项目稳定、文档与链接准确。P1 中优先处理工作区持久化、重试/取消与 E2E；P2 待真实需求明确后再推进。

---

## 7. 交付链接

- **在线 Demo**：https://milo-production-953e7645.up.railway.app/
- **验收示例·私人电影节 2026（已发布）**：https://milo-production-953e7645.up.railway.app/p/prj_6cac7154-2de5-476b-85e1-6aba2874b783
- **React 2048 示例（已发布）**：https://milo-production-953e7645.up.railway.app/p/prj_9a707b34-be38-4873-8fa2-e3a82406a202
- **GitHub 源码（public）**：https://github.com/Sammmmmmmy/milo
- **简要说明文档（附件）**：`Milo-Atoms-Demo-Submission-Sam.pdf` / `.docx`
- **健康检查**：https://milo-production-953e7645.up.railway.app/api/health
