import { expect, test } from "@playwright/test";

test.use({ launchOptions: { args: ["--disable-webgl"] } });

test("offers coordinate entry and models the walk without a map", async ({ page }) => {
  await page.goto("/?map=eager#area=metro-core&start=Ayala%20MRT%20Station&end=Greenbelt&mode=shade");
  await expect(page.getByTestId("map-failed")).toBeVisible();
  await page.getByRole("button", { name: "Plan shade and shelter" }).click();
  await page.getByRole("button", { name: "Draw footprint" }).click();
  const field = page.getByLabel("Longitude, latitude");
  await expect(field).toBeVisible();
  for (const point of ["121.0214, 14.55365", "121.0230, 14.55365", "121.0230, 14.55420", "121.0214, 14.55420"]) {
    await field.fill(point);
    await page.getByRole("button", { name: "Add corner" }).click();
  }
  await page.getByRole("button", { name: "Apply footprint" }).click();
  await expect(page.getByTestId("scenario-result")).toContainText("With proposed cover");
  await expect(page.getByTestId("scenario-result")).not.toContainText("Teal dashes");
});
