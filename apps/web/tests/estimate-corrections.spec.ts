import { expect, test } from "@playwright/test";

const projectId = "11111111-1111-1111-1111-111111111111";
const api = `**/api/projects/${projectId}`;
const path = `/projets/${projectId}/estimation`;
const dated = "2026-12-22T19:00:00Z";
const project = {
  id: projectId, name: "Atelier de démonstration", address: "Rue fictive", area_m2: "80",
  property_type: "Appartement",
  estimate: { status: "draft", work_type: "full_renovation", finish_level: "standard", initial_condition: "fair" },
};
const initial = {
  id: "1", budget_ht: "96000.00", price_per_m2_ht: "1200.00", source: "grid", created_at: dated,
};
const result = {
  ...initial, version: initial, initial, difference_ht: "0", difference_rate: "0",
  vat: "19200.00", vat_rate: "0.20", budget_ttc: "115200.00",
  rule_source: "default", grid_price: "1200", comparable_price: null, grid_weight: "1",
  comparable_weight: "0", comparables: [],
  lot_options: [{ key: "electricity", name: "Électricité", amount_ht: "12480.00" }],
};
const after = {
  ...result, adjusted: true, budget_ht: "100000.00", price_per_m2_ht: "1250.00",
  vat: "20000.00", budget_ttc: "120000.00", difference_ht: "4000", difference_rate: "0.0416667",
  version: { ...initial, id: "2", budget_ht: "100000.00", price_per_m2_ht: "1250.00" },
};

test("corrige le budget depuis le résultat, conserve la saisie après erreur et affiche l’historique", async ({ page }) => {
  let failedRequest: unknown;
  let saved = false;
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, async route => {
    const { correction } = route.request().postDataJSON();
    if (!correction) return route.fulfill({ json: saved ? after : result });
    expect(correction).toMatchObject({
      base_version_id: "1", target: "budget", amount_ht: "100000", comment: "Devis de visite",
    });
    if (!failedRequest) {
      failedRequest = correction;
      return route.fulfill({ status: 503, json: {} });
    }
    expect(correction).toEqual(failedRequest);
    saved = true;
    return route.fulfill({ json: after });
  });
  await page.route(`${api}/estimate-versions`, route => route.fulfill({
    json: { before: null, versions: [{ ...after.version, comment: "Devis de visite", target: "budget" }] },
  }));

  await page.goto(path);
  await page.getByRole("button", { name: "Ajuster le budget" }).click();
  await page.getByLabel("Montant retenu (€ HT)").fill("100000");
  await page.getByLabel("Motif de la correction").fill("Devis de visite");
  await expect(page.locator(".result-banner").getByRole("heading", { name: "Ajuster le budget" })).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("correction.png"), fullPage: true });
  await page.getByRole("button", { name: "Enregistrer la version" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Les données saisies restent disponibles" })).toBeVisible();
  await expect(page.getByLabel("Motif de la correction")).toHaveValue("Devis de visite");
  await expect(page.getByLabel("Montant retenu (€ HT)")).toHaveValue("100000");
  await page.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(page.getByText("Budget retenu HT")).toBeVisible();
  await expect(page.getByText("Estimation automatique initiale")).toBeVisible();
  await expect(page.getByText(/\+4\s000,00.*\+4,1667/)).toBeVisible();
  await page.getByText("Historique des corrections", { exact: true }).click();
  await expect(page.getByText("Devis de visite")).toBeVisible();
  await expect(page.getByText(/Version courante/)).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("versions.png"), fullPage: true });
  await page.reload();
  await expect(page.getByText("Budget retenu HT")).toBeVisible();
});

