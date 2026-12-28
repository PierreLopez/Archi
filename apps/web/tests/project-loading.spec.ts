import { expect, test, type Page } from "@playwright/test";

const project = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Atelier de la Verrière",
  address: "Rue fictive",
  area_m2: "80",
  property_type: "Maison",
  status: "draft",
  estimate: { status: "draft" },
  updated_at: "2026-12-22T11:00:00Z",
};

function pauseResponse() {
  let resume!: () => void;
  const paused = new Promise<void>(resolve => { resume = resolve; });
  return { paused, resume };
}

async function openSection(page: Page, name: string) {
  const menu = page.getByRole("button", { name: /^Menu/ });
  if (await menu.isVisible() && await menu.getAttribute("aria-expanded") === "false") await menu.click();
  await page.getByRole("navigation", { name: "Navigation principale" }).getByRole("link", { name, exact: true }).click();
}

const overviewUrl = `**/api/projects/${project.id}/overview`;
const referencesUrl = "**/api/references?page=1";

test("le retour à Projets affiche la liste pendant son actualisation", async ({ page }) => {
  const update = pauseResponse();
  let reads = 0;
  await page.route("**/api/projects", async route => {
    reads++;
    if (reads === 1) return route.fulfill({ json: [project] });
    await update.paused;
    return route.fulfill({ json: [{ ...project, address: "Adresse actualisée" }] });
  });
  await page.route(overviewUrl, route => route.fulfill({ json: { ...project, current_estimate: null } }));
  await page.goto("/projets");
  const search = page.getByRole("searchbox", { name: "Rechercher un projet" });
  await search.fill("verriere");
  await page.getByRole("link", { name: project.name, exact: true }).click();
  await expect(page.getByRole("heading", { name: project.name, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Retour aux projets" }).click();
  await expect.poll(() => reads).toBe(2);

  try {
    await expect(page.getByRole("link", { name: project.name, exact: true })).toBeVisible({ timeout: 1500 });
    await expect(search).toHaveValue("verriere");
    await expect(page.getByText("Chargement…", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("projets-actualisation.png") });
  } finally {
    update.resume();
  }
  await expect(page.getByText("Adresse actualisée")).toBeVisible();
});

test("le premier chargement réserve la place de la liste de projets", async ({ page }) => {
  const load = pauseResponse();
  await page.route("**/api/projects", async route => {
    await load.paused;
    return route.fulfill({ json: [project] });
  });
  await page.goto("/projets");
  try {
    await expect(page.getByRole("heading", { name: "Projets" })).toBeVisible();
    await expect(page.locator(".project-list-loading")).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Chargement des projets…");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
    await page.screenshot({ path: test.info().outputPath("projets-premier-chargement.png") });
  } finally {
    load.resume();
  }
  await expect(page.getByRole("link", { name: project.name, exact: true })).toBeVisible();
  await expect(page.locator(".project-list-loading")).toHaveCount(0);
});

test("une actualisation en retard ne défait pas un changement de statut confirmé", async ({ page }) => {
  const update = pauseResponse();
  let reads = 0;
  await page.route("**/api/projects", async route => {
    if (++reads > 1) await update.paused;
    return route.fulfill({ json: [project] });
  });
  await page.route(`**/api/projects/${project.id}/status`, route => route.fulfill({
    json: { status: "sent", updated_at: "2026-12-22T12:00:00Z" },
  }));
  await page.route(referencesUrl, route => route.fulfill({ json: { references: [], next: null } }));
  await page.goto("/projets");
  await expect(page.getByRole("link", { name: project.name, exact: true })).toBeVisible();
  await openSection(page, "Références");
  await expect(page.getByRole("heading", { name: "Chantiers de référence" })).toBeVisible();
  await openSection(page, "Projets");
  await expect.poll(() => reads).toBe(2);

  const status = page.getByRole("combobox", { name: `Statut de ${project.name}` });
  try {
    await status.selectOption("sent");
    await expect(page.getByRole("status")).toHaveText("Statut enregistré.");
    const response = page.waitForResponse(item => new URL(item.url()).pathname === "/api/projects");
    update.resume();
    await (await response).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(status).toHaveValue("sent");
  } finally {
    update.resume();
  }
});

test("Références et Paramètres restent visibles pendant la relecture des données", async ({ page }) => {
  const referenceUpdate = pauseResponse();
  const ruleUpdate = pauseResponse();
  const reference = { id: project.id, name: "Chantier fictif", area_m2: "80", final_ht: "80000" };
  const price = { work_type: "full_renovation", finish_level: "standard", initial_condition: "fair", price: "1200.00" };
  const rules = { prices: [price], fees: [], lot_fallback: [], vat_rate: ".2", grid_weight: ".7",
    weights: { work_type: ".3", finish_level: ".25", area: ".2", initial_condition: ".15", location: ".1" },
    minimum_score: ".6", reference_limit: 5 };
  let referenceReads = 0;
  let ruleReads = 0;
  await page.route(referencesUrl, async route => {
    if (++referenceReads === 1) return route.fulfill({ json: { references: [reference], next: null } });
    await referenceUpdate.paused;
    return route.fulfill({ json: { references: [{ ...reference, name: "Chantier actualisé" }], next: null } });
  });
  await page.route("**/api/settings/rules", async route => {
    if (++ruleReads === 1) return route.fulfill({ json: { rules, revision: 1, changed_at: null } });
    await ruleUpdate.paused;
    return route.fulfill({ json: { rules: { ...rules, prices: [{ ...price, price: "1300.00" }] }, revision: 2, changed_at: null } });
  });

  await page.goto("/references");
  await expect(page.getByRole("heading", { name: reference.name })).toBeVisible();
  await openSection(page, "Paramètres");
  const input = page.getByRole("spinbutton", { name: "Prix Standard · Moyen" });
  await expect(input).toHaveValue("1200.00");

  try {
    await openSection(page, "Références");
    await expect.poll(() => referenceReads).toBe(2);
    await expect(page.getByRole("heading", { name: reference.name })).toBeVisible({ timeout: 1500 });
    await expect(page.getByText("Chargement…", { exact: true })).toHaveCount(0);
    referenceUpdate.resume();
    await expect(page.getByRole("heading", { name: "Chantier actualisé" })).toBeVisible();

    await openSection(page, "Paramètres");
    await expect.poll(() => ruleReads).toBe(2);
    await expect(input).toHaveValue("1200.00", { timeout: 1500 });
    await expect(input).toBeDisabled();
    await expect(page.getByText("Chargement…", { exact: true })).toHaveCount(0);
    ruleUpdate.resume();
    await expect(input).toHaveValue("1300.00");
    await expect(input).toBeEnabled();
  } finally {
    referenceUpdate.resume();
    ruleUpdate.resume();
  }
});

test("un aperçu déjà lu reste visible jusqu’à un refus d’accès", async ({ page }) => {
  const update = pauseResponse();
  let reads = 0;
  await page.route(overviewUrl, async route => {
    if (++reads === 1) return route.fulfill({ json: { ...project, current_estimate: null } });
    await update.paused;
    return route.fulfill({ status: 404 });
  });
  await page.route(`**/api/projects/${project.id}/versions`, route => route.fulfill({
    json: { versions: [], current: null, initial: null, before: null },
  }));
  await page.goto(`/projets/${project.id}`);
  const overview = page.getByRole("heading", { name: "Estimation à compléter" });
  const tabs = page.getByRole("navigation", { name: "Navigation du projet" });
  await expect(overview).toBeVisible();
  await tabs.getByRole("link", { name: "Historique" }).click();
  await expect(page.getByRole("heading", { name: "Historique des estimations" })).toBeVisible();
  await tabs.getByRole("link", { name: "Aperçu" }).click();
  await expect.poll(() => reads).toBe(2);
  try {
    await expect(overview).toBeVisible({ timeout: 1500 });
    await expect(page.getByText("Chargement…", { exact: true })).toHaveCount(0);
  } finally {
    update.resume();
  }
  await expect(page.getByRole("alert")).toHaveText("Projet introuvable.");
  await expect(page.getByText(project.name)).toHaveCount(0);
});

test("le retour du navigateur après déconnexion réinitialise la liste", async ({ page }) => {
  const update = pauseResponse();
  let reads = 0;
  await page.route("**/api/projects", async route => {
    if (++reads === 1) return route.fulfill({ json: [project] });
    await update.paused;
    return route.fulfill({ status: 401 });
  });
  await page.route(referencesUrl, route => route.fulfill({ json: { references: [], next: null } }));
  await page.route("**/api/auth/sign-out", route => route.fulfill({ status: 204 }));
  await page.goto("/projets");
  await expect(page.getByRole("link", { name: project.name, exact: true })).toBeVisible();
  await openSection(page, "Références");
  await expect(page.getByRole("heading", { name: "Chantiers de référence" })).toBeVisible();
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
  await page.goBack();

  try {
    await expect.poll(() => reads).toBe(2);
    await expect(page.getByText(project.name)).toHaveCount(0);
    await expect(page.locator(".project-list-loading")).toBeVisible();
  } finally {
    update.resume();
  }
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
});
