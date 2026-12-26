import { ensurePlatformSchema, dbQuery } from "../src/lib/db";

async function main() {
  try {
    process.loadEnvFile(".env");
  } catch {}
  await ensurePlatformSchema();
  const tables = await dbQuery<{ table_name: string }>(
    "select table_name from information_schema.tables where table_schema = 'public' order by table_name",
  );
  console.log("platform tables:", tables.map((t) => t.table_name).join(", "));
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
