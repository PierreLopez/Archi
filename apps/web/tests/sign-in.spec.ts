import { expect, test } from "@playwright/test";

test("connexion, liste vide et déconnexion", async ({ page }) => {
  await page.route("**/api/auth/sign-in", (route) =>
    route.fulfill({ json: { access_token: "test-token" } }),
  );
  await page.route("**/api/projects", (route) => {
    expect(route.request().headers().authorization).toBe("Bearer test-token");
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()!.width,
  );
  await expect(page.locator("form")).toHaveAttribute("method", "post");
  await page.screenshot({ path: test.info().outputPath("connexion.png") });
  await page.getByLabel("Adresse e-mail").fill("architecte@example.test");
  await page.getByLabel("Mot de passe").fill("test-seulement");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByText("Aucun projet enregistré.")).toBeVisible();
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
});

test("identifiants refusés", async ({ page }) => {
  await page.route("**/api/auth/sign-in", (route) => route.fulfill({ status: 401 }));
  await page.goto("/");
  await page.getByLabel("Adresse e-mail").fill("architecte@example.test");
  await page.getByLabel("Mot de passe").fill("incorrect");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Adresse e-mail ou mot de passe incorrect.");
});
