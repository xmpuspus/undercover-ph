import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// Software WebGL can stall phone automation at native DPR while drawing the 3D city.
// Keep the phone viewport and touch emulation, and use one render pixel per CSS pixel.
test.use({ deviceScaleFactor: 1 });

const fixture = JSON.parse(readFileSync(new URL("../public/data/areas/metro-core/manifest.json", import.meta.url), "utf8")) as { dates: string[] };
const day = fixture.dates.includes("2026-10-24") ? "2026-10-24" : fixture.dates[1];
const trip = `/?map=eager&now=${day}T09:00#area=metro-core&start=Ayala%20MRT%20Station&end=Greenbelt&date=${day}&time=1500&mode=shade`;

async function openTrip(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(trip);
  await expect(page.getByRole("button", { name: "Compare departures" })).toBeVisible({ timeout: 60_000 });
}

test("compares half-hour departures and makes the chosen time the new trip time", async ({ page, isMobile }) => {
  await openTrip(page);
  if (isMobile) await expect(page.getByTestId("map-play")).toBeVisible();
  await page.getByRole("button", { name: "Compare departures" }).click();
  await expect(page.getByTestId("map-play")).toHaveCount(0);
  const panel = page.getByRole("region", { name: "Compare departure times" });
  await panel.getByLabel("From", { exact: true }).fill("12:00");
  await panel.getByLabel("Until", { exact: true }).fill("16:00");
  await panel.getByRole("button", { name: "Compare", exact: true }).click();
  const rows = panel.getByRole("row");
  await expect(rows).toHaveCount(10);
  if (day === "2026-10-24") {
    await expect(rows.filter({ has: page.getByRole("button", { name: "Leave at 12 PM", exact: true }) })).toContainText("4.3 min");
    await expect(rows.filter({ has: page.getByRole("button", { name: "Leave at 4 PM", exact: true }) })).toContainText("1.7 min");
  }
  await page.screenshot({ path: test.info().outputPath("departures.png") });
  if (day === "2026-10-24") {
    await panel.getByRole("button", { name: "Use 4 PM", exact: true }).click();
  } else {
    const row = panel.getByRole("button", { name: "Leave at 4 PM", exact: true });
    await row.scrollIntoViewIfNeeded();
    await row.click();
  }
  await expect(page).toHaveURL(/time=1600/);
  await panel.getByLabel("From", { exact: true }).fill("16:00");
  await panel.getByLabel("Until", { exact: true }).fill("12:00");
  await panel.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("in order");
  await page.getByRole("button", { name: "Compare departures" }).click();
  if (isMobile) await expect(page.getByTestId("map-play")).toBeVisible();
});

test("models drawn cover, exposes both route results, and restores the baseline on reset", async ({ page }) => {
  await openTrip(page);
  await page.screenshot({ path: test.info().outputPath("baseline.png") });
  await page.getByRole("button", { name: "Plan shade and shelter" }).click();
  const panel = page.getByRole("region", { name: "Plan shade and shelter" });
  await panel.getByLabel("Proposed cover").selectOption("roof");
  await panel.getByRole("button", { name: "Draw footprint" }).click();
  const map = page.getByTestId("map");
  const canvas = map.locator("canvas.maplibregl-canvas");
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Map canvas has no bounds");
  await canvas.click({ position: { x: box.width * 0.72, y: box.height * 0.30 } });
  await expect(panel).toContainText("1 corner");
  await panel.getByRole("button", { name: "Undo corner" }).click();
  await panel.getByRole("button", { name: "Enter coordinates" }).click();
  // The roof covers the Legazpi Street sidewalk approach to Dela Rosa Street.
  for (const coordinate of ["121.0214, 14.55365", "121.0230, 14.55365", "121.0230, 14.55420", "121.0214, 14.55420"]) {
    await panel.getByLabel("Longitude, latitude").fill(coordinate);
    await panel.getByRole("button", { name: "Add corner" }).click();
  }
  await panel.getByRole("button", { name: "Apply footprint" }).click();
  const result = panel.getByTestId("scenario-result");
  await expect(result).toContainText("With proposed cover");
  if (day === "2026-10-24") await expect(result).toContainText("Teal dashes show the new recommended route.");
  await page.screenshot({ path: test.info().outputPath("proposed-roof.png") });
  const impact = (await result.innerText()).trim();
  await test.info().attach("route results", { contentType: "text/plain", body: impact });
  await panel.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(result).toHaveCount(0);
  await expect(page).toHaveURL(/time=1500/);
  await page.getByRole("button", { name: "Plan shade and shelter" }).click();
  await expect(page.getByTestId("route-peek").or(page.getByTestId("route-card")).first()).toBeVisible();
});
