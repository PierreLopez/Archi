import { expect, test } from "@playwright/test";

const referenceId = "22222222-2222-4222-8222-222222222222";
const reference = {
  id: referenceId, name: "Atelier de Lyon", area_m2: "75", completed_on: "2025-01-03",
  municipality: "Lyon", department: "69", region: "Auvergne-Rhône-Alpes",
  work_type: "full_renovation", finish_level: "standard", initial_condition: "fair",
  initial_ht: "90000", retained_ht: "95000", final_ht: "102000",
  lot_costs: { electricity: { quotes_ht: "3000", final_ht: "0" } },
};
const detail = { reference, lot_names: { electricity: "Électricité" } };

test("crée un chantier depuis la bibliothèque et distingue zéro d’une donnée absente", async ({ page }) => {
  await page.route("**/api/references?page=1", route => route.fulfill({ json: { references: [reference], next: null } }));
  await page.route("**/api/references/catalog", route => route.fulfill({ json: { electricity: "Électricité" } }));
  await page.route(`**/api/references/${referenceId}`, route => route.fulfill({ json: detail }));
  await page.route("**/api/references", route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({
      name: "Atelier de Lyon", area_m2: "75", completed_on: "2025-01-03",
      municipality: "Lyon", department: "69", region: "Auvergne-Rhône-Alpes",
      work_type: "full_renovation", finish_level: "standard", initial_condition: "fair",
      initial_ht: "90000", retained_ht: "95000", final_ht: "102000",
      lot_costs: { electricity: { quotes_ht: "3000", final_ht: "0" } },
    });
    return route.fulfill({ status: 201, json: { id: referenceId, duplicate: false } });
  });
  await page.goto("/references");
  const menu = page.getByRole("button", { name: /Menu.*Références/ });
  if (await menu.isVisible()) await menu.click();
  const navigation = page.getByRole("navigation", { name: "Navigation principale" });
  await expect(navigation.getByRole("link", { name: "Références" })).toHaveAttribute("aria-current", "page");
  await expect(navigation.getByRole("link", { name: "Projets" })).not.toHaveAttribute("aria-current");
  await expect(page.getByRole("heading", { name: "Atelier de Lyon" })).toBeVisible();
  await page.screenshot({ fullPage: true, path: test.info().outputPath("references.png") });
  await page.getByRole("link", { name: "Nouveau chantier" }).click();
  await expect(page.locator("form.reference-form")).toHaveAttribute("method", "post");
  await page.getByLabel("Nom du chantier").fill("Atelier de Lyon");
  await page.getByLabel("Surface (m²)").fill("75");
  await page.getByLabel("Date du chantier").fill("2025-01-03");
  await page.getByLabel("Commune").fill("Lyon");
  await page.getByLabel("Département").fill("69");
  await page.getByLabel("Région").fill("Auvergne-Rhône-Alpes");
  await page.getByLabel("Type de travaux").selectOption("full_renovation");
  await page.getByLabel("Gamme").selectOption("standard");
  await page.getByLabel("État initial").selectOption("fair");
  await page.getByText("Budget et coûts HT", { exact: true }).click();
  await page.getByLabel("Budget initial (€)").fill("90000");
  await page.getByLabel("Budget retenu (€)").fill("95000");
  await page.getByLabel("Coût final (€)").fill("102000");
  await page.getByText("Coûts par lot", { exact: true }).click();
  await page.getByRole("combobox", { name: "Lot", exact: true }).selectOption("electricity");
  await page.getByRole("button", { name: "Ajouter le lot" }).click();
  const electricity = page.getByRole("group", { name: "Électricité" });
  await electricity.getByLabel("Devis artisans HT (€)").fill("3000");
  await electricity.getByLabel("Coût final HT (€)").fill("0");
  await page.getByRole("button", { name: "Enregistrer la référence" }).click();
  await expect(page).toHaveURL(`/references/${referenceId}`);
  await expect(page.getByRole("heading", { name: "Atelier de Lyon" })).toBeVisible();
  const row = page.getByRole("row", { name: /Électricité/ });
  await expect(row.getByRole("cell").nth(0)).toHaveText("—");
  const finalCost = row.getByRole("cell").nth(2);
  await expect(finalCost).toHaveText(/0,00\s€/);
  const position = await finalCost.boundingBox();
  expect(position!.x + position!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("fiche-reference.png") });
});

