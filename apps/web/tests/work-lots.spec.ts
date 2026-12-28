import { expect, test } from "@playwright/test";

const projectId = "11111111-1111-1111-1111-111111111111";
const api = `**/api/projects/${projectId}`;
const path = `/projets/${projectId}`;
const project = {
  id: projectId, name: "Appartement Saint-Mandé", address: "Rue fictive", area_m2: "80",
  property_type: "Appartement",
  estimate: { status: "draft", work_type: "full_renovation", finish_level: "standard", initial_condition: "fair" },
};
const sheet = [
  { key: "electricity", name: "Électricité", amount_ht: "1000.00", mode: "total", items: [] },
  { key: "plumbing", name: "Plomberie", amount_ht: "2000.00", mode: "total", items: [] },
];
const baseline = { id: "1", budget_ht: "3000.00", price_per_m2_ht: "37.50", source: "grid", created_at: "2026-12-22T19:00:00Z" };
const plan = {
  ...baseline, version: baseline, initial: baseline, difference_ht: "0", difference_rate: "0",
  lot_options: sheet, lot_conflict: null, lot_references: {
    electricity: [{ id: "a", name: "Chantier de référence", date: "2025-03-01", source: "final" }],
  },
  vat: "600.00", vat_rate: "0.20", budget_ttc: "3600.00",
  rule_source: "default", grid_price: "37.50", comparable_price: null, grid_weight: "1",
  comparable_weight: "0", comparables: [],
  fees: {
    settings: { mission: "full", mode: "grid" }, amount_ht: "390.00", effective_rate: "0.13",
    vat: "78.00", amount_ttc: "468.00", proposed_rate: "0.13", decision_required: false,
  },
};

test("le total et l’action des lots restent à portée sur une liste longue", async ({ page }, testInfo) => {
  if (testInfo.project.use.isMobile) await page.setViewportSize({ width: 320, height: 568 });
  const lots = Array.from({ length: 20 }, (_, index) => ({
    ...sheet[0], key: `lot-${index + 1}`, name: `Lot témoin ${index + 1}`,
  }));
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, route => route.fulfill({ json: { ...plan, lot_options: lots } }));
  await page.goto(`${path}/lots`);
  const list = page.getByRole("region", { name: "Lots et postes de travaux" });
  const next = page.getByRole("button", { name: "Voir l’estimation" });
  const budget = page.getByText("Budget travaux HT", { exact: true });
  const steps = page.getByRole("navigation", { name: "Étapes du brouillon" });
  const footer = page.locator(".lot-footer");
  await expect(next).toBeInViewport({ ratio: 1 });
  await expect(budget).toBeInViewport({ ratio: 1 });
  await expect(steps).toBeInViewport({ ratio: 1 });
  const footerBottom = await footer.evaluate(element => element.getBoundingClientRect().bottom);

  const last = list.getByText("Lot témoin 20", { exact: true });
  await list.press("End");
  await expect(list.getByText("Ajouter un motif", { exact: true })).toBeInViewport();
  expect(await list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await last.click();
  const amount = list.getByRole("spinbutton", { name: "Montant du lot HT" });
  await amount.click();
  await amount.fill("850");
  const save = page.getByRole("button", { name: "Enregistrer et voir l’estimation" });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(budget).toBeInViewport({ ratio: 1 });
  expect(await footer.evaluate(element => element.getBoundingClientRect().bottom)).toBe(footerBottom);
  expect(await list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(page.viewportSize()!.height);
  await page.screenshot({ path: test.info().outputPath("lots-chiffres-en-bas.png") });

  if (testInfo.project.use.isMobile) {
    await page.setViewportSize({ width: 320, height: 300 });
    await amount.scrollIntoViewIfNeeded();
    await expect(amount).toBeInViewport({ ratio: 1 });
    await expect(amount).toHaveValue("850");
    await expect(save).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(300);
    await page.screenshot({ path: test.info().outputPath("lots-hauteur-clavier.png") });
  }
});

test("personnaliser la TVA des travaux par lot et par poste", async ({ page }) => {
  let saved = false;
  const detailed = { ...sheet[0], mode: "items", items: [{
    id: "33333333-3333-4333-8333-333333333333", name: "Installation", quantity: "1", unit: "", unit_price_ht: "1000.00",
  }] };
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, route => {
    const { lot_sheet } = route.request().postDataJSON();
    if (lot_sheet) {
      expect(lot_sheet.lots[0]).toMatchObject({ vat_rate: "0.1", items: [{ vat_rate: "0.055" }] });
      saved = true;
    }
    return route.fulfill({ json: saved ? {
      ...plan, adjusted: true, vat: "455.00", budget_ttc: "3455.00",
      vat_breakdown: [{ rate: "0.055", base_ht: "1000.00", vat: "55.00" }, { rate: "0.2", base_ht: "2000.00", vat: "400.00" }],
      version: { ...baseline, id: "2" },
    } : { ...plan, lot_options: [detailed, sheet[1]] } });
  });
  await page.goto(`${path}/lots`);
  const lot = page.locator(".work-lot").filter({ hasText: "Électricité" });
  await lot.locator(":scope > summary").click();
  await lot.getByText(/^TVA du lot/).click();
  await lot.getByRole("combobox", { name: "Taux du lot", exact: true }).selectOption("0.1");
  await lot.getByRole("combobox", { name: "TVA · Installation", exact: true }).selectOption("0.055");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("tva-lot.png") });
  await page.getByRole("button", { name: "Enregistrer et voir l’estimation" }).click();
  await expect(page).toHaveURL(/\/estimation$/);
  await expect(page.getByText(/3\s*455,00/)).toBeVisible();
  await page.getByText("Détail de la TVA").click();
  await expect(page.getByText(/5,5\s*%.*1\s*000,00/)).toBeVisible();
  await page.screenshot({ fullPage: true, path: test.info().outputPath("tva-resultat.png") });
});

