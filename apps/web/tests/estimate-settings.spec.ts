import { expect, test } from "@playwright/test";

const projectId = "11111111-1111-1111-1111-111111111111";
const api = `**/api/projects/${projectId}`;
const path = `/projets/${projectId}/estimation`;
const rules = {
  prices: [{ work_type: "full_renovation", finish_level: "standard", initial_condition: "fair", price: "1200.00" }],
  fees: [{ min_area_m2: "0", design: ".08", consultation: ".10", full: ".13" }],
  lot_fallback: [
    { key: "electricity", name: "Électricité", weights: { refresh: ".20", partial_renovation: ".20", full_renovation: ".20", heavy_restructuring: ".20" } },
    { key: "paint", name: "Peinture", weights: { refresh: ".80", partial_renovation: ".80", full_renovation: ".80", heavy_restructuring: ".80" } },
  ],
  vat_rate: ".20", grid_weight: ".70", reference_limit: 5, minimum_score: ".60",
  weights: { work_type: ".30", finish_level: ".25", area: ".20", initial_condition: ".15", location: ".10" },
};
const date = "2026-12-23T09:00:00Z";
const project = {
  id: projectId, name: "Atelier de démonstration", address: "Rue fictive", area_m2: "80", property_type: "Appartement",
  estimate: { status: "draft", work_type: "full_renovation", finish_level: "standard", initial_condition: "fair" },
};
const current = {
  version: { id: "1", created_at: date }, budget_ht: "96000.00", price_per_m2_ht: "1200.00",
  vat: "19200.00", vat_rate: ".20", budget_ttc: "115200.00", source: "grid", rule_source: "default",
  grid_price: "1200.00", comparable_price: null, grid_weight: "1", comparable_weight: "0", comparables: [],
  rule_version: { source: "default", revision: 1 },
};

