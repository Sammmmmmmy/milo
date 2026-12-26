export type Language = "en" | "zh";

export const LANGUAGE_COOKIE = "molecule-lang";

export function normalizeLanguage(value: unknown): Language {
  return value === "zh" ? "zh" : "en";
}

const zh: Record<string, string> = {
  // Home
  "Atoms-style app builder": "Atoms 风格应用生成器",
  "Dynamic Lead + workers": "动态 Lead + Workers",
  "Real Postgres": "真实 Postgres",
  "Describe it. A Lead agent decides who builds it.": "描述需求，Lead 决定由谁来完成。",
  "Turn an idea into a": "把想法变成",
  "working web app": "可用的 Web 应用",
  "Molecule creates the app, gives it a real Postgres schema and lets you iterate with version history, rollback and a public link. No login required.":
    "Molecule 负责生成应用、分配真实的 Postgres schema，并支持版本迭代、回滚和公开链接。无需登录。",
  "Describe the app you want to build…": "描述你想做的应用…",
  "App name (optional)": "应用名称（可选）",
  "Build my app": "生成应用",
  "Creating…": "创建中…",
  "A team poll app where people create polls, add options, vote and see results.":
    "团队投票应用：创建投票、添加选项、投票并查看结果。",
  "A lightweight CRM for tracking leads, notes and next follow-ups.":
    "轻量 CRM：跟进线索、记录备注和下一次联系。",
  "A personal reading list with ratings and notes, all saved in the database.":
    "个人阅读清单：评分与笔记，全部保存在数据库。",
  "Your apps": "你的应用",
  "Every app gets its own Postgres schema, versions and public link.":
    "每个应用都有独立的 Postgres schema、版本历史和公开链接。",
  "1 app": "1 个应用",
  "{count} apps": "{count} 个应用",
  "Nothing built yet. Describe an app above to get started.":
    "还没有应用。在上方描述一个应用开始吧。",
  draft: "草稿",
  "published v{n}": "已发布 v{n}",
  unpublished: "未发布",
  "Updated {date}": "更新于 {date}",
  "Describe the app you want first.": "请先描述你想做的应用。",
  "Could not create the app": "创建应用失败",
  "Switch language": "切换语言",

  // Builder chrome
  "current v{n}": "当前 v{n}",
  "no version yet": "暂无版本",
  "Public link ↗": "公开链接 ↗",
  "Public link": "公开链接",
  Published: "已发布",
  "Publish v{n}": "发布 v{n}",
  "Publishing…": "发布中…",
  Agents: "智能体",
  Lead: "Lead",
  "Working Process": "执行过程",
  Live: "实时",
  "Lead is starting…": "Lead 正在启动…",
  "Tell the Lead what to build. It will create the app, commit a schema, and produce a version you can preview, publish, and roll back.":
    "告诉 Lead 你想做什么。它会创建应用、提交数据模型，并生成可预览、发布和回滚的版本。",
  "Ask for a change, or describe a new app…": "提出修改，或描述一个新应用…",
  Image: "图片",
  "Attach image": "添加图片",
  "Remove image": "移除图片",
  "Up to 4 images per message": "每条消息最多 4 张图片",
  "Unsupported image type": "不支持的图片格式",
  "Image is too large": "图片过大",
  "Could not read image": "无法读取图片",
  "Enter to send · Shift+Enter for a new line": "Enter 发送 · Shift+Enter 换行",
  Send: "发送",
  "Building…": "生成中…",
  "Starting agent run…": "正在启动 Agent…",
  "Lead is planning…": "Lead 正在规划…",
  "Lead is using {tool}…": "Lead 正在调用 {tool}…",
  'Worker "{role}" is working…': "Worker「{role}」正在工作…",
  "Worker is calling {tool}…": "Worker 正在调用 {tool}…",
  'Worker "{role}" finished.': "Worker「{role}」已完成。",
  'Worker "{role}" needs attention.': "Worker「{role}」需要注意。",
  "Version v{n} created.": "版本 v{n} 已创建。",
  "Run complete.": "运行完成。",
  "Lead →": "Lead →",
  "Spawned worker": "已创建 worker",
  Worker: "Worker",
  "Artifact saved": "产物已保存",
  "Schema committed · revision {rev} · {count} tables": "数据模型已提交 · 修订 {rev} · {count} 张表",
  "Version v{n} created": "版本 v{n} 已创建",
  Preview: "预览",
  "{bytes} bytes": "{bytes} 字节",
  "Worker finished": "Worker 已完成",
  "Worker needs attention": "Worker 需要注意",
  "Run failed": "运行失败",
  Code: "代码",
  Data: "数据",
  Versions: "版本",
  "viewing v{n}": "正在查看 v{n}",
  current: "当前",
  "not current": "非当前",
  published: "已发布",
  "No app yet": "还没有应用",
  "Send a prompt in the chat. The Lead will spawn a worker, and the generated app will appear here.":
    "在聊天中发送需求。Lead 会创建 worker，生成的应用会显示在这里。",
  "{chars} characters · HTML/CSS/JS": "{chars} 个字符 · HTML/CSS/JS",
  "App database": "应用数据库",
  "Schema revision {revision}. Every table also has automatic id and created_at columns.":
    "数据模型修订 {revision}。每张表还自动包含 id 和 created_at 列。",
  "No schema committed yet. Ask the Lead to build an app with persistent data.":
    "还没有提交数据模型。让 Lead 生成一个带持久化数据的应用。",
  columns: "列",
  auto: "自动",
  "Version history": "版本历史",
  "Every successful write_app creates a version. Restoring changes code only; the database and schema are not rolled back. Publish the current version to update the public link.":
    "每次成功调用 write_app 都会创建一个版本。恢复只回滚代码；数据库和数据模型不会回滚。发布当前版本可更新公开链接。",
  "No versions yet.": "还没有版本。",
  "No summary.": "暂无摘要。",
  View: "查看",
  "Restore as current": "设为当前版本",
  "{chars} chars": "{chars} 字符",
  "No version yet.": "还没有版本。",
  "No app yet.": "还没有应用。",
  "Loading app…": "正在加载应用…",
  "Single-file app · virtual view": "单文件应用 · 虚拟视图",
  "Project files": "项目文件",
  Copy: "复制",
  Copied: "已复制",
  Download: "下载",
  "Download app": "下载应用",
  "Assets": "素材",
  "Virtual view: styles.css and app.js are extracted from index.html; the single HTML file is the only build artifact.":
    "虚拟视图：styles.css 与 app.js 从 index.html 中提取；唯一构建产物是单文件 HTML。",
  "No file selected.": "未选择文件。",
  "Molecule · dynamic Lead + worker agents · Vercel AI SDK · DeepSeek · Postgres":
    "Molecule · 动态 Lead + worker agents · Vercel AI SDK · DeepSeek · Postgres",
  "Could not publish": "发布失败",
  "Could not restore version": "恢复版本失败",
  "Something went wrong": "出现了问题",

  // Capabilities / tool names / artifact kinds
  read: "读取",
  artifact: "产物",
  schema: "数据模型",
  app: "应用",
  data: "数据",
  spawn_worker: "创建 worker",
  read_project_state: "读取项目状态",
  read_artifact: "读取产物",
  save_artifact: "保存产物",
  commit_schema: "提交数据模型",
  write_app: "写入应用",
  query_app_data: "查询应用数据",
  requirements: "需求",
  architecture: "架构",
  data_model: "数据模型",
  design: "设计",
  note: "备注",

  // Dynamic workflow page
  Workflow: "工作流",
  "View workflow": "查看工作流",
  "Dynamic workflow": "动态工作流",
  Builder: "构建台",
  Runs: "运行记录",
  Refresh: "刷新",
  "Refreshing…": "刷新中…",
  "Run #{n}": "运行 #{n}",
  Succeeded: "成功",
  Failed: "失败",
  Running: "运行中",
  Duration: "耗时",
  Tokens: "Token",
  Started: "开始",
  "Generated at runtime": "运行时动态生成",
  "Fixed orchestrator": "固定编排者",
  "plans, delegates, reviews": "规划、分派、验收",
  "Dynamic team": "动态团队",
  "Worker roles are generated by the Lead at runtime for each run.":
    "Worker 角色由 Lead 在每次运行时动态生成。",
  "No workers spawned. The Lead handled this run directly.":
    "没有创建 worker，Lead 直接处理了这次请求。",
  "Answered directly": "直接回答",
  "1 worker": "1 个 worker",
  "{count} workers": "{count} 个 worker",
  Direct: "直接处理",
  "1 run": "1 次运行",
  "{count} runs": "{count} 次运行",
  "No runs yet. Start a chat in the builder.":
    "还没有运行记录。去构建台发起一次对话。",
  "No tool calls": "无工具调用",
  "Worker summary": "Worker 总结",
  "Lead's final reply": "Lead 最终回复",
  "Waiting for the Lead to reply…": "等待 Lead 回复…",
  Timeline: "执行时间线",
  "Run started": "运行开始",
  "Lead replied": "Lead 回复",
  "Run finished": "运行结束",
  Outputs: "产出",
  "View in builder": "在构建台中查看",
  "No artifacts": "无产物",
  "Schema revision {n}": "数据模型修订 {n}",
  "Image only": "仅图片",
  "Error": "错误",
  "Run is still in progress. This page refreshes automatically.":
    "本次运行仍在进行，页面会自动刷新。",
  "{count} steps": "{count} 步",
  "Lead / worker activity": "Lead / Worker 活动",
  "Lead orchestration": "Lead 编排",
  Serial: "串行",
  "Serial execution": "串行",
  "Single writer": "单写者",
  "Worker tasks": "Worker 任务",
  "Waiting for the worker…": "Worker 正在处理…",
  "No summary yet.": "还没有总结。",
  "Click a node for details": "点击节点查看详情",
  Prompt: "用户请求",
  "Auto follow latest": "自动跟随",
  "Full page": "全屏",
  "Infinite canvas": "无限画布",
  "Drag to pan · scroll to zoom · click a node for details":
    "拖拽平移 · 滚轮缩放 · 点击节点查看详情",
  "Workflow is loading…": "正在加载工作流…",
  "Could not load workflow": "加载工作流失败",
  Retry: "重试",
  "No runs yet. Start a chat to see the dynamic workflow.":
    "还没有运行记录。先发起一次对话查看动态工作流。",
  spawns: "创建",
  Close: "关闭",
  "Node details": "节点详情",
  Version: "版本",
  "Version v{n}": "版本 v{n}",
  Tools: "工具",
  Artifacts: "产物",
  "No activity recorded.": "暂无活动记录。",
  Objective: "任务目标",
  "No tool calls yet": "还没有工具调用",
  "No final reply.": "没有最终回复。",
  "Data model": "数据模型",
  "Could not refresh workflow": "刷新失败",

  // Public page / app frame
  " is not published yet": " 尚未发布",
  "Open the builder, create a version and press Publish to make this link public.":
    "打开构建台，创建一个版本并点击发布，即可让这个链接公开访问。",
  "Open builder": "打开构建台",
};

export function translate(
  language: Language,
  key: string,
  vars?: Record<string, string | number>,
): string {
  const template = language === "zh" ? (zh[key] ?? key) : key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = vars[name];
    return value === undefined ? `{${name}}` : String(value);
  });
}

export function formatDateTime(value: string, language: Language): string {
  try {
    return new Date(value).toLocaleString(language === "zh" ? "zh-CN" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}