test("affiner, saisir des postes, ajouter et retirer un lot, réessayer puis retrouver le résultat", async ({ page }) => {
  let failed: unknown;
  let saved = false;
  let projectReads = 0;
  let estimateReads = 0;
  const persisted = {
    ...plan, version: { ...baseline, id: "2", budget_ht: "850.00" }, budget_ht: "850.00",
    price_per_m2_ht: "10.63", vat: "170.00", budget_ttc: "1020.00", adjusted: true,
    fees: { ...plan.fees, amount_ht: "110.50" },
    lots: [{ ...sheet[0], amount_ht: "750.00" }, { key: "custom", name: "Échafaudage", amount_ht: "100.00" }],
  };
  await page.route(api, route => {
    projectReads++;
    return route.fulfill({ json: project });
  });
  await page.route(`${api}/initial-estimate`, route => {
    const { lot_sheet } = route.request().postDataJSON();
    if (!lot_sheet) {
      estimateReads++;
      return route.fulfill({ json: saved ? persisted : plan });
    }
    expect(lot_sheet).toMatchObject({
      base_version_id: "1", comment: "Détail après visite",
      lots: [
        { key: "electricity", mode: "items", items: [{ name: "Prises", quantity: "3", unit: "u", unit_price_ht: "250" }] },
        { name: "Échafaudage", mode: "total", amount_ht: "100" },
      ],
    });
    if (!failed) {
      failed = lot_sheet;
      return route.fulfill({ status: 503 });
    }
    expect(lot_sheet).toEqual(failed);
    saved = true;
    return route.fulfill({ json: persisted });
  });
  await page.route(`${api}/versions`, route => route.fulfill({ json: { versions: [], current: null, initial: null, before: null } }));
  await page.goto(`${path}/estimation`);
  await page.getByRole("link", { name: /Affiner par lot/ }).click();
  await expect(page).toHaveURL(/\/lots$/);
  await expect(page.getByRole("heading", { name: "Lots concernés" })).toBeVisible();
  await expect(page.locator("summary").filter({ hasText: "Électricité" })).toBeVisible();
  await page.screenshot({ fullPage: true, path: test.info().outputPath("lots.png") });
  const electricity = page.locator("summary").filter({ hasText: "Électricité" });
  if (test.info().project.use.hasTouch) await electricity.tap();
  else await electricity.click();
  await expect(page.getByText(/Chantier de référence.*Coût final/)).toBeVisible();
  await page.getByRole("spinbutton", { name: "Montant du lot HT" }).fill("950");
  await page.getByRole("combobox", { name: "Mode de saisie" }).selectOption("items");
  const item = page.getByRole("group", { name: "Poste 1" });
  await item.getByLabel("Poste", { exact: true }).fill("Prises");
  await item.getByLabel("Quantité").fill("3");
  await item.getByLabel("Unité", { exact: true }).fill("u");
  await item.getByLabel("Prix unitaire HT").fill("250");
  await page.screenshot({ fullPage: true, path: test.info().outputPath("postes.png") });
  const plumbing = page.getByRole("checkbox", { name: "Inclure le lot Plomberie" });
  await expect(plumbing).toBeChecked();
  await plumbing.uncheck();
  await expect(page.getByText("Exclu", { exact: true })).toBeVisible();
  await expect(page.locator(".lot-budget")).toContainText(/750,00/);
  await plumbing.check();
  await expect(page.locator(".lot-budget")).toContainText(/2\s750,00/);
  await plumbing.uncheck();
  await page.getByRole("button", { name: "Ajouter un lot" }).click();
  await page.getByLabel("Nom du lot").fill("Échafaudage");
  await page.getByRole("button", { name: "Ajouter", exact: true }).click();
  await page.locator("summary").filter({ hasText: "Échafaudage" }).click();
  await page.getByRole("spinbutton", { name: "Montant du lot HT" }).fill("100");
  await expect(page.locator(".lot-budget")).toContainText(/850,00.*110,50/);
  await page.getByText("Ajouter un motif", { exact: true }).click();
  await page.getByLabel("Motif de la correction").fill("Détail après visite");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.getByRole("button", { name: "Enregistrer et voir l’estimation" }).click();
  await expect(page.getByText(/Version non confirmée/)).toBeVisible();
  await expect(page.getByLabel("Motif de la correction")).toHaveValue("Détail après visite");
  await page.getByRole("button", { name: "Réessayer l’enregistrement" }).click();
  await expect(page).toHaveURL(/\/estimation$/);
  await expect(page.getByRole("heading", { name: "Répartition par lot" })).toBeVisible();
  await expect(page.locator(".estimate-total")).toContainText(/850,00/);
  expect(projectReads).toBe(1);
  expect(estimateReads).toBe(2);

  const tabs = page.getByRole("navigation", { name: "Navigation du projet" });
  await tabs.getByRole("link", { name: "Historique" }).click();
  await expect(page.getByRole("heading", { name: "Historique des estimations" })).toBeVisible();
  await tabs.getByRole("link", { name: "Estimation" }).click();
  await expect(page.locator(".estimate-total")).toContainText(/850,00/);
  expect(projectReads).toBe(1);
  expect(estimateReads).toBe(3);

  await page.reload();
  await expect(page.locator(".estimate-total")).toContainText(/850,00/);
  expect(projectReads).toBe(2);
  expect(estimateReads).toBe(4);
});

