import { expect, test } from "@playwright/test";

const project = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Rénovation de la Verrière",
  address: "8 rue des Verriers, 94160 Saint-Mandé",
  area_m2: "80.25",
  property_type: "Appartement",
  status: "accepted",
  estimate: { status: "draft", work_type: "full_renovation", finish_level: "standard", initial_condition: "fair" },
};
const api = `**/api/projects/${project.id}`;
const path = `/projets/${project.id}`;
const estimate = { budget_ht: "100800.50", price_per_m2_ht: "1256.08", area_m2: "80", fees_ht: "0.00", fee_pending: false };
const version = { id: "1", created_at: "2026-12-22T11:00:00Z", budget_ht: estimate.budget_ht, target: null, comment: "" };

test("ouvrir l’aperçu en lecture seule et accéder à l’estimation puis à son historique", async ({ page }) => {
  let calculations = 0;
  let projectReads = 0;
  const documentRequests: string[] = [];
  page.on("request", request => {
    if (request.resourceType() === "document") documentRequests.push(new URL(request.url()).pathname);
  });
  await page.route("**/api/projects", route => route.fulfill({ json: [{
    ...project, ...estimate, updated_at: "2026-12-22T11:00:00Z",
  }] }));
  await page.route(api, route => {
    projectReads++;
    return route.fulfill({ json: project });
  });
  await page.route(`${api}/overview`, route => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: { ...project, current_estimate: estimate } });
  });
  await page.route(`${api}/initial-estimate`, route => {
    calculations++;
    return route.fulfill({ json: {
      ...estimate, vat: "20160.10", vat_rate: "0.20", budget_ttc: "120960.60",
      source: "grid", rule_source: "default", grid_price: estimate.price_per_m2_ht,
      grid_weight: "1", comparable_weight: "0", comparables: [], comparable_price: null, version,
    } });
  });
  await page.route(`${api}/estimate-versions`, route => route.fulfill({ json: { versions: [], before: null } }));
  await page.route(`${api}/versions`, route => route.fulfill({ json: {
    versions: [version], current: "1", initial: "1", before: null,
  } }));

  await page.goto("/projets");
  const search = page.getByRole("searchbox", { name: "Rechercher un projet" });
  await search.fill("verriere");
  await page.getByRole("link", { name: project.name, exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Navigation du projet" });
  const steps = page.getByRole("navigation", { name: "Étapes du brouillon" });
  const active = page.locator("main nav.project-tabs [aria-current]");
  const title = page.getByRole("heading", { name: project.name, level: 1 });
  await expect(title).toBeVisible();
  await expect(active).toHaveText("Aperçu");
  await expect(steps).toHaveCount(0);
  await expect(page.getByText(project.address)).toBeVisible();
  await expect(page.getByText("80,25 m²")).toBeVisible();
  await expect(page.getByText("Acceptée", { exact: true })).toBeVisible();
  const overview = page.getByRole("region", { name: "Estimation globale" });
  await expect(overview).toContainText(/100\s800,50\s€/);
  await expect(overview).toContainText(/0,00\s€/);
  await expect(overview).toContainText(/1\s256,08\s€\/m² HT/);
  await expect(overview.getByText("Estimation calculée sur 80 m².")).toBeVisible();
  await expect(overview.locator("input, select, textarea")).toHaveCount(0);
  expect(calculations).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("projet-apercu.png") });

  await page.getByRole("link", { name: "Modifier l’estimation" }).click();
  await expect(active).toHaveText("Estimation");
  await expect(steps).toHaveCount(0);
  await expect(title).toBeVisible();
  await expect(page.getByRole("link", { name: "Affiner par lot" })).toHaveAttribute("href", `${path}/lots`);
  expect(calculations).toBe(1);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("projet-estimation.png") });
  await page.getByRole("link", { name: "Modifier les travaux" }).click();
  await expect(page).toHaveURL(`${path}/travaux`);
  await expect(steps.locator('[aria-current="step"]')).toHaveText(/Travaux/);
  await expect(nav).toHaveCount(0);
  await page.getByRole("link", { name: "Retour à l’aperçu" }).click();
  await expect(active).toHaveText("Aperçu");
  expect(calculations).toBe(1);
  const historyTab = nav.getByRole("link", { name: "Historique", exact: true });
  await historyTab.focus();
  await page.keyboard.press("Enter");
  await expect(active).toHaveText("Historique");
  await expect(steps).toHaveCount(0);
  await expect(title).toBeVisible();
  const versions = page.getByRole("region", { name: "Versions enregistrées" });
  await expect(versions.getByText("Version courante")).toBeVisible();
  await expect(versions.getByText("Initiale")).toBeVisible();
  expect(projectReads).toBe(0);
  expect(documentRequests).toEqual(["/projets"]);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("projet-historique.png") });
  await page.getByRole("link", { name: "Retour aux projets" }).click();
  await expect(search).toHaveValue("verriere");
});

test("reprendre la saisie d’un brouillon sans lancer le calcul depuis l’aperçu", async ({ page }) => {
  const draft = { ...project, status: "draft", estimate: { status: "draft" }, current_estimate: null };
  await page.route(`${api}/overview`, route => route.fulfill({ json: draft }));
  await page.route(api, route => route.fulfill({ json: draft }));
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Estimation à compléter" })).toBeVisible();
  await expect(page.getByText("Brouillon", { exact: true })).toBeVisible();
  await expect(page.getByText("Budget travaux HT")).toHaveCount(0);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("projet-brouillon.png") });
  await page.getByRole("link", { name: "Reprendre la saisie" }).click();
  await expect(page).toHaveURL(`${path}/travaux`);
  await expect(page.getByRole("heading", { name: "Décrire les travaux" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Navigation du projet" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Étapes du brouillon" })
    .locator('[aria-current="step"]')).toHaveText(/Travaux/);
});

test("réessayer un chargement et masquer les données du projet après un refus d’accès", async ({ page }) => {
  let calls = 0;
  await page.route(`${api}/overview`, route => {
    calls++;
    if (calls === 1) return route.fulfill({ status: 503 });
    if (calls === 2) return route.fulfill({ json: {
      ...project, current_estimate: { ...estimate, fees_ht: null, fee_pending: true },
    } });
    return route.fulfill({ status: 404 });
  });
  await page.goto(path);
  const main = page.getByRole("main");
  await expect(main.getByRole("alert")).toHaveText("Impossible de charger le projet.");
  await page.screenshot({ path: test.info().outputPath("projet-erreur.png") });
  await main.getByRole("button", { name: "Réessayer" }).click();
  await expect(main.getByText("À confirmer", { exact: true })).toBeVisible();
  await page.reload();
  await expect(main.getByRole("alert")).toHaveText("Projet introuvable.");
  await expect(main.getByText(project.name)).toHaveCount(0);
  await expect(main.getByText(project.address)).toHaveCount(0);
  await expect(main.getByRole("navigation", { name: "Navigation du projet" })).toHaveCount(0);
});