test("modifie les catégories et consulte la version précédente", async ({ page }) => {
  let payload: typeof rules | undefined;
  await page.route("**/api/settings/rules", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { rules, revision: 1, changed_at: date } });
    const data = route.request().postDataJSON();
    expect(data.base_revision).toBe(1);
    payload = data.rules;
    return route.fulfill({ json: { rules: payload, revision: 2, changed_at: date } });
  });
  await page.route("**/api/settings/rules/history", route => route.fulfill({ json: {
    versions: [{ rules: payload, revision: 2, changed_at: date }, { rules, revision: 1, changed_at: date }], before: null,
  } }));
  await page.goto("/parametres");
  await expect(page.getByRole("heading", { name: "Règles d’estimation" })).toBeVisible();
  await page.getByRole("spinbutton", { name: "Prix Standard · Moyen" }).fill("1350");
  const feesTab = page.getByRole("button", { name: "Honoraires", exact: true });
  if (test.info().project.use.hasTouch) {
    await feesTab.tap();
    await expect(page.getByLabel("Complète · seuil 1")).toHaveCSS("font-size", "16px");
  } else {
    await feesTab.click();
  }
  await page.getByLabel("Complète · seuil 1").fill("14.5");
  await page.screenshot({ fullPage: true, path: test.info().outputPath("regles-honoraires.png") });
  await page.getByRole("button", { name: "Comparables", exact: true }).click();
  await page.getByLabel("Part de la grille (%)", { exact: true }).fill("80");
  await page.getByLabel("TVA par défaut (%)").fill("10");
  await page.getByLabel("Surface", { exact: true }).fill("25");
  await page.getByLabel("Localisation", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Lots", exact: true }).click();
  await page.getByLabel("Électricité (%)").fill("30");
  await page.getByLabel("Peinture (%)").fill("70");
  await page.getByRole("button", { name: "Enregistrer les règles" }).click();
  await expect(page.getByRole("status")).toHaveText("Règles enregistrées pour les prochains calculs.");
  expect(payload).toMatchObject({
    prices: [{ price: "1350" }], fees: [{ full: "0.145000" }], vat_rate: "0.100000",
    grid_weight: "0.800000", weights: { area: "0.250000", location: "0.050000" },
    lot_fallback: [{ weights: { full_renovation: "0.300000" } }, { weights: { full_renovation: "0.700000" } }],
  });
  await page.getByText("Historique des règles", { exact: true }).click();
  await page.getByRole("button", { name: "Voir la version 1" }).click();
  await expect(page.getByLabel("Électricité (%)")).toHaveValue("20");
  await expect(page.getByLabel("Électricité (%)")).toBeDisabled();
  await page.getByRole("button", { name: "Revenir aux règles actuelles" }).click();
  await expect(page.getByLabel("Électricité (%)")).toHaveValue("30");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("recalcule une estimation par une action explicite", async ({ page }) => {
  await page.route(api, route => route.fulfill({ json: project }));
  let requests = 0;
  await page.route(`${api}/initial-estimate`, route => {
    requests++;
    const data = route.request().postDataJSON();
    if (!data.recalculate) return route.fulfill({ json: current });
    expect(data.recalculate.base_version_id).toBe("1");
    return route.fulfill({ json: {
      ...current, version: { id: "2", created_at: date }, price_per_m2_ht: "1420.00",
      budget_ht: "113600.00", rule_version: { source: "personal", revision: 2 },
    } });
  });
  await page.goto(path);
  await expect(page.locator(".estimate-total")).toContainText(/96\s000,00/);
  expect(requests).toBe(1);
  await page.getByText("Sources du calcul", { exact: true }).click();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Recalculer avec les règles actuelles" }).click();
  await expect(page.locator(".estimate-total")).toContainText(/113\s600,00/);
  await expect(page.getByText("Règles personnelles · Version 2")).toBeVisible();
});

test("un tarif ponctuel devient une règle seulement si la case est cochée", async ({ page }) => {
  let saves = 0;
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, route => {
    const data = route.request().postDataJSON();
    if (!data.manual_price) return route.fulfill({ status: 409, json: { detail: { code: "tariff_missing" } } });
    expect(data.manual_price).toBe("1400");
    return route.fulfill({ json: {
      ...current, source: "manual", price_per_m2_ht: "1400.00", budget_ht: "112000.00",
    } });
  });
  await page.route(`${api}/tariff-rule`, route => {
    saves++;
    expect(route.request().postDataJSON()).toEqual({ version_id: "1", price: "1400" });
    return route.fulfill({ json: { saved: true } });
  });
  await page.goto(path);
  await page.getByLabel("Prix manuel (€/m² HT)").fill("1400");
  expect(saves).toBe(0);
  await page.getByLabel("Enregistrer ce prix dans mes règles").check();
  await page.getByRole("button", { name: "Actualiser l’estimation" }).click();
  await expect(page.getByText("Tarif enregistré dans vos règles.")).toBeVisible();
  expect(saves).toBe(1);
});


test("explique la grille et le seuil de similarité", async ({ page }, testInfo) => {
  await page.route("**/api/settings/rules", route => route.fulfill({ json: { rules, revision: 1, changed_at: date } }));
  await page.goto("/parametres");
  await page.getByRole("button", { name: "Comparables", exact: true }).click();

  const gridHelp = page.getByRole("button", { name: "Aide : Part de la grille (%)" });
  if (testInfo.project.use.hasTouch) {
    await gridHelp.tap();
  } else {
    await gridHelp.focus();
  }
  await expect(page.getByText(/Poids du tarif de référence en/)).toBeVisible();
  await expect(gridHelp).toHaveAttribute("aria-expanded", "true");
  const box = await page.getByText(/Poids du tarif de référence en/).boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await gridHelp.press("Escape");
  await expect(page.getByText(/Poids du tarif de référence en/)).toBeHidden();

  if (!testInfo.project.use.hasTouch) {
    await gridHelp.hover();
    await page.getByText(/Poids du tarif de référence en/).hover();
    await expect(page.getByText(/Poids du tarif de référence en/)).toBeVisible();
    await gridHelp.press("Escape");
  }

  const scoreHelp = page.getByRole("button", { name: "Aide : Similarité minimale (%)" });
  await scoreHelp.click();
  await expect(page.getByText(/Seuil de ressemblance pour retenir un chantier/)).toBeVisible();
  await scoreHelp.click();
  await expect(page.getByText(/Seuil de ressemblance pour retenir un chantier/)).toBeHidden();
});
