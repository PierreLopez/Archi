import { expect, test } from "@playwright/test";

const project = {
  id: "11111111-1111-1111-1111-111111111111", name: "Atelier fictif",
  address: "Rue de test", property_type: "Maison", area_m2: "80",
  estimate: { status: "draft", work_type: "full_renovation", finish_level: "standard", initial_condition: "fair" },
};
const path = `/projets/${project.id}/estimation`;
const api = `**/api/projects/${project.id}`;
const result = {
  price_per_m2_ht: "1260.00", budget_ht: "100800.00", vat: "20160.00", vat_rate: "0.20",
  budget_ttc: "120960.00", source: "mixed", rule_source: "default", grid_price: "1200.00",
  comparable_price: "1400.00", grid_weight: "0.70", comparable_weight: "0.30",
  comparables: [{ id: "1", name: "Atelier comparable", date: "2022-01-02", source: "final",
    cost_ht: "112000.00", price_per_m2_ht: "1400.00", score: "0.9", missing: [] }],
};

test("résultat, montant unique, TVA et détail des sources", async ({ page }) => {
  await page.route(api, (route) => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, (route) => route.fulfill({ json: result }));
  await page.goto(path);
  await expect(page.getByText("Budget travaux HT")).toBeVisible();
  await expect(page.getByText(/100\s800,00/)).toBeVisible();
  await expect(page.getByText(/120\s960,00/)).toBeVisible();
  await expect(page.getByText(/Résultat provisoire/)).toBeVisible();
  await expect(page.getByText("Base du calcul · Grille par défaut à 70 % · 1 chantier comparable à 30 %")).toBeVisible();
  await page.getByText("Sources du calcul").click();
  const weights = page.getByRole("table", { name: "Pondération des sources" });
  await expect(weights.getByRole("row", { name: /Grille par défaut.*70/ })).toBeVisible();
  await expect(weights.getByRole("row", { name: /Comparables.*30/ })).toBeVisible();
  await expect(page.getByText("Atelier comparable")).toBeHidden();
  await weights.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("sources-resume.png"), fullPage: true });
  await page.getByText("1 chantier retenu").click();
  await expect(page.getByText("Atelier comparable")).toBeVisible();
  await expect(page.getByText(/2022.*Coût final/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: test.info().outputPath("estimation.png"), fullPage: true });
});

for (const gridWeight of [0, 1]) {
  test(`le résumé indique la seule source pondérée avec grille à ${gridWeight * 100} %`, async ({ page }) => {
    await page.route(api, route => route.fulfill({ json: project }));
    await page.route(`${api}/initial-estimate`, route => route.fulfill({ json: {
      ...result, grid_weight: String(gridWeight), comparable_weight: String(1 - gridWeight),
    } }));
    await page.goto(path);
    const source = gridWeight ? "Grille par défaut à 100 %" : "1 chantier comparable à 100 %";
    await expect(page.getByText(`Base du calcul · ${source}`, { exact: true })).toBeVisible();
  });
}

test("absence de tarif et saisie manuelle avec TVA modifiée", async ({ page }) => {
  await page.route(api, (route) => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, (route) => {
    const data = route.request().postDataJSON();
    if (!data.manual_price) return route.fulfill({ status: 409, json: { detail: { code: "tariff_missing" } } });
    expect(data).toMatchObject({ manual_price: "1500", vat_rate: "0.100000" });
    return route.fulfill({ json: {
      ...result, source: "manual", price_per_m2_ht: "1500.00", vat_rate: "0.10", comparables: [],
      budget_ht: "120000.00", budget_ttc: "132000.00", vat: "12000.00", comparable_price: null,
    } });
  });
  await page.goto(path);
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Aucun tarif");
  await expect(page.getByRole("link", { name: "Modifier les travaux" })).toHaveAttribute("href", `/projets/${project.id}/travaux`);
  await page.getByLabel("Prix manuel").fill("1500");
  await page.getByLabel("TVA (%)").fill("10");
  await page.getByRole("button", { name: "Actualiser l’estimation" }).click();
  await expect(page.getByText("Budget travaux TTC", { exact: true }).locator(".."))
    .toContainText(/132\s000,00/);
  await expect(page.getByText("Base du calcul · Tarif manuel")).toBeVisible();
  await page.getByText("Sources du calcul").click();
  await expect(page.getByRole("row", { name: /Tarif manuel.*100/ })).toBeVisible();
});

