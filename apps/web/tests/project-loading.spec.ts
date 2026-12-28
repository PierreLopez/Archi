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
const price = { work_type: "full_renovation", finish_level: "standard", initial_condition: "fair", price: "1200.00" };
const rules = { prices: [price], fees: [], lot_fallback: [], vat_rate: ".2", grid_weight: ".7",
  weights: { work_type: ".3", finish_level: ".25", area: ".2", initial_condition: ".15", location: ".1" },
  minimum_score: ".6", reference_limit: 5 };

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
  const main = page.getByRole("main");
  await expect(main.getByRole("alert")).toHaveText("Projet introuvable.");
  await expect(main.getByText(project.name)).toHaveCount(0);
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

test("le premier GET Projets reprend une fiche sauvegardée pendant le retour", async ({ page }) => {
  const save = pauseResponse();
  const read = pauseResponse();
  const renamed = "Atelier renommé";
  const url = `**/api/projects/${project.id}`;
  let started = false;
  let listed = false;
  await page.route(url, async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: project });
    started = true;
    await save.paused;
    return route.fulfill({ json: { ...project, name: renamed } });
  });
  await page.route("**/api/projects", async route => {
    listed = true;
    await read.paused;
    return route.fulfill({ json: [project] });
  });
  await page.goto(`/projets/${project.id}/informations`);
  await page.getByLabel("Nom du projet").fill(renamed);
  await expect.poll(() => started).toBe(true);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("link", { name: "Retour aux projets" }).click();
  await expect.poll(() => listed).toBe(true);
  try {
    const saved = page.waitForResponse(item =>
      item.url().endsWith(`/api/projects/${project.id}`) && item.request().method() === "PUT");
    save.resume();
    await (await saved).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    read.resume();
    await expect(page.getByRole("link", { name: renamed, exact: true })).toBeVisible();
  } finally {
    save.resume();
    read.resume();
  }
});

test("une relecture refusée laisse intacte la nouvelle estimation si on annule le départ", async ({ page }) => {
  const read = pauseResponse();
  let requests = 0;
  await page.route("**/api/projects", async route => {
    if (++requests === 1) return route.fulfill({ json: [project] });
    await read.paused;
    return route.fulfill({ status: 401 });
  });
  await page.goto("/projets");
  await page.getByRole("link", { name: "Créer un projet" }).click();
  const name = page.getByLabel("Nom du projet");
  await name.fill("Brouillon à conserver");
  await expect.poll(() => requests).toBe(2);

  const dialog = page.waitForEvent("dialog").then(async warning => {
    expect(warning.type()).toBe("beforeunload");
    await warning.dismiss();
  });
  read.resume();
  await dialog;
  await expect(page).toHaveURL("/projets/nouveau");
  await expect(name).toHaveValue("Brouillon à conserver");
});

test("des règles confirmées après un aller-retour remplacent la révision précédente", async ({ page }) => {
  const write = pauseResponse();
  let saving = false;
  await page.route(referencesUrl, route => route.fulfill({ json: { references: [], next: null } }));
  await page.route("**/api/settings/rules", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { rules, revision: 1, changed_at: null } });
    saving = true;
    const savedRules = route.request().postDataJSON().rules;
    await write.paused;
    return route.fulfill({ json: { rules: savedRules, revision: 2, changed_at: null } });
  });
  await page.goto("/parametres");
  const input = page.getByRole("spinbutton", { name: "Prix Standard · Moyen" });
  await input.fill("1400.00");
  await page.getByRole("button", { name: "Enregistrer les règles" }).click();
  await expect.poll(() => saving).toBe(true);

  try {
    page.once("dialog", dialog => dialog.accept());
    await openSection(page, "Références");
    await expect(page.getByRole("heading", { name: "Chantiers de référence" })).toBeVisible();
    await openSection(page, "Paramètres");
    await expect(input).toHaveValue("1200.00");
    await expect(input).toBeEnabled();
    write.resume();
    await expect(input).toHaveValue("1400.00");
    await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  } finally {
    write.resume();
  }
});

test("une confirmation tardive ne remplace pas un statut plus récent", async ({ page }) => {
  const firstWrite = pauseResponse();
  let firstSent = false;
  let statusOnServer = "draft";
  await page.route("**/api/projects", route => route.fulfill({ json: [{ ...project, status: statusOnServer }] }));
  await page.route(referencesUrl, route => route.fulfill({ json: { references: [], next: null } }));
  await page.route(`**/api/projects/${project.id}/status`, async route => {
    const { status } = route.request().postDataJSON();
    statusOnServer = status;
    if (status === "sent") {
      firstSent = true;
      await firstWrite.paused;
      return route.fulfill({ json: { status, updated_at: "2026-12-22T12:00:00Z" } });
    }
    return route.fulfill({ json: { status, updated_at: "2026-12-22T13:00:00Z" } });
  });
  await page.goto("/projets");
  const status = page.getByRole("combobox", { name: `Statut de ${project.name}` });
  await status.selectOption("sent");
  await expect.poll(() => firstSent).toBe(true);

  try {
    await openSection(page, "Références");
    await expect(page.getByRole("heading", { name: "Chantiers de référence" })).toBeVisible();
    await openSection(page, "Projets");
    await expect(status).toHaveValue("sent");
    await status.selectOption("accepted");
    await expect(status).toHaveValue("accepted");
    const previous = page.waitForResponse(item =>
      item.url().endsWith("/status") && item.request().postDataJSON().status === "sent");
    firstWrite.resume();
    await (await previous).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(status).toHaveValue("accepted");
  } finally {
    firstWrite.resume();
  }
});

test("une ancienne sauvegarde ne réaffiche pas les règles après un refus d’accès", async ({ page }) => {
  const write = pauseResponse();
  let requests = 0;
  let saving = false;
  await page.route(referencesUrl, route => route.fulfill({ json: { references: [], next: null } }));
  await page.route("**/api/settings/rules", async route => {
    if (route.request().method() === "GET") {
      return ++requests === 1
        ? route.fulfill({ json: { rules, revision: 1, changed_at: null } })
        : route.fulfill({ status: 403 });
    }
    saving = true;
    const savedRules = route.request().postDataJSON().rules;
    await write.paused;
    return route.fulfill({ json: { rules: savedRules, revision: 2, changed_at: null } });
  });
  await page.goto("/parametres");
  const input = page.getByRole("spinbutton", { name: "Prix Standard · Moyen" });
  await input.fill("1400.00");
  await page.getByRole("button", { name: "Enregistrer les règles" }).click();
  await expect.poll(() => saving).toBe(true);

  try {
    page.once("dialog", dialog => dialog.accept());
    await openSection(page, "Références");
    await expect(page.getByRole("heading", { name: "Chantiers de référence" })).toBeVisible();
    await openSection(page, "Paramètres");
    const error = page.getByRole("main").getByRole("alert");
    await expect(error).toHaveText("Impossible de charger les règles.");
    await expect(input).toHaveCount(0);

    const saved = page.waitForResponse(item =>
      item.url().endsWith("/api/settings/rules") && item.request().method() === "PUT");
    write.resume();
    await (await saved).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(input).toHaveCount(0);
    await expect(error).toBeVisible();
  } finally {
    write.resume();
  }
});
