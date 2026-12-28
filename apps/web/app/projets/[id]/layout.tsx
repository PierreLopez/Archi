import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Workspace } from "../../../components/workspace";

export default async function ProjectLayout({ children, params }: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) notFound();
  return <Workspace projectId={id}>{children}</Workspace>;
}
