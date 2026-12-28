import { expect, test } from "@playwright/test";

const projectId = "11111111-1111-1111-1111-111111111111";
const api = `**/api/projects/${projectId}`;
const path = `/projets/${projectId}`;
const project = {
  id: projectId, name: "Atelier de démonstration", address: "Rue fictive", area_m2: "80", property_type: "Appartement",
  estimate: { status: "draft", work_type: "full_renovation", finish_level: "standard", initial_condition: "fair" },
};
const first = {
  id: "1", created_at: "2026-12-22T09:00:00Z", budget_ht: "96000.00", target: null, comment: "",
  fees_ht: null, fee_pending: false, area_m2: "80", lots: [],
};
const older = {
  ...first, id: "2", target: "lots", budget_ht: "110000.00", comment: "Premiers devis", fees_ht: "14300.00",
  created_at: "2026-12-22T10:00:00Z", lots: [{ key: "electricity", name: "Électricité", amount_ht: "12000.00" }],
};
const current = {
  ...older, id: "3", budget_ht: "115000.00", fees_ht: "14950.00", comment: "Devis ajustés",
  created_at: "2026-12-22T11:00:00Z", lots: [{ key: "plumbing", name: "Plomberie", amount_ht: "16000.00" }],
};
const restored = { ...older, id: "4", target: "restore", created_at: "2026-12-22T12:00:00Z" };