test("l’import affiche les références valides et les lignes à corriger", async ({ page, browserName }) => {
  let attempts = 0;
  await page.route("**/api/references/import?format=csv", route => {
    expect(route.request().method()).toBe("POST");
    // WebKit's interception does not expose a File body. The browser still opens the native picker.
    if (browserName !== "webkit") expect(route.request().postData()).toContain("Deuxième;vain");
    if (++attempts === 1) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { created: 1, duplicates: 1, errors: [
      { line: 3, column: "surface_m2", message: "nombre attendu" },
    ] } });
  });
  await page.goto("/references/importer");
  await expect(page.getByRole("link", { name: "Télécharger le modèle CSV" })).toHaveAttribute("href", "/api/references/template");
  const choice = page.getByText("Choisir un fichier", { exact: true });
  const [fileChooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    test.info().project.use.hasTouch ? choice.tap() : choice.click(),
  ]);
  const fileName = `chantiers-${"renovation".repeat(12)}.csv`;
  await fileChooser.setFiles({
    name: fileName, mimeType: "text/csv", buffer: Buffer.from("nom;surface_m2\nPremier;90\nDeuxième;vain\nPremier;90"),
  });
  const submit = page.getByRole("button", { name: "Importer", exact: true });
  await submit.click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Le fichier reste sélectionné");
  await expect(page.getByText(fileName, { exact: true })).toBeVisible();
  await submit.click();
  await expect(page.getByRole("status")).toHaveText("1 référence importée · 1 doublon ignoré · 1 ligne à corriger");
  await expect(page.getByText(/Ligne 3.*surface_m2.*nombre attendu/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("import-references.png") });
});

test("ouvrir une fiche comparable conserve une modification non enregistrée", async ({ page }) => {
  const projectId = "11111111-1111-1111-1111-111111111111";
  const estimation = `/projets/${projectId}/estimation`;
  await page.route(`**/api/projects/${projectId}`, route => route.fulfill({ json: {
    id: projectId, name: "Atelier", address: "Rue fictive", area_m2: "75", property_type: "Appartement",
    estimate: { status: "draft", work_type: "full_renovation", finish_level: "standard", initial_condition: "fair" },
  } }));
  await page.route(`**/api/projects/${projectId}/initial-estimate`, route => route.fulfill({ json: {
    price_per_m2_ht: "1300", budget_ht: "97500", vat: "19500", vat_rate: ".20", budget_ttc: "117000",
    source: "mixed", rule_source: "default", grid_price: "1200.00", comparable_price: "1533.33",
    grid_weight: ".70", comparable_weight: ".30",
    comparables: [{ id: referenceId, name: reference.name, date: reference.completed_on, source: "final",
      cost_ht: "102000", price_per_m2_ht: "1360", score: ".91", missing: [] }],
  } }));
  await page.route(`**/api/references/${referenceId}`, route => route.fulfill({ json: detail }));
  await page.goto(estimation);
  await page.getByText("Tarif travaux et TVA", { exact: true }).click();
  await page.getByLabel("TVA (%)").fill("18");
  await page.getByText("Sources du calcul", { exact: true }).click();
  await page.getByText("1 chantier retenu", { exact: true }).click();
  await page.getByRole("link", { name: reference.name }).click();
  const dialog = page.getByRole("dialog", { name: "Chantier de référence" });
  await expect(dialog.getByRole("heading", { name: reference.name })).toBeVisible();
  await expect(page).toHaveURL(estimation);
  await dialog.getByRole("button", { name: "Retour à l’estimation" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("TVA (%)")).toHaveValue("18");
  await expect(page.getByRole("link", { name: reference.name })).toBeFocused();
});
