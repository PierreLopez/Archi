import { expect, test } from "@playwright/test";

const project = {
  id: "11111111-1111-1111-1111-111111111111", name: "Atelier fictif",
  address: "Rue de test", property_type: "Maison", area_m2: "80",
  estimate: { status: "draft", work_type: "full_renovation", finish_level: "standard", initial_condition: "fair" },
};
const path = `/projets/${project.id}/estimation`;
const api = `**/api/projects/${project.id}`;
const result = {
  price_per_m2_ht: "1200.00", budget_ht: "96000.00", vat: "19200.00", vat_rate: "0.20",
  budget_ttc: "115200.00", source: "grid", rule_source: "default", grid_price: "1200.00",
  comparable_price: null, grid_weight: "1", comparable_weight: "0", comparables: [],
};
const fees = {
  settings: { mission: "full", mode: "grid" }, amount_ht: "12480.00",
  vat: "2496.00", amount_ttc: "14976.00", effective_rate: "0.13", proposed_rate: "0.13",
  decision_required: false,
};

test("l’étape estimation propose les honoraires atelier et détaille les suppléments", async ({ page }) => {
  const defaultTerms = { full_rate: "0.11", permit_share: "0.30", pool: false, terrace: false };
  let settings = { mission: "full", mode: "atelier", atelier: defaultTerms };
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, route => {
    expect(route.request().headers()["x-archi-atelier"]).toBe("true");
    settings = route.request().postDataJSON().fee_settings ?? settings;
    const share = settings.mission === "project" ? 0.6 : 1;
    const base = 11000 * share;
    const extra = settings.atelier?.terrace ? 1000 * share : 0;
    return route.fulfill({ json: { ...result, budget_ht: "100000.00", price_per_m2_ht: "1250.00", vat: "20000.00",
      budget_ttc: "120000.00", fees: { ...fees, settings,
      amount_ht: (base + extra).toFixed(2), effective_rate: ((base + extra) / 100000).toFixed(3),
      vat: ((base + extra) * 0.2).toFixed(2), amount_ttc: ((base + extra) * 1.2).toFixed(2),
      atelier_breakdown: { full_rate: "0.11", full_amount_ht: "11000.00", mission_share: String(share),
        mission_amount_ht: base.toFixed(2), supplements_ht: extra.toFixed(2) },
    } } });
  });
  await page.goto(path);
  const picker = page.getByRole("combobox", { name: "Mission", exact: true });
  await expect(picker).toHaveValue("full");
  await expect(page.locator(".atelier-fee-amount")).toHaveText(/11\s*000,00/);
  await picker.selectOption("project");
  await expect(page.locator(".atelier-fee-amount")).toHaveText(/6\s*600,00/);
  await page.getByText("Détail des honoraires", { exact: true }).click();
  const terrace = page.getByRole("checkbox", { name: "Terrasse" });
  await terrace.click();
  await expect(page.locator(".atelier-fee-amount")).toHaveText(/7\s*200,00/);
  await expect(terrace).toBeChecked();
  await expect(page.getByText(/mission choisie.*60/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("honoraires-atelier.png") });
  await page.getByText("Ajuster les honoraires", { exact: true }).click();
  await expect(page.getByLabel("Part de la mission jusqu’au permis (%)")).toHaveValue("30");
});

test("choix de la mission, montant et taux, puis ajustement personnalisé", async ({ page }) => {
  let quote: object = result;
  await page.route(api, (route) => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, (route) => {
    const data = route.request().postDataJSON().fee_settings;
    if (data?.mode === "grid") {
      expect(data).toEqual({ mission: "full", mode: "grid" });
      quote = { ...result, fees };
    }
    if (data?.mode === "rate") {
      expect(data).toEqual({ mission: "full", mode: "rate", rate: "0.100000" });
      quote = { ...result, fees: {
        ...fees, settings: data, amount_ht: "9600.00", vat: "1920.00",
        amount_ttc: "11520.00", effective_rate: "0.10",
      } };
    }
    return route.fulfill({ json: quote });
  });
  await page.goto(path);
  await page.getByText("Tarif travaux et TVA", {exact: true}).click();
  await page.getByLabel("TVA (%)").fill("5.5");
  await page.getByRole("combobox", { name: "Mission", exact: true }).selectOption("full");
  await expect(page.getByText(/12\s480,00/)).toBeVisible();
  await expect(page.getByText(/Grille · 13/)).toBeVisible();
  await expect(page.getByLabel("TVA (%)")).toHaveValue("5.5");
  await page.getByText("Tarif travaux et TVA", {exact: true}).click();
  const panel = page.locator("details.fee-details");
  await page.getByText("Ajuster les honoraires", {exact: true}).click();
  await expect(panel.getByText(/14\s976,00/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: test.info().outputPath("honoraires.png"), fullPage: true });
  await page.getByRole("combobox", { name: "Mode de calcul" }).selectOption("rate");
  await page.getByLabel("Taux d’honoraires (%)").fill("10");
  await page.getByRole("button", { name: "Enregistrer les honoraires" }).click();
  await expect(page.getByText(/9\s600,00/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Taux personnalisé · 10/)).toBeVisible();
});

