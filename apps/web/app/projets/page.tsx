import { Workspace } from "../../components/workspace";

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  return <Workspace projectSearch={typeof q === "string" ? q.slice(0, 200) : ""} />;
}
