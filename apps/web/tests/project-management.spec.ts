import { expect, test } from "@playwright/test";
import { signOut } from "./helpers/workspace";

const draft = {
  id: "11111111-1111-1111-1111-111111111111", name: "Maison des Érables", address: "12 rue des Jardins, 75000 Paris",
  area_m2: "80.25", property_type: "Maison", status: "draft", updated_at: "2026-12-21T11:00:00Z",
  budget_ht: null, fees_ht: null,
};
const estimated = {
  ...draft, id: "22222222-2222-2222-2222-222222222222", name: "Atelier de la Verrière",
  address: "8 rue des Verriers, 94160 Saint-Mandé", area_m2: "130", status: "in_progress",
  budget_ht: "185500.50", fees_ht: "0.00", updated_at: "2026-12-22T11:00:00Z",
};

test("une longue liste défile sans déplacer la recherche ni la navigation", async ({ page }) => {
  const projects = Array.from({ length: 24 }, (_, index) => ({
    ...draft, id: `project-${index + 1}`, name: `Projet témoin ${index + 1}`,
  }));
  await page.route("**/api/projects", route => route.fulfill({ json: projects }));
  await page.goto("/projets");
  const list = page.getByRole("region", { name: "Liste des projets" });
  const toolbar = page.getByRole("searchbox", { name: "Rechercher un projet" });
  const navigation = page.getByText("Archi", { exact: true });
  await expect(list.getByRole("listitem")).toHaveCount(24);
  const searchPosition = await toolbar.boundingBox();
  const navigationPosition = await navigation.boundingBox();
  await page.screenshot({ path: test.info().outputPath("projets-liste-longue.png") });

  await list.press("End");
  await expect(list.getByRole("link", { name: "Projet témoin 24" })).toBeInViewport();
  expect(await list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  expect(await toolbar.boundingBox()).toEqual(searchPosition);
  expect(await navigation.boundingBox()).toEqual(navigationPosition);
  await expect(page.getByRole("link", { name: "Créer un projet" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(page.viewportSize()!.height);
  await page.screenshot({ path: test.info().outputPath("projets-liste-en-bas.png") });

  await toolbar.fill("Projet témoin 1");
  await expect(list.getByRole("listitem")).toHaveCount(11);
  await expect(list.getByRole("link", { name: "Projet témoin 1", exact: true })).toBeInViewport();
  expect(await list.evaluate(element => element.scrollTop)).toBe(0);
});

test("lire les montants, rechercher et retrouver le filtre au retour", async ({ page }) => {
  await page.route("**/api/projects", route => route.fulfill({ json: [estimated, draft] }));
  await page.route(`**/api/projects/${draft.id}/overview`, route => route.fulfill({ json: { ...draft, current_estimate: null } }));
  await page.route("**/api/auth/sign-out", route => route.fulfill({ status: 204 }));
  await page.goto("/projets");
  const rows = page.getByRole("listitem");
  await expect(rows.first()).toContainText(estimated.name);
  await expect(rows.first()).toContainText(estimated.address);
  await expect(rows.first()).toContainText("Budget courant HT");
  await expect(rows.first()).toContainText("130 m²");
  await expect(rows.first()).toContainText(/185\s500,50\s€ HT/);
  await expect(rows.first()).toContainText(/0,00\s€ HT/);
  await expect(rows.first()).toContainText("22 déc. 2026");
  await expect(rows.last().getByText("Non calculé", { exact: true })).toHaveCount(2);
  const { width } = page.viewportSize()!;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  if (width >= 1440 && width <= 1600) {
    const row = await rows.first().boundingBox();
    expect(row?.width).toBeGreaterThan(1050);
    expect(width - (row!.x + row!.width)).toBeLessThan(70);
  }
  await page.screenshot({ path: test.info().outputPath("projets.png"), fullPage: true });

  const search = page.getByRole("searchbox", { name: "Rechercher un projet" });
  await search.fill("erables");
  await expect(rows).toHaveCount(1);
  await expect(page).toHaveURL(/\/projets$/);
  await rows.first().getByRole("link", { name: draft.name }).click();
  await expect(page.getByRole("heading", { name: draft.name })).toBeVisible();
  await page.getByRole("link", { name: "Retour aux projets" }).click();
  await expect(search).toHaveValue("erables");
  await page.reload();
  await expect(search).toHaveValue("erables");
  await search.fill("absent");
  await expect(page.getByRole("status")).toHaveText("Aucun projet trouvé.");
  await page.screenshot({ path: test.info().outputPath("projets-recherche-vide.png") });
  await page.getByRole("button", { name: "Effacer la recherche" }).click();
  await expect(search).toBeFocused();
  await expect(rows).toHaveCount(2);
  await search.fill("erables");
  await signOut(page);
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
  await page.goto("/projets");
  await expect(search).toHaveValue("");
});

test("récupérer après une erreur de chargement et créer un premier projet", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/projects", route => route.fulfill(++requests === 1 ? { status: 503 } : { json: [] }));
  await page.goto("/projets");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Impossible de charger les projets.");
  await page.screenshot({ path: test.info().outputPath("projets-erreur.png") });
  await page.getByRole("button", { name: "Réessayer" }).click();
  await expect(page.getByText("Aucun projet enregistré.")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("projets-vides.png") });
  await page.getByRole("link", { name: "Créer un projet" }).click();
  await expect(page.getByRole("heading", { name: "Nouveau projet" })).toBeVisible();
});

test("modifier le statut, signaler un échec et conserver le statut après rechargement", async ({ page }) => {
  let project = draft;
  let attempts = 0;
  const pending = { finish: () => {} };
  const responseReady = new Promise<void>(resolve => { pending.finish = resolve; });
  await page.route("**/api/projects", route => route.fulfill({ json: project.status === "draft" ? [estimated, project] : [project, estimated] }));
  await page.route(`**/api/projects/${draft.id}/status`, async route => {
    expect(route.request().method()).toBe("PATCH");
    const change = route.request().postDataJSON();
    expect(change).toEqual({ status: "sent" });
    if (++attempts === 1) {
      await responseReady;
      return route.fulfill({ status: 503 });
    }
    const updated_at = "2026-12-23T11:00:00Z";
    project = { ...project, ...change, updated_at };
    return route.fulfill({ json: { ...change, updated_at } });
  });
  await page.goto("/projets");
  const status = page.getByLabel(`Statut de ${draft.name}`);
  await expect(status.locator("option")).toHaveText(["Brouillon", "En cours", "Envoyée au client", "Acceptée", "Refusée", "Archivée"]);
  await status.focus();
  await status.selectOption("sent");
  await expect(page.getByLabel(`Supprimer ${draft.name}`)).toBeDisabled();
  pending.finish();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Impossible de modifier le statut");
  await expect(status).toHaveValue("draft");
  await expect(status).toBeFocused();
  await status.selectOption("sent");
  await expect(page.getByRole("status")).toHaveText("Statut enregistré.");
  await expect(page.getByRole("listitem").first()).toContainText(draft.name);
  await expect(status).toHaveValue("sent");
  await page.reload();
  await expect(status).toHaveValue("sent");
});

test("annuler au clavier, puis confirmer une suppression avec nouvelle tentative", async ({ page, isMobile }) => {
  let attempts = 0;
  await page.route("**/api/projects", route => route.fulfill({ json: attempts === 2 ? [] : [draft] }));
  await page.route(`**/api/projects/${draft.id}`, route => {
    expect(route.request().method()).toBe("DELETE");
    return route.fulfill({ status: ++attempts === 1 ? 503 : 204 });
  });
  await page.goto("/projets");
  const remove = page.getByRole("button", { name: `Supprimer ${draft.name}` });
  const dialog = page.getByRole("dialog");
  const actions = page.getByLabel(`Actions pour ${draft.name}`);
  await expect(remove).toBeHidden();
  await actions.press("Enter");
  await expect(remove).toBeVisible();
  await remove.press("Escape");
  await expect(actions).toBeFocused();
  await expect(remove).toBeHidden();
  await actions.click();
  await page.getByRole("heading", { name: "Projets" }).click();
  await expect(remove).toBeHidden();
  if (isMobile) {
    await actions.tap();
    await remove.tap();
  } else {
    await actions.click();
    await remove.click();
  }
  await expect(dialog.getByRole("button", { name: "Annuler" })).toBeFocused();
  await expect(dialog).toContainText(draft.name);
  await page.screenshot({ path: test.info().outputPath("projets-suppression.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(actions).toBeFocused();
  await expect(remove).toBeHidden();
  expect(attempts).toBe(0);

  await actions.click();
  await remove.click();
  await dialog.getByRole("button", { name: "Supprimer définitivement" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Impossible de supprimer le projet.");
  await dialog.getByRole("button", { name: "Supprimer définitivement" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status")).toHaveText("Projet supprimé.");
  await expect(page.getByRole("link", { name: "Créer un projet" })).toBeFocused();
  await page.reload();
  await expect(page.getByText("Aucun projet enregistré.")).toBeVisible();
});

test("la création identifie le projet et protège le retour avec des champs saisis", async ({ page }) => {
  let writes = 0;
  await page.route("**/api/projects", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: [] });
    writes++;
    return route.fulfill({ status: 503 });
  });
  await page.goto("/projets/nouveau");
  await expect(page.getByRole("heading", { name: "Nouveau projet" })).toBeVisible();
  await expect(page.locator('[aria-current="step"]')).toHaveText(/Projet/);
  await expect(page.getByText(/Étape 1 sur 4/)).toBeVisible();
  const back = page.getByRole("link", { name: "Retour aux projets" });
  await page.screenshot({ path: test.info().outputPath("nouveau-projet.png") });
  await back.click();
  await expect(page).toHaveURL(/\/projets$/);
  await page.getByRole("link", { name: "Créer un projet" }).click();
  const name = page.getByLabel("Nom du projet");
  await name.fill("Projet fictif");
  page.once("dialog", dialog => dialog.dismiss());
  await back.press("Enter");
  await expect(name).toHaveValue("Projet fictif");
  page.once("dialog", dialog => dialog.accept());
  await back.press("Enter");
  await expect(page).toHaveURL(/\/projets$/);
  expect(writes).toBe(0);
});

test("les actions du dernier projet restent utilisables au bas de la liste défilante", async ({ page, isMobile }) => {
  const projects = Array.from({ length: 16 }, (_, index) => ({
    ...draft, id: `11111111-1111-1111-1111-${String(index).padStart(12, "0")}`, name: `Dossier fictif ${index + 1}`,
  }));
  await page.route("**/api/projects", route => route.fulfill({ json: projects }));
  await page.goto("/projets");
  const list = page.getByRole("region", { name: "Liste des projets" });
  await expect(list.getByRole("link", { name: "Dossier fictif 16", exact: true })).toBeVisible();
  await list.evaluate(region => { region.scrollTop = region.scrollHeight; });
  const actions = page.getByLabel("Actions pour Dossier fictif 16");
  const remove = page.getByRole("button", { name: "Supprimer Dossier fictif 16" });
  if (isMobile) await actions.tap();
  else await actions.click();
  await expect(remove).toBeInViewport({ ratio: 1 });
  if (isMobile) await remove.tap();
  else await remove.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Dossier fictif 16");
  await dialog.getByRole("button", { name: "Annuler" }).click();
  await expect(actions).toBeFocused();
  await expect(page.getByRole("searchbox", { name: "Rechercher un projet" })).toBeInViewport({ ratio: 1 });
});