test("un forfait après changement du budget demande une décision", async ({ page }) => {
  const prior = {
    ...fees, settings: { mission: "full", mode: "manual", amount_ht: "8000.00" },
    amount_ht: null, effective_rate: null, vat: null, amount_ttc: null, decision_required: true,
  };
  await page.route(api, (route) => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, (route) => {
    const data = route.request().postDataJSON().fee_decision;
    if (!data) return route.fulfill({ json: { ...result, budget_ht: "100000.00", fees: prior } });
    expect(data).toEqual({ choice: "keep", budget_ht: "100000.00" });
    return route.fulfill({ json: {
      ...result, budget_ht: "100000.00", fees: { ...prior, amount_ht: "8000.00",
        vat: "1600.00", amount_ttc: "9600.00", effective_rate: "0.08", decision_required: false },
    } });
  });
  await page.goto(path);
  await expect(page.getByRole("heading", { name: "Le budget travaux a changé" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Recalculer au taux grille" })).toBeVisible();
  await page.getByRole("button", { name: "Conserver le forfait" }).click();
  await expect(page.getByText(/Forfait · 8/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Le budget travaux a changé" })).toHaveCount(0);
});

test("saisie directe du forfait HT", async ({ page }) => {
  await page.route(api, (route) => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, (route) => {
    const data = route.request().postDataJSON().fee_settings;
    if (!data) return route.fulfill({ json: result });
    if (data.mode === "grid") return route.fulfill({ json: { ...result, fees: { ...fees, settings: data } } });
    expect(data).toEqual({ mission: "design", mode: "manual", amount_ht: "7000" });
    return route.fulfill({ json: { ...result, fees: {
      ...fees, settings: data, amount_ht: "7000.00", effective_rate: "0.0729166667",
      vat: "1400.00", amount_ttc: "8400.00",
    } } });
  });
  await page.goto(path);
  await page.getByRole("combobox", { name: "Mission", exact: true }).selectOption("design");
  await page.getByText("Ajuster les honoraires", {exact: true}).click();
  await page.getByRole("combobox", { name: "Mode de calcul" }).selectOption("manual");
  await page.getByLabel("Forfait d’honoraires HT (€)").fill("7000");
  await page.getByRole("button", { name: "Enregistrer les honoraires" }).click();
  await expect(page.getByText(/7\s000,00/)).toBeVisible();
  await expect(page.getByText(/Forfait · 7/)).toBeVisible();
});


test("une modification en cours reste disponible et protège le budget", async ({ page }) => {
  await page.route(api, (route) => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, (route) => route.fulfill({ json: { ...result, fees } }));
  await page.goto(path);
  await page.getByText("Ajuster les honoraires", {exact: true}).click();
  await page.getByRole("combobox", { name: "Mode de calcul" }).selectOption("rate");
  const rate = page.getByLabel("Taux d’honoraires (%)");
  await rate.fill("12");
  let warned = false;
  page.once("dialog", async (dialog) => {
    warned = dialog.message().includes("modifications ne sont pas enregistrées");
    await dialog.dismiss();
  });
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  expect(warned).toBe(true);
  await expect(rate).toHaveValue("12");
  await page.getByText("Tarif travaux et TVA", {exact: true}).click();
  await expect(page.getByRole("button", {name: "Actualiser l’estimation"})).toBeDisabled();
  await page.getByRole("button", {name: "Annuler", exact: true}).click();
  await expect(page.getByRole("button", {name: "Actualiser l’estimation"})).toBeEnabled();
});

test("une relance ne renvoie pas un ancien taux après une nouvelle saisie", async ({ page }) => {
  let failed = false;
  await page.route(api, (route) => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, (route) => {
    const data = route.request().postDataJSON().fee_settings;
    if (!data) return route.fulfill({ json: { ...result, fees } });
    if (!failed) {
      failed = true;
      return route.fulfill({ status: 503 });
    }
    expect(data.rate).toBe("0.110000");
    return route.fulfill({ json: { ...result, fees: {
      ...fees, settings: data, amount_ht: "10560.00", effective_rate: "0.11",
    } } });
  });
  await page.goto(path);
  await page.getByText("Ajuster les honoraires", {exact: true}).click();
  await page.getByRole("combobox", { name: "Mode de calcul" }).selectOption("rate");
  const rate = page.getByLabel("Taux d’honoraires (%)");
  await rate.fill("10");
  await page.getByRole("button", { name: "Enregistrer les honoraires" }).click();
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeEnabled();
  await rate.fill("11");
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeDisabled();
  await page.getByRole("button", { name: "Enregistrer les honoraires" }).click();
  await expect(page.getByText(/10\s560,00/)).toBeVisible();
});

test("le menu d’honoraires utilise la charte et reste utilisable au clavier", async ({ page }) => {
  await page.route(api, (route) => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, (route) => route.fulfill({ json: { ...result, fees } }));
  await page.goto(path);
  const mission = page.getByRole("combobox", { name: "Mission", exact: true });
  await expect(mission).toHaveValue("full");
  await mission.focus();
  await page.keyboard.press("Space");
  await expect.poll(() => mission.evaluate((select) => select.matches(":open"))).toBe(true);
  await expect.poll(() => mission.evaluate((select) => getComputedStyle(select, "::picker(select)").backgroundColor))
    .toBe("rgb(255, 252, 246)");
  await page.keyboard.press("Escape");
  await expect(mission).toHaveValue("full");

  await page.getByText("Ajuster les honoraires", {exact: true}).click();
  const mode = page.getByRole("combobox", { name: "Mode de calcul" });
  await mode.focus();
  await page.keyboard.press("Space");
  await expect.poll(() => mode.evaluate((select) => select.matches(":open"))).toBe(true);
  await page.screenshot({path: test.info().outputPath("menu-ouvert.png")});
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(mode).toHaveValue("rate");
  await expect(page.getByLabel("Taux d’honoraires (%)")).toBeVisible();
});