test("nommer une version et retrouver l’écart au budget validé dans l’aperçu", async ({ page }) => {
  await page.route("**/api/projects", route => route.fulfill({ json: [
    { ...project, status: "accepted", budget_ht: current.budget_ht, fees_ht: current.fees_ht },
  ] }));
  let name: string | null = null;
  let approved: string | null = null;
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/versions`, route => route.fulfill({ json: {
    versions: [current, { ...older, name }, first], before: null, current: "3", initial: "1", approved,
  } }));
  await page.route(`${api}/versions/2`, route => {
    if (route.request().method() === "PATCH") {
      ({ name } = route.request().postDataJSON());
      expect(name).toBe("Budget client validé");
      return route.fulfill({ json: { id: "2", name } });
    }
    return route.fulfill({ json: { ...older, name } });
  });
  await page.route(`${api}/approved-version`, route => {
    expect(route.request().postDataJSON()).toEqual({ version_id: "2", expected_version_id: null });
    approved = "2";
    return route.fulfill({ json: { approved } });
  });
  await page.route(`${api}/overview`, route => route.fulfill({ json: { ...project, current_estimate: {
    budget_ht: current.budget_ht, price_per_m2_ht: "1437.50", area_m2: project.area_m2, fees_ht: current.fees_ht,
    fee_pending: false, approved_budget: approved ? { name, budget_ht: older.budget_ht, difference_ht: "5000.00" } : undefined,
  } } }));

  await page.goto(`${path}/historique`);
  const rows = page.getByRole("table", { name: "Versions enregistrées" }).getByRole("row");
  await rows.filter({ hasText: "110" }).getByRole("button", { name: "Voir", exact: true }).click();
  await page.getByText("Renommer la version", { exact: true }).click();
  await page.getByLabel("Nom de la version").fill("Budget client validé");
  await page.getByRole("button", { name: "Enregistrer le nom" }).click();
  await expect(page.getByRole("heading", { name: "Budget client validé" })).toBeVisible();
  await page.getByRole("button", { name: "Marquer comme budget validé" }).click();
  await expect(rows.filter({ hasText: "Budget client validé" })).toContainText("Budget validé");
  await expect(rows.filter({ hasText: "115" })).toContainText("Version courante");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("budget-historique.png") });
  await page.getByRole("link", { name: "Aperçu" }).click();
  await expect(page.getByText("Budget courant HT").locator("..")).toContainText(/115\s000,00/);
  await expect(page.getByText("Budget validé HT").locator("..")).toContainText(/110\s000,00/);
  await expect(page.getByText("Écart au budget validé")).toBeVisible();
  await expect(page.getByText(/\+5\s*000,00/)).toBeVisible();
  await page.screenshot({ fullPage: true, path: test.info().outputPath("budget-apercu.png") });
  await page.getByRole("link", { name: "Retour aux projets" }).click();
  await expect(page.getByText("Budget courant HT").locator("..")).toContainText(/115\s000,00/);
});

test("compare les budgets, honoraires et lots puis restaure une ancienne version", async ({ page }) => {
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/overview`, route => route.fulfill({ json: { ...project, current_estimate: {
    budget_ht: current.budget_ht, price_per_m2_ht: "1437.50", area_m2: project.area_m2, fees_ht: current.fees_ht, fee_pending: false,
  } } }));
  await page.route(`${api}/versions`, route => route.fulfill({ json: {
    versions: [current, older, first], before: null, current: "3", initial: "1",
  } }));
  for (const version of [current, older, first]) {
    await page.route(`${api}/versions/${version.id}`, route => route.fulfill({ json: version }));
  }
  await page.route(`${api}/versions/restore`, route => {
    expect(route.request().postDataJSON()).toMatchObject({ version_id: "2", base_version_id: "3" });
    return route.fulfill({ json: { version: restored } });
  });

  await page.goto(path);
  await page.getByRole("link", { name: "Historique", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Historique des estimations" })).toBeVisible();
  const snapshots = page.getByRole("table", { name: "Versions enregistrées" });
  await expect(snapshots.getByText("Version courante")).toBeVisible();
  await expect(snapshots.getByRole("button", { name: "Voir", exact: true }).first())
    .toHaveCSS("white-space", "nowrap");
  await page.screenshot({ fullPage: true, path: test.info().outputPath("historique.png") });
  const compareButton = page.getByRole("button", { name: "Comparer les versions" });
  const selected = page.getByText(/^[0-2]\/2 sélectionnées$/);
  await expect(compareButton).toBeDisabled();
  await expect(selected).toHaveText("0/2 sélectionnées");
  await snapshots.getByRole("checkbox").nth(0).press("Space");
  await expect(selected).toHaveText("1/2 sélectionnées");
  await snapshots.getByRole("checkbox").nth(1).press("Space");
  await expect(selected).toHaveText("2/2 sélectionnées");
  await compareButton.press("Enter");
  const compare = page.getByRole("region", { name: "Comparaison des versions" });
  await expect(compare.getByRole("heading")).toBeFocused();
  await expect(compare.getByText("Écart du budget travaux HT").locator("..")).toContainText(/\+5\s000,00/);
  await expect(compare.getByText("Écart des honoraires HT").locator("..")).toContainText(/\+650,00/);
  await expect(compare.getByRole("row", { name: /Budget travaux/ })).toContainText(/\+5\s000,00/);
  await expect(compare.getByRole("row", { name: /Honoraires/ })).toContainText(/\+650,00/);
  await expect(compare.getByRole("row", { name: /Électricité/ })).toContainText(/−12\s000,00/);
  await expect(compare.getByRole("row", { name: /Plomberie/ })).toContainText(/\+16\s000,00/);
  await expect(compare.getByText("Premiers devis")).toBeVisible();
  await expect(compare.getByText("Devis ajustés")).toBeVisible();
  if (test.info().project.use.hasTouch) {
    await expect(snapshots.locator(".history-date-compact").first()).toBeVisible();
    const scroll = compare.getByRole("region", { name: "Tableau des écarts" });
    expect(await scroll.evaluate(region => region.scrollWidth > region.clientWidth)).toBe(true);
    await scroll.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => scroll.evaluate(region => region.scrollLeft)).toBeGreaterThan(0);
    await scroll.evaluate(region => { region.scrollLeft = 0; });
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("comparaison.png") });

  await snapshots.getByRole("button", { name: "Voir", exact: true }).nth(1).click();
  await expect(page.getByText("Premiers devis")).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Restaurer cette version" }).click();
  await expect(page.getByText("Estimation restaurée dans une nouvelle version.", { exact: true })).toBeVisible();
  await expect(snapshots.getByRole("row", { name: /Restauration/ })).toContainText("Version courante");
  await expect(snapshots.getByRole("row", { name: /Initiale/ })).toBeVisible();
  await expect(snapshots.getByRole("row")).toHaveCount(5);
  await expect(page.getByRole("navigation", { name: "Navigation du projet" })
    .getByRole("link", { name: "Estimation", exact: true })).toHaveAttribute("href", `${path}/estimation`);
});

