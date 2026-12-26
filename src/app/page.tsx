import HomeClient from "@/components/HomeClient";
import { LanguageProvider } from "@/components/LanguageProvider";
import { getInitialLanguage } from "@/lib/language-server";
import { listProjects } from "@/lib/repo";
import type { ProjectSummary } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let projects: ProjectSummary[] = [];
  try {
    projects = await listProjects();
  } catch (error) {
    console.error("Failed to list projects", error);
  }
  const initialLanguage = await getInitialLanguage();
  return (
    <LanguageProvider initialLanguage={initialLanguage}>
      <HomeClient projects={projects} />
    </LanguageProvider>
  );
}