test("les postes et leurs totaux restent lisibles avec des montants longs et du zoom", async ({ page, browserName }) => {
  const mobile = test.info().project.use.hasTouch;
  const longName = "Dépose des équipements et remise en état des menuiseries extérieures";
  const detailed = { ...sheet[0], mode: "items", items: [{
    id: "33333333-3333-4333-8333-333333333333", name: longName, unit: "mètre linéaire",
    quantity: "999999999.999", unit_price_ht: "999999999999.99",
  }] };
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, route => route.fulfill({ json: {
    ...plan, lot_options: [detailed], lot_references: {},
  } }));
  if (mobile) await page.setViewportSize({ width: 320, height: 844 });
  await page.goto(`${path}/lots`);
  const summary = page.locator("summary").filter({ hasText: "Électricité" });
  if (mobile && browserName === "chromium") {
    const zoom = await page.context().newCDPSession(page);
    await zoom.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await expect.poll(() => page.evaluate(() => window.visualViewport?.scale)).toBe(2);
    await zoom.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    await zoom.detach();
  }
  if (mobile) {
    await page.evaluate(() => { document.documentElement.style.fontSize = "20px"; });
    await summary.tap();
  } else {
    await summary.press("Enter");
  }
  const item = page.getByRole("group", { name: "Poste 1" });
  await expect(item.getByLabel("Poste", { exact: true })).toHaveValue(longName);
  const del = item.getByRole("button", { name: "Supprimer le poste 1" });
  const box = await del.boundingBox();
  const viewport = page.viewportSize()!.width;
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport);
  await page.screenshot({ fullPage: true, path: test.info().outputPath("postes-montants-longs.png") });
});