test("une version seule est consultable sans comparaison ni restauration", async ({ page }) => {
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/versions`, route => route.fulfill({ json: {
    versions: [first], before: null, current: "1", initial: "1",
  } }));
  await page.route(`${api}/versions/1`, route => route.fulfill({ json: first }));
  await page.goto(`${path}/historique`);
  await expect(page.getByText("Deux versions sont nécessaires pour comparer les estimations.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Comparer les versions" })).toBeDisabled();
  await page.getByRole("button", { name: "Voir", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Version du/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Restaurer cette version" })).toHaveCount(0);
});

test("une enveloppe globale ne génère pas d’écart fictif par lot", async ({ page }) => {
  const empty = { ...first, id: "4", created_at: "2026-12-22T12:00:00Z",
    budget_ht: "0.00", lots_allocated: true, target: "lots" };
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/versions`, route => route.fulfill({ json: {
    versions: [empty, older, first], before: null, current: "4", initial: "1",
  } }));
  for (const version of [empty, older, first]) {
    await page.route(`${api}/versions/${version.id}`, route => route.fulfill({ json: version }));
  }
  await page.goto(`${path}/historique`);
  const snapshots = page.getByRole("table", { name: "Versions enregistrées" });
  await snapshots.getByRole("checkbox").nth(1).check();
  await snapshots.getByRole("checkbox").nth(2).check();
  const compareButton = page.getByRole("button", { name: "Comparer les versions" });
  await compareButton.click();
  const compare = page.getByRole("region", { name: "Comparaison des versions" });
  const electricity = compare.getByRole("row", { name: /Électricité/ });
  await expect(electricity.getByRole("cell").nth(0)).toHaveText("Non ventilé");
  await expect(electricity.getByRole("cell").nth(1)).toHaveText(/12\s000,00/);
  await expect(electricity.getByRole("cell").nth(2)).toHaveText("—");
  await expect(compare.getByRole("row", { name: /Budget travaux/ })).toContainText(/\+14\s000,00/);
  await expect(compare.getByText("Premiers devis")).toBeVisible();
  await page.screenshot({ fullPage: true, path: test.info().outputPath("comparaison-enveloppe.png") });

  await snapshots.getByRole("checkbox").nth(2).uncheck();
  await snapshots.getByRole("checkbox").nth(0).check();
  await compareButton.click();
  await expect(electricity.getByRole("cell").nth(1)).toHaveText("—");
  await expect(electricity.getByRole("cell").nth(2)).toHaveText(/−12\s000,00/);
});

test("l’historique laisse la place au nom et au montant sur 320 px", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Vérification de la disposition mobile étroite");
  await page.setViewportSize({ width: 320, height: 740 });
  const longName = "Rénovation complète de la maison avec révision des devis par l’architecte";
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/versions`, route => route.fulfill({ json: {
    versions: [{ ...current, name: longName, budget_ht: "1234567.89" }, older],
    before: null, current: "3", initial: "2", approved: "2",
  } }));
  await page.goto(`${path}/historique`);
  const table = page.getByRole("table", { name: "Versions enregistrées" });
  const row = table.getByRole("row", { name: /Rénovation complète/ });
  const identity = row.getByRole("rowheader");
  const budget = row.getByText(/1\s234\s567,89/);
  await expect(identity).toContainText(longName);
  await expect(identity).toContainText("Version courante");
  await expect(table.getByText("Budget validé", { exact: true })).toBeVisible();
  expect((await identity.boundingBox())!.width).toBeGreaterThan(220);
  expect((await budget.boundingBox())!.y).toBeGreaterThanOrEqual((await identity.boundingBox())!.y + (await identity.boundingBox())!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("historique-320.png") });
});
