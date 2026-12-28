import { expect, test, type Page } from "@playwright/test";

const project = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Atelier de la Verrière",
  address: "Rue de test",
  area_m2: "80",
  property_type: "Maison",
  status: "draft",
  estimate: { status: "draft" },
  current_estimate: null,
};
const path = `/projets/${project.id}`;

const menu = (page: Page) => page.getByRole("button", { name: /^Menu/ });
const navigation = (page: Page) => page.getByRole("navigation", { name: "Navigation principale" });

async function openNavigation(page: Page) {
  const button = menu(page);
  if (await button.isVisible() && await button.getAttribute("aria-expanded") === "false") {
    await button.focus();
    await page.keyboard.press("Enter");
  }
  await expect(navigation(page)).toBeVisible();
}

for (const width of [320, 390]) {
  test(`le menu mobile se ferme lorsque le focus atteint la page à ${width} px`, async ({ page, browserName }) => {
    await page.setViewportSize({ width, height: 568 });
    await page.route("**/api/projects", route => route.fulfill({ json: [project] }));
    await page.goto("/projets");
    const search = page.getByRole("searchbox", { name: "Rechercher un projet" });
    const advanceFocus = () => page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
    await expect(search).toBeVisible();
    await openNavigation(page);
    for (const name of ["Projets", "Références", "Paramètres"]) {
      await advanceFocus();
      await expect(navigation(page).getByRole("link", { name, exact: true })).toBeFocused();
    }
    await advanceFocus();
    await expect(page.getByRole("button", { name: "Se déconnecter" })).toBeFocused();
    await advanceFocus();
    await expect(search).toBeFocused();
    await expect(navigation(page)).toBeHidden();
  });
}

