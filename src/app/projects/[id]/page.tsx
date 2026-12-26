import { notFound } from "next/navigation";
import BuilderClient from "@/components/BuilderClient";
import { LanguageProvider } from "@/components/LanguageProvider";
import { getInitialLanguage } from "@/lib/language-server";
import { getProjectState } from "@/lib/repo";

export const dynamic = "force-dynamic";

export default async function ProjectPage(props: PageProps<"/projects/[id]">) {
  const { id } = await props.params;
  const searchParams = await props.searchParams;
  let state;
  try {
    state = await getProjectState(id);
  } catch (error) {
    console.error("Failed to load project", error);
  }
  if (!state) notFound();
  const initialPrompt =
    typeof searchParams.prompt === "string" ? searchParams.prompt : undefined;
  const initialLanguage = await getInitialLanguage();
  return (
    <LanguageProvider initialLanguage={initialLanguage}>
      <BuilderClient initialState={state} initialPrompt={initialPrompt} />
    </LanguageProvider>
  );
}
