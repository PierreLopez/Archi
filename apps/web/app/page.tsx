import { SignInForm } from "../components/auth";

export default async function Home({ searchParams }: {
  searchParams: Promise<{ next?: string | string[]; active?: string }>;
}) {
  const { next, active } = await searchParams;
  const destination = typeof next === "string" && (next === "/projets/nouveau" || next === "/parametres" || /^\/projets\/[0-9a-f-]{36}(?:\/(?:informations|travaux|lots|estimation|historique))?$/i.test(next)
    || /^\/references(?:\/(?:nouveau|importer|[0-9a-f-]{36}))?$/i.test(next))
    ? next : "/projets";
  return <SignInForm destination={destination} activated={active === "1"} />;
}