test("naviguer au clavier entre les sections et identifier la section active", async ({ page, browserName }) => {
  await page.route("**/api/projects", route => route.fulfill({ json: [] }));
  await page.route("**/api/references?page=1", route => route.fulfill({ json: { references: [], next: null } }));
  await page.route("**/api/settings/rules", route => route.fulfill({ status: 503 }));
  const documentRequests: string[] = [];
  page.on("request", request => {
    if (request.resourceType() === "document") documentRequests.push(new URL(request.url()).pathname);
  });
  await page.goto("/projets");
  const nav = navigation(page);
  const toggle = menu(page);
  const mobile = await toggle.isVisible();
  if (mobile) {
    await expect(toggle).toHaveText(/Menu.*Projets/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(nav).toBeHidden();
    await page.screenshot({ path: test.info().outputPath("navigation-repliee.png") });
  }
  await openNavigation(page);
  await expect(nav.getByRole("link")).toHaveText(["Projets", "Références", "Paramètres"]);
  await expect(nav.locator('a > span[aria-hidden="true"]')).toHaveCount(3);
  const projects = nav.getByRole("link", { name: "Projets", exact: true });
  await expect(projects).toHaveAttribute("aria-current", "page");
  await page.screenshot({ path: test.info().outputPath("navigation-projets.png") });
  if (mobile) {
    await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
    await expect(projects).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(nav).toBeHidden();
    await openNavigation(page);
  }
  await nav.getByRole("link", { name: "Références" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Chantiers de référence" })).toBeVisible();
  if (mobile) await expect(toggle).toHaveText(/Menu.*Références/);
  await openNavigation(page);
  await expect(nav.getByRole("link", { name: "Références" })).toHaveAttribute("aria-current", "page");
  await nav.getByRole("link", { name: "Paramètres" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Règles d’estimation" })).toBeVisible();
  if (mobile) await expect(toggle).toHaveText(/Menu.*Paramètres/);
  await openNavigation(page);
  await expect(nav.locator("[aria-current]")).toHaveText("Paramètres");
  await expect(nav.getByRole("link", { name: "Paramètres", exact: true }).locator(".settings-icon")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("navigation-parametres.png") });
  await nav.getByRole("link", { name: "Projets", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Projets", exact: true })).toBeVisible();
  expect(documentRequests).toEqual(["/projets"]);
});

test("recharger une URL de projet et retrouver la liste avec le filtre", async ({ page }) => {
  const endpoint = `**/api/projects/${project.id}`;
  await page.route("**/api/projects", route => route.fulfill({ json: [project] }));
  await page.route(endpoint, route => route.fulfill({ json: project }));
  await page.route(`${endpoint}/overview`, route => route.fulfill({ json: project }));
  await page.route(`${endpoint}/versions`, route =>
    route.fulfill({ json: { versions: [], current: null, initial: null, before: null } }));
  await page.goto("/projets");
  const search = page.getByRole("searchbox", { name: "Rechercher un projet" });
  await search.fill("verriere");
  await page.getByRole("link", { name: project.name, exact: true }).click();
  await expect(page).toHaveURL(path);
  const tabs = page.getByRole("navigation", { name: "Navigation du projet" });
  await expect(tabs.locator("[aria-current]")).toHaveText("Aperçu");
  await tabs.getByRole("link", { name: "Historique" }).click();
  await expect(page).toHaveURL(`${path}/historique`);
  await page.reload();
  await expect(tabs.locator("[aria-current]")).toHaveText("Historique");
  await expect(page.getByRole("heading", { name: project.name, exact: true })).toBeVisible();
  await openNavigation(page);
  await expect(navigation(page).getByRole("link", { name: "Projets", exact: true })).toHaveAttribute("aria-current", "location");
  if (await menu(page).isVisible()) await menu(page).press("Escape");
  await page.getByRole("link", { name: "Retour aux projets" }).click();
  await expect(search).toHaveValue("verriere");
});

test("annuler une navigation interne et un retour conserve les modifications", async ({ page }) => {
  const endpoint = `**/api/projects/${project.id}`;
  await page.route(`${endpoint}/overview`, route => route.fulfill({ json: project }));
  await page.route(`${endpoint}/work-criteria`, route => route.fulfill({ status: 503 }));
  await page.goto(path);
  const returnToOverview = page.getByRole("link", { name: "Retour à l’aperçu" });
  await page.getByRole("link", { name: "Reprendre la saisie" }).click();
  await expect(page).toHaveURL(`${path}/travaux`);
  const criterion = page.getByRole("radio", { name: "Rafraîchissement" });
  await criterion.check();

  const dismissWarning = () => page.waitForEvent("dialog").then(async dialog => {
    expect(dialog.message()).toContain("Des modifications ne sont pas enregistrées");
    await dialog.dismiss();
  });
  await Promise.all([dismissWarning(), returnToOverview.click()]);
  await expect(criterion).toBeChecked();
  await expect(page).toHaveURL(`${path}/travaux`);

  await Promise.all([dismissWarning(), page.evaluate(() => history.back())]);
  await expect(page).toHaveURL(`${path}/travaux`);
  await expect(criterion).toBeChecked();

  const acceptWarning = page.waitForEvent("dialog").then(dialog => dialog.accept());
  await Promise.all([acceptWarning, page.evaluate(() => history.back())]);
  await expect(page).toHaveURL(path);
  await expect(page.getByRole("heading", { name: "Estimation à compléter" })).toBeVisible();
  await page.getByRole("link", { name: "Reprendre la saisie" }).click();
  await expect(page).toHaveURL(`${path}/travaux`);
  await expect(criterion).toBeVisible();
  await expect(criterion).not.toBeChecked();
  await returnToOverview.click();
  await expect(page).toHaveURL(path);
});

test("une création confirmée après le départ ne redirige plus l’utilisateur", async ({ page }) => {
  let release!: () => void;
  const inFlight = new Promise<void>(resolve => { release = resolve; });
  let creating = false;
  await page.route("**/api/projects", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: [] });
    creating = true;
    await inFlight;
    await route.fulfill({ status: 201, json: project });
  });
  await page.route("**/api/references?page=1", route => route.fulfill({ json: { references: [], next: null } }));
  await page.goto("/projets/nouveau");
  await page.getByLabel("Nom du projet").fill(project.name);
  await page.getByLabel("Adresse").fill(project.address);
  await page.getByRole("radio", { name: "Maison" }).check();
  await page.getByRole("spinbutton", { name: "Surface" }).fill(project.area_m2);
  await page.getByRole("button", { name: "Suivant" }).click();
  await expect.poll(() => creating).toBe(true);
  await openNavigation(page);
  page.once("dialog", dialog => dialog.accept());
  await navigation(page).getByRole("link", { name: "Références" }).click();
  await expect(page.getByRole("heading", { name: "Chantiers de référence" })).toBeVisible();
  const response = page.waitForResponse(item => item.url().endsWith("/api/projects") && item.status() === 201);
  release();
  await (await response).finished();
  await page.getByRole("link", { name: "Importer un fichier" }).click();
  await expect(page).toHaveURL("/references/importer");
});

test("annuler puis accepter une navigation Avant sans Navigation API", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "navigation", { configurable: true, value: undefined }));
  const endpoint = `**/api/projects/${project.id}`;
  await page.route(endpoint, route => route.fulfill({ json: project }));
  await page.route(`${endpoint}/overview`, route => route.fulfill({ json: project }));
  await page.route(`${endpoint}/work-criteria`, route => route.fulfill({ status: 503 }));
  await page.goto(`${path}/travaux`);
  await page.getByRole("link", { name: "Retour à l’aperçu" }).click();
  await expect(page).toHaveURL(path);
  await expect(page.getByRole("heading", { name: "Estimation à compléter" })).toBeVisible();
  await page.goBack();
  const criterion = page.getByRole("radio", { name: "Rafraîchissement" });
  await criterion.check();

  async function forward(accept: boolean) {
    const warning = page.waitForEvent("dialog").then(async dialog => {
      expect(dialog.message()).toContain("Des modifications ne sont pas enregistrées");
      if (accept) await dialog.accept();
      else await dialog.dismiss();
    });
    await Promise.all([warning, page.evaluate(() => history.forward())]);
  }
  await forward(false);
  await expect(page).toHaveURL(`${path}/travaux`);
  await expect(criterion).toBeChecked();
  await forward(true);
  await expect(page).toHaveURL(path);
  await expect(page.getByRole("heading", { name: "Estimation à compléter" })).toBeVisible();
});

test("la déconnexion reste dans le menu à 320 px et suit les liens au clavier", async ({ page, isMobile, browserName }) => {
  test.skip(!isMobile, "Vérification de la navigation mobile étroite");
  await page.setViewportSize({ width: 320, height: 740 });
  await page.route("**/api/projects", route => route.fulfill({ json: [] }));
  await page.route("**/api/auth/sign-out", route => route.fulfill({ status: 204 }));
  await page.goto("/projets");
  const toggle = menu(page);
  const logout = page.getByRole("button", { name: "Se déconnecter" });
  await expect(toggle).toHaveAccessibleName(/Menu.*Projets/);
  await expect(logout).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await openNavigation(page);
  await navigation(page).getByRole("link", { name: "Paramètres" }).focus();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(logout).toBeFocused();
  await page.screenshot({ path: test.info().outputPath("navigation-320.png") });
  await logout.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(logout).toBeHidden();
  await openNavigation(page);
  await logout.press("Enter");
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
});
