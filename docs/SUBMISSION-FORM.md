# Milo — Atoms Demo 笔试提交文档 — Sam

## 在线 Demo

https://milo-production-953e7645.up.railway.app/

## GitHub

https://github.com/Sammmmmmmy/milo

> 姓名如需改成正式姓名，替换标题和各处 `Sam` 即可。

---

## 1. 一句话介绍

Milo 是一个用自然语言生成可运行 Web 应用的多 Agent 产品：主对话 Agent **Milo** 能自己改应用、改 schema、查数据，也能在任务变大或需要上下文隔离时动态创建 worker；生成的单文件应用拥有真实的 Postgres 数据、版本历史、回滚、发布和公开链接。

## 2. 实现思路与关键取舍

- **主对话 + 受限专家 worker（Claude Code 式 player-coach）**：Milo 是固定主对话 Agent，拥有完整 builder 工具：`read_current_app / commit_schema / write_app / save_artifact / query_app_data / spawn_worker`。局部小改、简单 schema 增量、数据问答由 Milo 直接完成；较大构建、深度审查、多工作流会委派 worker。Worker 是 fresh context + 能力白名单的专家，不能再创建 worker。
- **动态 worker**：worker 的 `roleTitle / objective / instructions / capabilities / reason / modelProfile` 由 Milo 在运行时生成，没有写死的角色名单；只拿自己的能力对应工具、项目状态和显式传入的 artifact。
- **真实数据 + 版本**：每个应用独立 Postgres schema（`app_<projectId>`），通过 `window.Molecule.db` 读写；每次成功 `write_app` 创建一个版本，支持回滚（只回代码）、发布和 `/p/<projectId>` 公开匿名访问。
- **真实并发**：只读 worker（`read / artifact / data`）可在同一 step 并行；带 `app / schema` 的写者与 Milo 自己的写入通过项目锁串行单写者；最多 3 个 active worker。
- **安全检查**：生成应用运行在 `sandbox="allow-scripts"` iframe；`write_app` 用 parse5 + acorn 做确定性校验；Milo 与 worker 共用同一套校验、版本、锁和事件；没有 AI 自检，也没有登录/鉴权。
- **真实时间线**：对话区展示 Milo 旁白、工具动作、worker 目标/执行/总结和结束；工作流画布按真实执行关系渲染（并行同层、串行链、结束节点），自动跟随最新 run。
- **关键取舍**：不做登录/多用户；单文件 HTML、schema 只增不改；写者串行、只读并行；不做 AI QA；回滚不回滚数据；部署从 Vercel 换到 Railway + Neon（Vercel +86 短信验证不可用）。

## 3. 当前完成程度

**已完成**

- ✅ 在线 Demo、GitHub 公开仓库、Railway + Neon 部署；`/api/health` 和 `/api/projects` 正常。
- ✅ 真实生成与持久化：投票 / 阅读清单 / 待办 / 书签 / 电影网站等应用；Postgres 建表、SDK 读写、刷新保留。
- ✅ 版本历史、回滚、发布、公开页；对话图片上传、中英文界面、虚拟 Code 视图、Data 面板、工作流画布。
- ✅ 真实时间线 + Milo 过程旁白；直接编辑 / 直接回答 / 委派 worker 都能在时间线区分；工作流有开始、并行/串行关系、结束节点。
- ✅ 工具白名单单一来源 + `pnpm test:allowlist`；Milo 8 个工具、worker 7 个工具，worker 永不包含 `spawn_worker`。
- ✅ Markdown 报告支持表格（宽表横向滚动）、分隔线、引用、链接、标题；不再把表格显示为原文。

**未做 / 已知限制**

- ❌ 无自动化 E2E 测试套件（目前是 build、tsc、白名单测试 + 手动/脚本验证）；`pnpm lint` 仍有既有错误。
- ❌ 无重试 / 取消按钮；错误信息偏原始；无多用户 / 权限 / 限流 / 成本上限。
- ❌ 写者仍串行，不做并行写 / 分支合并 / 冲突回滚；工作流画布表达执行拓扑，不严格区分“谁创建谁”。
- ❌ 直接改 vs 委派依赖 prompt 决策 + 模型判断，worker 数量和拆分不完全确定；模糊请求“先问一句”未强制。
- ❌ 旧 run 没有过程旁白（`lead_note` 只对新 run 生效）；旧数据不补；工作流画布并行组实时补 worker 时可能不重新居中。
- ❌ 生成应用仅单文件 HTML、无外部资源/网络、schema 只增、最多 4 表/8 列、无 FK；嵌套列表会拍平、不支持图片/原始 HTML/task list。

## 4. 未来优化和优先级

**P0：交付完善**
- 确认正式姓名；确认 GitHub public；按回收处要求贴好 Demo / GitHub 链接；附上简要说明文档。
- 线上清理/固定演示数据，演示前新建一个线上应用并发布，验证无痕浏览器可访问。

**P1：可靠性与体验**
- 失败重试 / 取消 / 流式输出；错误分类与可观测性（工具级失败、耗时、token）。
- 自动化 E2E + CI；访问口令/限流/成本上限；对话历史回放与移动端专项适配。

**P2：更有野心的延展**
- 并行写 + 乐观锁 / 合并 / 冲突回滚；多用户 / 工作区 / 权限。
- 生成应用独立部署 / 导出多文件 / Git；模板与分享；可选 AI reviewer / 修复循环；完整事件 trace 与回放。

## 5. 交付链接（贴至原文档末尾 / 回收处）

- **在线 Demo**：https://milo-production-953e7645.up.railway.app/
- **GitHub 源码（public）**：https://github.com/Sammmmmmmy/milo
- **简要说明文档（附件）**：`Milo-Atoms-Demo-Submission-Sam.docx` / `.pdf`；Markdown 源稿 `docs/SUBMISSION.md`
- **健康检查**：https://milo-production-953e7645.up.railway.app/api/health

## 6. 在线测试建议（给评审）

1. 打开 Demo 首页，新建一个应用（例如“团队投票应用：创建投票、添加选项、投票并查看结果”），等待生成。
2. 展开「执行过程」，观察 Milo 的过程旁白、工具动作、worker 或直接编辑；在「工作流」查看拓扑（并行同层 / 串行链 / 结束节点）。
3. 发一条局部修改（如“把标题改成……并把按钮文案改成……”），观察 Milo 直接改；再试一条涉及新表/大的需求，观察委派 worker。
4. 打开发布后的 `/p/<projectId>` 公开链接，验证数据持久化与匿名访问。

## 7. AI 工具使用说明（可选）

- 使用模型：`deepseek-v4-pro`（Milo / 代码与审查 worker）、`deepseek-v4-flash`（fast worker，可选）、`deepseek-v4-flash-vision-exp`（含图片对话）。
- 调用方式：Vercel AI SDK 7 `ToolLoopAgent` 工具循环；用量记录在 `agent_runs.usage` / `agent_tasks.usage`，可在 Data / 运行记录查看。
- 未单独导出账单截图；如回收处要求 AI 工具账单，可从 DeepSeek 控制台导出后附上。

---

> 提交前检查：姓名已替换；GitHub 为 public；Demo 可访问；本文档与简要说明文档已附到回收处；如需要，补上 AI 账单。
