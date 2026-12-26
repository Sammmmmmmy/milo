import { notFound } from "next/navigation";
import { LanguageProvider } from "@/components/LanguageProvider";
import WorkflowClient from "@/components/WorkflowClient";
import { getInitialLanguage } from "@/lib/language-server";
import { getProject, getProjectWorkflow } from "@/lib/repo";

export const dynamic = "force-dynamic";

export default async function WorkflowPage(props: PageProps<"/projects/[id]/workflow">) {
  const { id } = await props.params;
  const project = await getProject(id);
  if (!project) notFound();
  const [runs, initialLanguage] = await Promise.all([
    getProjectWorkflow(id),
    getInitialLanguage(),
  ]);
  return (
    <LanguageProvider initialLanguage={initialLanguage}>
      <WorkflowClient projectId={id} projectName={project.name} initialRuns={runs} />
    </LanguageProvider>
  );
}