test("échec récupérable et grille seule avec un montant long", async ({ page }) => {
  await page.route(api, (route) => route.fulfill({ json: project }));
  let attempts = 0;
  await page.route(`${api}/initial-estimate`, (route) => {
    attempts++;
    if (attempts === 1) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { ...result, source: "grid", comparables: [], comparable_price: null,
      budget_ht: "123456789012345.67", grid_weight: "1", comparable_weight: "0",
    } });
  });
  await page.goto(path);
  await expect(page.getByRole("main").getByRole("alert")).toContainText("échoué");
  await page.getByRole("button", { name: "Réessayer" }).click();
  await expect(page.getByText(/123\s456\s789\s012\s345,67/)).toBeVisible();
  await expect(page.getByText("Base du calcul · Grille par défaut · Aucun comparable")).toBeVisible();
  await page.getByText("Sources du calcul").click();
  await expect(page.getByText(/Aucun comparable exploitable/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("la fourchette HT simule une marge arrondie au centime sans recalcul enregistré", async ({ page }) => {
  let calculations = 0;
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, route => {
    calculations++;
    return route.fulfill({ json: {
      ...result, source: "grid", rule_source: "personal", comparables: [],
      grid_price: "1260.00", grid_weight: "1", comparable_price: null, comparable_weight: "0",
      budget_ht: "100800.05", budget_ttc: "120960.06", vat: "20160.01", adjusted: true,
    } });
  });
  await page.goto(path);
  await expect(page.getByText("Base du calcul · Grille personnalisée · Aucun comparable")).toBeVisible();
  await page.getByText("Fourchette indicative HT", { exact: true }).click();
  const margin = page.getByRole("spinbutton", { name: "Marge autour du budget HT (%)" });
  const range = page.locator(".budget-range");
  await expect(margin).toHaveValue("10");
  await expect(range.getByText(/90\s720,05/)).toBeVisible();
  await expect(range.getByText(/110\s880,06/)).toBeVisible();
  await page.screenshot({ fullPage: true, path: test.info().outputPath("estimation-fourchette.png") });
  await margin.fill("100");
  await expect(range.getByText("0,00 €", { exact: true })).toBeVisible();
  await expect(range.getByText(/201\s600,10/)).toBeVisible();
  await margin.fill("101");
  await expect(margin).toHaveAttribute("aria-invalid", "true");
  await expect(range.getByText("Scénario bas")).toBeHidden();
  await margin.fill("0");
  await expect(range.getByText(/100\s800,05/)).toHaveCount(2);
  await expect(page.locator(".estimate-total")).toHaveText(/100\s800,05/);
  await expect(page.getByText(/120\s960,06/)).toBeVisible();
  expect(calculations).toBe(1);
});

test("critères manquants et estimation non calculée", async ({ page }) => {
  await page.route(api, (route) => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, (route) =>
    route.fulfill({ status: 409, json: { detail: { code: "criteria_missing" } } }));
  await page.goto(path);
  await expect(page.getByText("Estimation non calculée.")).toBeVisible();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Complétez le type de travaux");
  await expect(page.getByRole("link", { name: "Reprendre la saisie" })).toHaveAttribute("href", `/projets/${project.id}/travaux`);
  await expect(page.getByRole("link", { name: "Modifier les travaux" })).toHaveCount(0);
});

test("changer uniquement le tarif conserve la précision du taux enregistré", async ({ page }) => {
  const prior = { ...result, source: "manual", price_per_m2_ht: "1300.00", vat_rate: "0.123456" };
  await page.route(api, (route) => route.fulfill({ json: project }));
  let calls = 0;
  await page.route(`${api}/initial-estimate`, (route) => {
    calls++;
    if (calls > 1) expect(route.request().postDataJSON()).toEqual({ manual_price: "1400", use_grid: false });
    return route.fulfill({ json: { ...prior, price_per_m2_ht: calls === 1 ? "1300.00" : "1400.00" } });
  });
  await page.goto(path);
  await page.getByText("Tarif travaux et TVA", {exact: true}).click();
  await expect(page.getByLabel("TVA (%)")).toHaveValue("12.3456");
  await page.getByLabel("Prix manuel").fill("1400");
  await page.getByRole("button", { name: "Actualiser l’estimation" }).click();
  await expect(page.getByText(/1\s400,00.*m²/).first()).toBeVisible();
  expect(calls).toBe(2);
});

for (const saved of [false, true]) {
  test(`le chargement annonce le résultat ${saved ? "enregistré" : "provisoire"} après réception`, async ({ page }) => {
    let release!: () => void;
    const loading = new Promise<void>(resolve => { release = resolve; });
    await page.route(api, route => route.fulfill({ json: project }));
    await page.route(`${api}/initial-estimate`, async route => {
      await loading;
      await route.fulfill({ json: saved ? { ...result, version: { id: "1", created_at: "2026-12-22T11:00:00Z" } } : result });
    });
    await page.goto(path);
    await expect(page.getByRole("status")).toHaveText("Chargement de l’estimation…");
    await expect(page.getByText("Résultat provisoire")).toBeHidden();
    release();
    await expect(page.getByText(saved ? /Version du/ : "Résultat provisoire")).toBeVisible();
    await expect(page.locator(".result-fee")).toHaveText("À calculer");
  });
}
