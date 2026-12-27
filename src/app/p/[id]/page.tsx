import Link from "next/link";
import { notFound } from "next/navigation";
import AppFrame from "@/components/AppFrame";
import { LanguageProvider } from "@/components/LanguageProvider";
import { translate } from "@/lib/i18n";
import { getInitialLanguage } from "@/lib/language-server";
import { getProject, getPublishedApp } from "@/lib/repo";

export const dynamic = "force-dynamic";

export default async function PublicAppPage(props: PageProps<"/p/[id]">) {
  const { id } = await props.params;
  const project = await getProject(id);
  if (!project) notFound();
  const published = await getPublishedApp(id);
  const initialLanguage = await getInitialLanguage();

  if (!published) {
    return (
      <LanguageProvider initialLanguage={initialLanguage}>
      <main className="flex min-h-screen items-center justify-center bg-slate-50 px-5">
        <div className="w-full max-w-md rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200">
          <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-amber-50 text-2xl">
            🚧
          </div>
          <h1 className="text-xl font-bold text-slate-900">
            {project.name}
            {translate(initialLanguage, " is not published yet")}
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            {translate(
              initialLanguage,
              "Open the builder, create a version and press Publish to make this link public.",
            )}
          </p>
          <Link
            href={`/projects/${project.id}`}
            className="mt-6 inline-flex items-center justify-center rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            {translate(initialLanguage, "Open builder")}
          </Link>
        </div>
      </main>
      </LanguageProvider>
    );
  }

  return (
    <LanguageProvider initialLanguage={initialLanguage}>
      <main className="h-dvh w-full overflow-hidden bg-white">
        <AppFrame
          html={published.version.html}
          projectId={project.id}
          schema={published.version.schemaSnapshot}
          className="h-full w-full"
        />
      </main>
    </LanguageProvider>
  );
}
