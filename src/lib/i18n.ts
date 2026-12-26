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
  "No assets yet. Inline SVG and data-URI images will appear here.":
    "暂无素材。应用中的内联 SVG / data-URI 图片会显示在这里。",
  "Assets": "素材",
  "Binary asset (inline data URI)": "二进制素材（内联 data URI）",
  "Virtual view: styles.css and app.js are extracted from index.html; the single HTML file is the only build artifact.":
    "虚拟视图：styles.css 与 app.js 从 index.html 中提取；唯一构建产物是单文件 HTML。",
  "This file is generated for the code viewer.": "此文件由代码视图生成。",
  "No preview.": "暂无预览。",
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
