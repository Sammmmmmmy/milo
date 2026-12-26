import HomeClient from "@/components/HomeClient";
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
  return <HomeClient projects={projects} />;
}
