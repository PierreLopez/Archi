import { expect, test, type Page } from "@playwright/test";

const project = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Atelier fictif",
  address: "Rue de test",
  property_type: "Maison",
  area_m2: "80.25",
  estimate: { status: "draft" },
};

async function fillNewProject(page: Page) {
  await page.getByLabel("Nom du projet").fill(project.name);
  await page.getByLabel("Adresse").fill(project.address);
  await page.getByRole("radio", { name: project.property_type }).check();
  await page.getByLabel("Surface (m²)").fill(project.area_m2);
}

test("créer un projet, sauvegarder automatiquement et reprendre le brouillon", async ({ page }) => {
  let stored: typeof project | undefined;
  await page.route("**/api/projects", async (route) => {
    if (route.request().method() === "POST") {
      const payload = route.request().postDataJSON();
      expect(payload.id).toMatch(/^[a-f0-9-]{36}$/);
      stored = { ...project, ...payload };
      await route.fulfill({ status: 201, json: stored });
      return;
    }
    await route.fulfill({ json: stored ? [stored] : [] });
  });
  await page.route("**/api/projects/*", async (route) => {
    if (route.request().method() === "PUT") stored = { ...stored!, ...route.request().postDataJSON() };
    await route.fulfill({ json: stored });
  });
  await page.route("**/api/projects/*/overview", route => route.fulfill({ json: { ...stored, current_estimate: null } }));
  await page.goto("/projets");
  await page.getByRole("link", { name: "Créer un projet" }).click();
  await fillNewProject(page);
  await page.screenshot({ path: test.info().outputPath("creation-projet.png") });
  await page.getByRole("button", { name: "Suivant" }).click();
  await expect(page).toHaveURL(/\/travaux$/);
  await expect(page.getByRole("heading", { name: "Décrire les travaux" })).toBeVisible();
  await page.getByRole("link", { name: /Projet, terminé/ }).click();
  await expect(page.getByText("Brouillon", { exact: true })).toBeVisible();
  await page.getByLabel("Surface (m²)").fill("85");
  await expect(page.getByRole("status")).toHaveText("Projet enregistré.");
  await expect(page.getByRole("navigation", { name: "Navigation du projet" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Étapes du brouillon" })).toBeVisible();
  await page.screenshot({ fullPage: true, path: test.info().outputPath("brouillon-projet.png") });
  await page.getByRole("link", { name: "Retour à l’aperçu" }).click();
  await page.getByRole("link", { name: "Retour aux projets" }).click();
  await page.getByRole("link", { name: /Atelier fictif/ }).click();
  await page.getByRole("link", { name: "Modifier le projet", exact: true }).click();
  await expect(page.getByLabel("Surface (m²)")).toHaveValue("85");
});

test("la création exige une adresse et une surface positive", async ({ page }) => {
  let requests = 0;
  await page.route("**/api/projects", async (route) => {
    if (route.request().method() === "POST") requests++;
    await route.fulfill({ json: [] });
  });
  await page.goto("/projets/nouveau");
  await fillNewProject(page);
  const surface = page.getByLabel("Surface (m²)");
  const address = page.getByLabel("Adresse");
  const submit = page.getByRole("button", { name: "Suivant" });
  for (const value of ["", "0", "-1"]) {
    await surface.fill(value);
    await submit.click();
    expect(await surface.evaluate((input: HTMLInputElement) => input.validity.valid)).toBe(false);
  }
  await surface.fill("80");
  await address.clear();
  await submit.click();
  expect(await address.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
  expect(requests).toBe(0);
});

test("un échec d’enregistrement conserve la saisie et permet de réessayer", async ({ page }) => {
  let attempts = 0;
  await page.route(`**/api/projects/${project.id}`, async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: project });
    attempts++;
    if (attempts === 1) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { ...project, ...route.request().postDataJSON() } });
  });
  await page.goto(`/projets/${project.id}/informations`);
  const address = page.getByLabel("Adresse");
  await address.fill("Nouvelle adresse");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Enregistrement impossible.");
  await expect(address).toHaveValue("Nouvelle adresse");
  let warned = false;
  page.once("dialog", async (dialog) => {
    warned = dialog.message().includes("modifications ne sont pas enregistrées");
    await dialog.dismiss();
  });
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  expect(warned).toBe(true);
  await expect(address).toHaveValue("Nouvelle adresse");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("status")).toHaveText("Projet enregistré.");
  expect(attempts).toBe(2);
});

test("une réponse de création perdue ne duplique pas le projet et préserve la correction", async ({ page }) => {
  let stored: typeof project | undefined;
  let attempts = 0;
  let corrected = false;
  await page.route("**/api/projects", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: [] });
    attempts++;
    const payload = route.request().postDataJSON();
    if (!stored) {
      stored = { ...project, ...payload };
      await route.abort();
      return;
    }
    expect(payload.id).toBe(stored.id);
    await route.fulfill({ status: 200, json: stored });
  });
  await page.route("**/api/projects/*", async (route) => {
    if (route.request().method() === "PUT") {
      stored = { ...stored!, ...route.request().postDataJSON() };
      corrected = true;
    }
    await route.fulfill({ json: stored });
  });
  await page.goto("/projets/nouveau");
  await fillNewProject(page);
  await page.getByRole("button", { name: "Suivant" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Création impossible.");
  await page.getByLabel("Nom du projet").fill("Atelier corrigé");
  await page.getByRole("button", { name: "Suivant" }).click();
  await expect(page.getByRole("heading", { name: "Décrire les travaux" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Atelier corrigé" })).toBeVisible();
  expect(attempts).toBe(2);
  expect(corrected).toBe(true);
});
