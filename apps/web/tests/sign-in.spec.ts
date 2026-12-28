import { expect, test, type Page } from "@playwright/test";
import { signOut } from "./helpers/workspace";

const project = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Atelier fictif",
  address: "Rue de test",
  property_type: "Maison",
  area_m2: "80.25",
};
const projectPath = `/projets/${project.id}`;

async function fillCredentials(page: Page) {
  await page.getByLabel("Adresse e-mail").fill("architecte@example.test");
  await page.getByLabel("Mot de passe").fill("test-seulement");
  await page.getByRole("button", { name: "Se connecter" }).click();
}

test("connexion, rechargement puis déconnexion", async ({ page }) => {
  let signedIn = false;
  await page.route("**/api/auth/sign-in", (route) => {
    signedIn = true;
    return route.fulfill({ status: 204 });
  });
  await page.route("**/api/projects", (route) => signedIn
    ? route.fulfill({ json: [] }) : route.fulfill({ status: 401 }));
  await page.route("**/api/auth/sign-out", (route) => {
    signedIn = false;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: test.info().outputPath("connexion.png") });
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Adresse e-mail")).toBeFocused();
  await fillCredentials(page);
  await expect(page).toHaveURL(/\/projets$/);
  await expect(page.getByText("Aucun projet enregistré.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Projets" })).toBeVisible();
  await signOut(page);
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
  await page.goto("/projets");
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
});

test("lien direct, modification et sauvegarde", async ({ page }) => {
  let signedIn = false;
  await page.route("**/api/auth/sign-in", (route) => {
    signedIn = true;
    return route.fulfill({ status: 204 });
  });
  await page.route(`**/api/projects/${project.id}/overview`, route => signedIn
    ? route.fulfill({ json: { ...project, current_estimate: null } }) : route.fulfill({ status: 401 }));
  await page.route(`**/api/projects/${project.id}`, (route) => {
    if (!signedIn) return route.fulfill({ status: 401 });
    if (route.request().method() === "PUT") {
      const updated = route.request().postDataJSON();
      expect(updated.name).toBe("Atelier modifié");
      return route.fulfill({ json: { ...project, ...updated } });
    }
    return route.fulfill({ json: project });
  });
  await page.goto(projectPath);
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
  await fillCredentials(page);
  await expect(page).toHaveURL(new RegExp(`${projectPath}$`));
  await expect(page.getByRole("heading", { name: project.name })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("projet.png") });
  await page.getByRole("link", { name: "Modifier le projet", exact: true }).click();
  await page.getByLabel("Nom du projet").fill("Atelier modifié");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByRole("status")).toHaveText("Projet enregistré.");
  await expect(page.getByRole("heading", { name: "Atelier modifié" })).toBeVisible();
});

test("identifiants refusés", async ({ page }) => {
  await page.route("**/api/auth/sign-in", (route) => route.fulfill({ status: 401 }));
  await page.goto("/");
  await fillCredentials(page);
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Adresse e-mail ou mot de passe incorrect.");
});

test("activation par invitation et confirmation du mot de passe", async ({ page }) => {
  await page.route("**/api/auth/activate", (route) => {
    expect(route.request().postDataJSON()).toEqual({
      token_hash: "invitation-fictive", password: "mot-de-passe-fictif",
    });
    return route.fulfill({ status: 204 });
  });
  await page.goto("/activation#token_hash=invitation-fictive");
  await expect(page.getByRole("heading", { name: "Activer votre compte" })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("activation.png") });
  await page.getByLabel("Nouveau mot de passe").fill("mot-de-passe-fictif");
  await page.getByLabel("Confirmer le mot de passe").fill("autre-mot-de-passe");
  await page.getByRole("button", { name: "Activer mon compte" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("identiques");
  await page.getByLabel("Confirmer le mot de passe").fill("mot-de-passe-fictif");
  await page.getByRole("button", { name: "Activer mon compte" }).click();
  await expect(page.getByRole("status")).toContainText("Votre compte est activé");
});

test("la déconnexion masque les projets dans l’autre onglet", async ({ page, context }) => {
  let signedIn = true;
  await context.route("**/api/projects", (route) => signedIn
    ? route.fulfill({ json: [project] }) : route.fulfill({ status: 401 }));
  await context.route("**/api/auth/sign-out", (route) => {
    signedIn = false;
    return route.fulfill({ status: 204 });
  });
  const secondTab = await context.newPage();
  await secondTab.addInitScript(() => {
    // Verify that the tab receives the session change even without a storage event.
    window.addEventListener("storage", event => event.stopImmediatePropagation(), true);
  });
  await Promise.all([page.goto("/projets"), secondTab.goto("/projets")]);
  await expect(page.getByText(project.name)).toBeVisible();
  await expect(secondTab.getByText(project.name)).toBeVisible();
  await signOut(page);
  await expect(secondTab.getByRole("heading", { name: "Connexion" })).toBeVisible();
  await expect(secondTab.getByText(project.name)).toHaveCount(0);
});

test("la connexion indique à qui s’adresser avec un zoom de 200 %", async ({ page, isMobile }) => {
  await page.goto("/");
  await expect(page.getByText("Accès sur invitation uniquement.")).toBeVisible();
  await expect(page.getByText(/Mot de passe oublié ou invitation perdue/)).toContainText("Contactez votre administrateur Archi.");
  if (isMobile) {
    await page.setViewportSize({ width: 640, height: 844 });
    await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
    expect(await page.evaluate(() => document.documentElement.getBoundingClientRect().width)).toBeLessThanOrEqual(640);
    const help = page.getByText(/Mot de passe oublié ou invitation perdue/);
    const box = (await help.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(640);
    await expect(help).toBeVisible();
  }
});

test("la connexion attend que le formulaire soit prêt sur un chargement lent", async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/_next\/static\/.*\.js$/, async route => {
    await pending;
    await route.continue();
  });
  await page.route("**/api/auth/sign-in", route => route.fulfill({ status: 204 }));
  await page.route("**/api/projects", route => route.fulfill({ json: [] }));
  await page.goto("/", { waitUntil: "commit" });
  const submit = page.getByRole("button", { name: "Se connecter" });
  await expect(submit).toBeDisabled();
  release();
  await expect(submit).toBeEnabled();
  await fillCredentials(page);
  await expect(page).toHaveURL(/\/projets$/);
});
