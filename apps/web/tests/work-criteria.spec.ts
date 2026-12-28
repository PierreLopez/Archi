import { expect, test } from "@playwright/test";

const project = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Atelier fictif",
  address: "Rue de test",
  property_type: "Maison",
  area_m2: "80.25",
};
const projectPath = `/projets/${project.id}`;
const endpoint = `**/api/projects/${project.id}`;
const blank = { status: "draft", work_type: null, finish_level: null, initial_condition: null };

test("choix uniques, sauvegarde automatique et reprise du brouillon", async ({ page }) => {
  let draft = { ...blank };
  await page.route(endpoint, (route) => route.fulfill({ json: { ...project, estimate: draft } }));
  await page.route(`${endpoint}/overview`, route => route.fulfill({ json: { ...project, estimate: draft, current_estimate: null } }));
  await page.route(`${endpoint}/work-criteria`, (route) => {
    expect(route.request().method()).toBe("PATCH");
    draft = { ...draft, ...route.request().postDataJSON() };
    return route.fulfill({ json: draft });
  });
  await page.goto(projectPath);
  await page.getByRole("link", { name: "Reprendre la saisie" }).click();
  await expect(page.getByRole("heading", { name: "Décrire les travaux", level: 2 })).toBeVisible();
  const steps = page.getByRole("navigation", { name: "Étapes du brouillon" });
  await expect(steps.locator('[aria-current="step"]')).toContainText("Travaux");
  await expect(steps.getByText("Lots", { exact: true }).locator("..")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("button", { name: "Estimer maintenant" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Détailler les lots" })).toBeDisabled();
  await expect(steps.getByRole("link", { name: "Estimation" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.getByRole("radio", { name: "Rénovation complète" }).check();
  await page.getByRole("radio", { name: "Premium" }).check();
  await page.getByRole("radio", { name: "Moyen" }).check();
  await expect(page.getByRole("status")).toHaveText("Critères enregistrés.");
  await expect(steps.getByRole("link", { name: "Estimation" })).toBeVisible();
  await expect(steps.getByRole("link", { name: "Lots", exact: true })).toBeVisible();
  await page.getByRole("radio", { name: "Rénovation partielle" }).check();
  await expect(page.getByRole("radio", { name: "Rénovation complète" })).not.toBeChecked();
  await expect(page.getByRole("status")).toHaveText("Critères enregistrés.");
  await page.screenshot({ fullPage: true, path: test.info().outputPath("travaux.png") });
  await page.reload();
  await expect(page.getByRole("radio", { name: "Rénovation partielle" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Premium" })).toBeChecked();
  await expect(page.getByRole("radio", { name: "Moyen" })).toBeChecked();
  await page.route(`${endpoint}/initial-estimate`, (route) =>
    route.fulfill({ status: 409, json: { detail: { code: "criteria_missing" } } }));
  await page.getByRole("button", { name: "Détailler les lots" }).click();
  await expect(page).toHaveURL(/\/lots$/);
  await expect(page.getByRole("heading", { name: "Lots concernés" })).toBeVisible();
  await page.goto(`${projectPath}/travaux`);
  await page.getByRole("button", { name: "Estimer maintenant" }).click();
  await expect(page).toHaveURL(/\/estimation$/);
  await expect(page.getByRole("heading", { name: "Estimation du projet", level: 2 })).toBeVisible();
});

test("l’échec de sauvegarde laisse les choix modifiables et permet de réessayer", async ({ page }) => {
  let attempts = 0;
  await page.route(endpoint, (route) => route.fulfill({ json: { ...project, estimate: blank } }));
  await page.route(`${endpoint}/work-criteria`, (route) => {
    expect(route.request().postDataJSON()).toEqual({ work_type: "heavy_restructuring" });
    attempts++;
    return attempts === 1
      ? route.fulfill({ status: 503 }) : route.fulfill({ json: { work_type: "heavy_restructuring" } });
  });
  await page.goto(`${projectPath}/travaux`);
  const choice = page.getByRole("radio", { name: "Restructuration lourde" });
  await choice.check();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Enregistrement impossible.");
  await expect(choice).toBeChecked();
  await page.getByRole("button", { name: "Réessayer" }).click();
  await expect(page.getByRole("status")).toHaveText("Critères enregistrés.");
  expect(attempts).toBe(2);
});

test("un choix modifié pendant une requête est sauvegardé ensuite", async ({ page }) => {
  const calls: object[] = [];
  let releaseFirst!: () => void;
  const first = new Promise<void>((resolve) => { releaseFirst = resolve; });
  await page.route(endpoint, (route) => route.fulfill({ json: { ...project, estimate: blank } }));
  await page.route(`${endpoint}/work-criteria`, async (route) => {
    const payload = route.request().postDataJSON();
    calls.push(payload);
    if (calls.length === 1) await first;
    await route.fulfill({ json: payload });
  });
  await page.goto(`${projectPath}/travaux`);
  await page.getByRole("radio", { name: "Économique" }).check();
  await expect.poll(() => calls.length).toBe(1);
  await page.getByRole("radio", { name: "Standard" }).check();
  releaseFirst();
  await expect(page.getByRole("status")).toHaveText("Critères enregistrés.");
  expect(calls).toEqual([{ finish_level: "economy" }, { finish_level: "standard" }]);
});

test("une session expirée ne masque pas les choix non enregistrés", async ({ page }) => {
  await page.route(endpoint, (route) => route.fulfill({ json: { ...project, estimate: blank } }));
  await page.route(`${endpoint}/work-criteria`, (route) => route.fulfill({ status: 401 }));
  await page.goto(`${projectPath}/travaux`);
  const choice = page.getByRole("radio", { name: "Rafraîchissement" });
  await choice.check();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Votre session a expiré.");
  await expect(choice).toBeChecked();
  await expect(page.getByRole("link", { name: "Se reconnecter" })).toHaveAttribute(
    "href", `/?next=${encodeURIComponent(`${projectPath}/travaux`)}`,
  );
});

test("le layout reprend un choix confirmé après avoir quitté les travaux", async ({ page }) => {
  let release!: () => void;
  const inFlight = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  await page.route(endpoint, route => route.fulfill({ json: { ...project, estimate: blank } }));
  await page.route(`${endpoint}/overview`, route => route.fulfill({ json: { ...project, estimate: blank } }));
  await page.route(`${endpoint}/work-criteria`, async route => {
    calls++;
    expect(route.request().postDataJSON()).toEqual({ finish_level: "economy" });
    await inFlight;
    await route.fulfill({ json: { ...blank, finish_level: "economy" } });
  });
  await page.goto(`${projectPath}/travaux`);
  const first = page.getByRole("radio", { name: "Économique" });
  const second = page.getByRole("radio", { name: "Standard" });
  await first.check();
  await expect.poll(() => calls).toBe(1);
  await second.check();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("link", { name: "Retour à l’aperçu" }).click();
  await expect(page.getByRole("heading", { name: "Estimation à compléter" })).toBeVisible();

  await page.goBack();
  await expect(first).toBeVisible();
  expect(await first.isChecked()).toBe(false);
  release();
  await expect(first).toBeChecked();
  await expect(second).not.toBeChecked();
  expect(calls).toBe(1);
});

test("une ancienne sauvegarde ne désactive pas la protection de la nouvelle saisie", async ({ page }) => {
  let releaseFirst!: () => void;
  let releaseSecond!: () => void;
  const first = new Promise<void>(resolve => { releaseFirst = resolve; });
  const second = new Promise<void>(resolve => { releaseSecond = resolve; });
  let calls = 0;
  await page.route(endpoint, route => route.fulfill({ json: { ...project, estimate: blank } }));
  await page.route(`${endpoint}/overview`, route => route.fulfill({ json: { ...project, estimate: blank } }));
  await page.route(`${endpoint}/work-criteria`, async route => {
    const data = route.request().postDataJSON();
    calls++;
    await (data.finish_level === "economy" ? first : second);
    await route.fulfill({ json: { ...blank, ...data } });
  });

  await page.goto(`${projectPath}/travaux`);
  await page.getByRole("radio", { name: "Économique" }).check();
  await expect.poll(() => calls).toBe(1);
  const returnToOverview = page.getByRole("link", { name: "Retour à l’aperçu" });
  page.once("dialog", dialog => dialog.accept());
  await returnToOverview.click();
  await expect(page.getByRole("heading", { name: "Estimation à compléter" })).toBeVisible();

  await page.goBack();
  const choice = page.getByRole("radio", { name: "Standard" });
  await choice.check();
  await expect.poll(() => calls).toBe(2);
  const response = page.waitForResponse(item =>
    item.url().endsWith("/work-criteria") && item.request().postDataJSON().finish_level === "economy");
  releaseFirst();
  await (await response).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  const warning = page.waitForEvent("dialog").then(async dialog => {
    expect(dialog.message()).toContain("Des modifications ne sont pas enregistrées");
    await dialog.dismiss();
  });
  await Promise.all([warning, returnToOverview.click()]);
  await expect(choice).toBeChecked();
  releaseSecond();
  await expect(page.getByRole("status")).toHaveText("Critères enregistrés.");
});
