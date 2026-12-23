import { notFound } from "next/navigation";
import { Workspace } from "../../../components/workspace";

export default async function ProjectPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();
  const { q } = await searchParams;
  return <Workspace projectId={id} projectSearch={typeof q === "string" ? q.slice(0, 200) : ""} />;
}
