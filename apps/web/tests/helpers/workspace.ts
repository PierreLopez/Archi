import type { Page } from "@playwright/test";

export async function signOut(page: Page) {
  const menu = page.getByRole("button", { name: /^Menu/ });
  if (await menu.isVisible() && await menu.getAttribute("aria-expanded") === "false") await menu.click();
  await page.getByRole("button", { name: "Se déconnecter" }).click();
}
