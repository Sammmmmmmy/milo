import { dbQuery } from "@/lib/db";

export const dynamic = "force-dynamic";

function safeMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://[redacted]").slice(0, 300);
}

export async function GET() {
  const hasDatabaseUrl = Boolean(process.env.DATABASE_URL);
  const hasDeepSeekKey = Boolean(process.env.DEEPSEEK_API_KEY);
  const hasVisionModel = Boolean(process.env.VISION_MODEL);
  const nodeEnv = process.env.NODE_ENV ?? "unknown";

  if (!hasDatabaseUrl) {
    return Response.json(
      {
        ok: false,
        stage: "env",
        error: "DATABASE_URL is not set",
        env: { hasDatabaseUrl, hasDeepSeekKey, hasVisionModel, nodeEnv },
      },
      { status: 500 },
    );
  }

  try {
    await dbQuery("select 1 as ok");
    return Response.json({
      ok: true,
      stage: "database",
      env: { hasDatabaseUrl, hasDeepSeekKey, hasVisionModel, nodeEnv },
    });
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String((error as { code?: unknown }).code ?? "")
        : "";
    console.error("[api/health] database check failed", error);
    return Response.json(
      {
        ok: false,
        stage: "database",
        error: "Database connection failed",
        code: code || undefined,
        message: safeMessage(error),
        env: { hasDatabaseUrl, hasDeepSeekKey, hasVisionModel, nodeEnv },
      },
      { status: 500 },
    );
  }
}