test("une répartition conflictuelle demande un changement avant validation", async ({ page }) => {
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, route => route.fulfill({ json: { ...plan, lot_conflict: "references_exceed_budget" } }));
  await page.goto(`${path}/lots`);
  await expect(page.getByText(/Les coûts des références dépassent le budget/)).toBeVisible();
  const next = page.getByRole("button", { name: "Enregistrer et voir l’estimation" });
  await expect(next).toBeDisabled();
  await page.locator("summary").filter({ hasText: "Électricité" }).click();
  await page.getByRole("spinbutton", { name: "Montant du lot HT" }).fill("500");
  await expect(next).toBeEnabled();
});

for (const sameLot of [false, true]) {
  test(sameLot ? "une modification concurrente du même lot demande un choix" : "la reprise conserve les modifications faites sur un autre lot", async ({ page }) => {
    let concurrent = false;
    let saved = false;
    const updated = sheet.map(lot => ({
      ...lot, amount_ht: lot.key === "electricity" ? (sameLot ? "1500.00" : "1000") : "3200.00",
      mode: undefined,
    }));
    await page.route(api, route => route.fulfill({ json: project }));
    await page.route(`${api}/initial-estimate`, route => {
      const { lot_sheet } = route.request().postDataJSON();
      if (!lot_sheet) return route.fulfill({
        json: concurrent ? { ...plan, version: { ...baseline, id: "2" }, lot_options: updated } : plan,
      });
      if (!concurrent) {
        expect(lot_sheet.base_version_id).toBe("1");
        concurrent = true;
        return route.fulfill({ status: 409, json: { detail: { code: "draft_changed" } } });
      }
      expect(lot_sheet.base_version_id).toBe("2");
      expect(lot_sheet.lots).toMatchObject([
        { key: "electricity", amount_ht: "500" },
        { key: "plumbing", amount_ht: "3200.00" },
      ]);
      saved = true;
      return route.fulfill({ json: plan });
    });
    await page.goto(`${path}/lots`);
    await page.locator("summary").filter({ hasText: "Électricité" }).click();
    await page.getByRole("spinbutton", { name: "Montant du lot HT" }).fill("500");
    const submit = page.getByRole("button", { name: "Enregistrer et voir l’estimation" });
    await submit.click();
    await page.getByRole("button", { name: "Reprendre ma saisie sur la version actuelle" }).click();
    if (sameLot) {
      await expect(page.getByText(/Lots modifiés aussi dans une autre version.*Électricité/)).toBeVisible();
      await expect(submit).toBeDisabled();
      await page.getByRole("button", { name: "Garder ma saisie pour ces lots" }).click();
    }
    await expect(page.getByRole("spinbutton", { name: "Montant du lot HT" })).toHaveValue("500");
    await expect(page.locator("summary").filter({ hasText: "Plomberie" })).toContainText(/3\s200,00/);
    await submit.click();
    await expect(page).toHaveURL(/\/estimation$/);
    expect(saved).toBe(true);
  });
}