test("l’ajustement du prix au m² et d’un lot utilise le montant du champ choisi", async ({ page }) => {
  const submitted: unknown[] = [];
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, route => {
    const { correction } = route.request().postDataJSON();
    if (correction) submitted.push(correction);
    return route.fulfill({ json: correction ? after : result });
  });
  await page.goto(path);
  const edit = page.getByRole("button", { name: "Ajuster le budget" });
  await edit.click();
  await page.getByLabel("Montant à modifier").selectOption("unit_price");
  await expect(page.getByLabel("Prix retenu (€/m² HT)")).toHaveValue("1200.00");
  await page.getByLabel("Prix retenu (€/m² HT)").fill("1250");
  await page.getByRole("button", { name: "Enregistrer la version" }).click();
  await edit.click();
  await page.getByLabel("Montant à modifier").selectOption("lot:electricity");
  await expect(page.getByLabel("Montant retenu (€ HT)")).toHaveValue("12480.00");
  await page.getByLabel("Montant retenu (€ HT)").fill("14000");
  await page.getByRole("button", { name: "Enregistrer la version" }).click();
  await expect(edit).toBeVisible();
  expect(submitted).toMatchObject([
    { target: "unit_price", amount_ht: "1250", comment: "" },
    { target: "lot", lot_key: "electricity", amount_ht: "14000", comment: "" },
  ]);
});

test("les actions précèdent les sept lots et l’annulation rend le focus sans écrire", async ({ page, browserName }) => {
  let requests = 0;
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, route => {
    requests++;
    return route.fulfill({ json: {
      ...result,
      fees: { amount_ht: "0.00", amount_ttc: "0.00", vat: "0.00", effective_rate: "0", settings: { mode: "manual", mission: "full", amount_ht: "0.00" } },
      lots: Array.from({ length: 7 }, (_, index) => ({ key: `lot-${index}`, name: `Lot ${index + 1}`, amount_ht: "1000.00" })),
    } });
  });
  await page.goto(path);
  const edit = page.getByRole("button", { name: "Ajuster le budget" });
  const detail = page.getByRole("link", { name: "Affiner par lot" });
  const fees = page.getByRole("button", { name: "Ajuster les honoraires" });
  const breakdown = page.getByRole("heading", { name: "Répartition par lot" });
  await expect(breakdown).toBeVisible();
  for (const action of [edit, detail, fees]) {
    expect((await action.boundingBox())!.y).toBeLessThan((await breakdown.boundingBox())!.y);
    expect((await action.boundingBox())!.y).toBeLessThan(page.viewportSize()!.height);
  }
  await expect(detail).toHaveAttribute("href", `/projets/${projectId}/lots`);
  const banner = page.locator(".result-banner");
  await expect(banner.getByText("0,00 €", { exact: true })).toBeVisible();
  const amountSize = await banner.getByText("0,00 €", { exact: true }).evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  const unitSize = await banner.getByText(/€\/m² HT/).evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  expect(amountSize).toBeGreaterThan(unitSize);
  await page.screenshot({ path: test.info().outputPath("actions-estimation.png") });
  const scroll = page.getByRole("region", { name: "Résultat de l’estimation" });
  await scroll.evaluate(region => { region.scrollTop = region.scrollHeight; });
  await expect.poll(() => scroll.evaluate(region => region.scrollTop)).toBeGreaterThan(0);
  for (const action of [edit, detail, fees]) await expect(action).toBeInViewport({ ratio: 1 });
  await fees.press("Enter");
  const feeTitle = page.getByRole("heading", { name: "Réglage des honoraires" });
  await expect(feeTitle).toBeFocused();
  await expect(feeTitle).toBeInViewport({ ratio: 1 });
  await fees.press("Enter");
  await edit.press("Enter");
  const title = page.getByRole("heading", { name: "Ajuster le budget" });
  await expect(title).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Montant à modifier")).toBeFocused();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
  await expect(detail).toBeFocused();
  const cancel = page.getByRole("button", { name: "Annuler" });
  await cancel.press("Enter");
  await expect(edit).toBeFocused();
  await expect(title).toBeHidden();
  await expect(page.getByText(/Version du/)).toBeVisible();
  expect(requests).toBe(1);
});