test("quitter les lots demande un choix et attend la confirmation de la sauvegarde", async ({ page }) => {
  let newAmount = "1000.00";
  let attempts = 0;
  let firstRequest: unknown;
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/overview`, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, route => {
    const { lot_sheet } = route.request().postDataJSON();
    if (lot_sheet) {
      expect(lot_sheet.lots[0].amount_ht).toBe("850");
      attempts++;
      if (attempts === 1) {
        firstRequest = lot_sheet;
        return route.fulfill({ status: 503 });
      }
      expect(lot_sheet).toEqual(firstRequest);
      newAmount = "850.00";
    }
    return route.fulfill({ json: {
      ...plan, lot_plan_initialized: true, lot_options: [{ ...sheet[0], amount_ht: newAmount }, sheet[1]],
      budget_ht: newAmount === "850.00" ? "2850.00" : plan.budget_ht,
    } });
  });
  const edit = async () => {
    await page.goto(`${path}/lots`);
    await page.locator("summary").filter({ hasText: "Électricité" }).click();
    return page.getByRole("spinbutton", { name: "Montant du lot HT" });
  };
  const price = await edit();
  const estimateStep = page.getByRole("navigation", { name: "Étapes du brouillon" })
    .getByRole("link", { name: "Estimation", exact: true });
  const tabs = page.getByRole("navigation", { name: "Navigation du projet" });
  await expect(tabs).toHaveCount(0);
  const dialog = page.getByRole("dialog", { name: "Modifications des lots" });
  await price.fill("850");
  await estimateStep.press("Enter");
  await expect(dialog.getByRole("button", { name: "Rester sur les lots" })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("lots-protection.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(estimateStep).toBeFocused();
  await expect(price).toHaveValue("850");
  const menu = page.getByRole("button", { name: /^Menu/ });
  if (await menu.isVisible()) {
    await menu.click();
    const projects = page.getByRole("navigation", { name: "Navigation principale" }).getByRole("link", { name: "Projets" });
    await projects.press("Enter");
    await dialog.getByRole("button", { name: "Rester sur les lots" }).click();
    await expect(projects).toBeFocused();
    await projects.press("Escape");
    await expect(menu).toBeFocused();
  }
  await estimateStep.click();
  await dialog.getByRole("button", { name: "Enregistrer et quitter" }).click();
  await expect(page.getByText(/Version non confirmée/)).toBeVisible();
  await expect(page).toHaveURL(/\/lots$/);
  await expect(price).toHaveValue("850");
  await estimateStep.click();
  await dialog.getByRole("button", { name: "Enregistrer et quitter" }).click();
  await expect(page).toHaveURL(/\/estimation$/);
  await expect(page.locator(".estimate-total")).toContainText(/2\s850,00/);

  const savedPrice = await edit();
  await expect(savedPrice).toHaveValue("850.00");
  await savedPrice.fill("900");
  await page.getByRole("link", { name: "Retour à l’aperçu" }).click();
  await dialog.getByRole("button", { name: "Quitter sans enregistrer" }).click();
  await expect(page).toHaveURL(path);
  await tabs.getByRole("link", { name: "Estimation", exact: true }).click();
  await expect(page).toHaveURL(/\/estimation$/);
  await expect(page.locator(".estimate-total")).toContainText(/2\s850,00/);
  expect(attempts).toBe(2);
});

test("un ajout inachevé reste sur la page et Entrée ajoute le lot à la saisie", async ({ page }) => {
  let baseRequests = 0;
  await page.route(api, route => route.fulfill({ json: project }));
  await page.route(`${api}/initial-estimate`, route => {
    baseRequests++;
    expect(route.request().postDataJSON()).toEqual({});
    return route.fulfill({ json: plan });
  });
  await page.goto(`${path}/lots`);
  await page.getByRole("button", { name: "Ajouter un lot" }).click();
  const field = page.getByRole("textbox", { name: "Nom du lot" }).or(page.getByRole("combobox", { name: "Nom du lot" }));
  await field.fill("Serrurerie");
  await page.getByRole("navigation", { name: "Étapes du brouillon" }).getByRole("link", { name: "Estimation", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Modifications des lots" });
  await expect(dialog.getByText(/Ajoutez le lot en cours/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Enregistrer et quitter" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Rester sur les lots" }).click();
  await expect(field).toHaveValue("Serrurerie");
  await field.press("Enter");
  await expect(page.getByRole("checkbox", { name: "Inclure le lot Serrurerie" })).toBeChecked();
  await expect(page).toHaveURL(/\/lots$/);
  expect(baseRequests).toBe(1);
});

for (const { status, temporaryError, title } of [
  { status: 200, temporaryError: false, title: "la reconnexion conserve le lot et sa clé de sauvegarde" },
  { status: 200, temporaryError: true, title: "une vérification indisponible masque le projet puis restitue le brouillon" },
  { status: 404, temporaryError: true, title: "un autre compte ne retrouve pas les lots après une vérification indisponible" },
  { status: 401, temporaryError: false, title: "une session refusée pendant la vérification masque le brouillon" },
]) {
  test(title, async ({ page, context }) => {
    const submissions: unknown[] = [];
    let signedIn = false;
    let accessChecks = 0;
    await context.route(api, route => signedIn && status !== 200
      ? route.fulfill({ status }) : route.fulfill({ json: project }));
    await page.route(api, route => {
      if (!signedIn) return route.fulfill({ json: project });
      accessChecks++;
      if (temporaryError && accessChecks === 1) return route.fulfill({ status: 503 });
      return status === 200 ? route.fulfill({ json: project }) : route.fulfill({ status });
    });
    await context.route("**/api/auth/sign-in", route => {
      signedIn = true;
      return route.fulfill({ status: 204 });
    });
    await context.route(`${api}/initial-estimate`, route => {
      const { lot_sheet } = route.request().postDataJSON();
      if (lot_sheet) {
        submissions.push(lot_sheet);
        if (!signedIn) return route.fulfill({ status: 401 });
      }
      return route.fulfill({ json: plan });
    });
    await page.goto(`${path}/lots`);
    await page.locator("summary").filter({ hasText: "Électricité" }).click();
    const price = page.getByRole("spinbutton", { name: "Montant du lot HT" });
    await price.fill("850");
    await page.getByRole("button", { name: "Enregistrer et voir l’estimation" }).click();
    const reconnect = page.getByRole("link", { name: "Se reconnecter dans un autre onglet" });
    await expect(reconnect).toHaveAttribute("target", "_blank");
    await expect(price).toHaveValue("850");
    const popupOpened = page.waitForEvent("popup");
    await reconnect.click();
    const popup = await popupOpened;
    await popup.getByLabel("Adresse e-mail").fill("architecte@example.test");
    await popup.getByLabel("Mot de passe").fill("test-seulement");
    const verification = page.waitForResponse(response => response.url().endsWith(`/api/projects/${projectId}`));
    const dialogs: string[] = [];
    page.on("dialog", async dialog => {
      dialogs.push(dialog.type());
      await dialog.accept();
    });
    await popup.getByRole("button", { name: "Se connecter" }).click();
    expect((await verification).status()).toBe(temporaryError ? 503 : status);
    if (temporaryError) {
      await expect(page.getByRole("main").getByRole("alert")).toHaveText("Impossible de vérifier l’accès au projet.");
      await expect(page.getByRole("heading", { name: project.name })).toHaveCount(0);
      await expect(price).toHaveCount(0);
      await page.getByRole("button", { name: "Réessayer", exact: true }).click();
    }
    if (status === 200) {
      await expect(price).toHaveValue("850");
      await page.getByRole("button", { name: "Réessayer l’enregistrement" }).click();
      await expect(page).toHaveURL(/\/estimation$/);
      expect(submissions).toHaveLength(2);
      expect(submissions[1]).toEqual(submissions[0]);
    } else {
      await expect(page.getByRole("main").getByRole("alert"))
        .toHaveText(status === 404 ? "Projet introuvable." : "Votre session a expiré.");
      if (status === 401) await expect(page.getByRole("link", { name: "Se reconnecter", exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: project.name })).toHaveCount(0);
      await expect(price).toHaveCount(0);
      expect(submissions).toHaveLength(1);
    }
    expect(dialogs).toEqual([]);
  });
}

test("le retour navigateur garde le projet masqué tant que le nouvel accès est incertain", async ({ page }) => {
  let answer = 200;
  await page.route(api, route => answer === 200 ? route.fulfill({ json: project }) : route.fulfill({ status: answer }));
  await page.route(`${api}/initial-estimate`, route => route.fulfill({ json: plan }));
  const projectName = page.getByRole("heading", { name: project.name, exact: true });
  const workTitle = page.getByRole("heading", { name: "Décrire les travaux" });
  await page.goto(`${path}/travaux`);
  await expect(workTitle).toBeVisible();
  await page.getByRole("navigation", { name: "Étapes du brouillon" }).getByRole("link", { name: "Lots" }).click();
  await page.locator("summary").filter({ hasText: "Électricité" }).click();
  await page.getByRole("spinbutton", { name: "Montant du lot HT" }).fill("850");

  answer = 503;
  await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", {
    key: "archi:session-change", newValue: "autre-session-de-test",
  })));
  const accessAlert = page.getByRole("main").getByRole("alert");
  await expect(accessAlert).toHaveText("Impossible de vérifier l’accès au projet.");
  await expect(projectName).toHaveCount(0);

  page.once("dialog", dialog => dialog.accept());
  await page.goBack();
  await expect(page).toHaveURL(/\/travaux$/);
  await expect(projectName).toHaveCount(0);
  await expect(workTitle).toHaveCount(0);
  await expect(accessAlert).toHaveText("Impossible de vérifier l’accès au projet.");

  answer = 404;
  await page.getByRole("button", { name: "Réessayer", exact: true }).click();
  await expect(accessAlert).toHaveText("Projet introuvable.");
  await expect(projectName).toHaveCount(0);
  await expect(workTitle).toHaveCount(0);
});
