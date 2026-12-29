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
  await panel.getByLabel("From", { exact: true }).fill("06:00");
  await panel.getByLabel("Until", { exact: true }).fill("08:30");
  await panel.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(panel.getByRole("alert")).toContainText("window has passed");
  await expect(panel.getByTestId("departure-results")).toHaveCount(0);
  await panel.getByLabel("Until", { exact: true }).fill("09:30");
  await panel.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(panel.getByRole("button", { name: /^Leave at / })).toHaveCount(2);
  await expect(panel.getByRole("button", { name: "Leave at 9 AM" })).toBeVisible();
  await panel.getByLabel("From", { exact: true }).fill("09:30");
  await expect(panel.getByTestId("departure-results")).toHaveCount(0);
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
  await page.getByRole("button", { name: "Compare departures" }).click();
  const comparison = page.getByRole("region", { name: "Compare departure times" });
  await comparison.getByRole("button", { name: "Compare", exact: true }).click();
  const row = comparison.getByRole("row").filter({ has: page.getByRole("button", { name: "Leave at 3 PM", exact: true }) });
  const option = comparison.getByRole("checkbox", { name: "Include proposed cover" });
  await expect(option).toBeChecked();
  if (day === "2026-10-24") await expect(row).toContainText("20 min");
  await option.uncheck();
  if (day === "2026-10-24") await expect(row).toContainText("22 min");
  await page.getByRole("button", { name: "Plan shade and shelter" }).click();
  await expect(result).toContainText("With proposed cover");
  await panel.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(result).toHaveCount(0);
  await expect(page).toHaveURL(/time=1500/);
  await page.getByRole("button", { name: "Plan shade and shelter" }).click();
  await expect(page.getByTestId("route-peek").or(page.getByTestId("route-card")).first()).toBeVisible();
});

test("the first map tap starts the selected footprint and four corners can change the walk", async ({ page, isMobile }) => {
  await openTrip(page);
  const button = page.getByRole("button", { name: "Plan shade and shelter" });
  if (isMobile) await button.tap();
  else await button.click();
  const panel = page.getByRole("region", { name: "Plan shade and shelter" });
  await panel.getByLabel("Proposed cover").selectOption("roof");
  await expect(panel).toContainText("Tap the first corner");
  await expect(page.getByTestId("map-poster")).toHaveCount(0);
  const pin = page.getByRole("img", { name: "Start", exact: true });
  await expect(pin).toBeVisible();
  const origin = await pin.boundingBox();
  if (!origin) throw new Error("The route start is missing");
  const points = isMobile ? [[89, 178], [265, 178], [265, 306], [89, 306]] : [[620, 290], [884, 295], [888, 460], [617, 456]];
  for (const [i, [x, y]] of points.entries()) {
    if (isMobile) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    await expect(panel).toContainText(`Draw a roof · ${i + 1} corner`);
    await expect(panel.getByRole("button", { name: "Apply footprint" })).toBeEnabled({ enabled: i >= 2 });
    const position = await pin.boundingBox();
    if (!position) throw new Error("The route start disappeared");
    expect(Math.hypot(position.x - origin.x, position.y - origin.y)).toBeLessThan(2);
  }
  await panel.getByRole("button", { name: "Apply footprint" }).click();
  await expect(panel.getByTestId("scenario-result")).toContainText("With proposed cover");
  if (day === "2026-10-24") await expect(panel.getByTestId("scenario-result")).toContainText("19 min");
  await panel.getByRole("button", { name: "Undo footprint" }).click();
  await expect(panel.getByTestId("scenario-result")).toHaveCount(0);
  await expect(page).toHaveURL(/time=1500/);
});

test("day playback advances the trip, keeps the draft and stops at the selected time", async ({ page, isMobile }) => {
  await page.goto(trip.replace("time=1500", "time=0900"));
  await page.getByRole("button", { name: "Plan shade and shelter" }).click();
  await page.getByRole("button", { name: "Draw footprint" }).click();
  const play = page.getByTestId(isMobile ? "planner-play" : "scrubber");
  if (isMobile) await play.tap();
  else await play.click();
  await expect(play).toHaveAttribute("aria-pressed", "true");
  await expect(page).not.toHaveURL(/time=0900/);
  if (isMobile) {
    await page.getByTestId("when-chip").tap();
    const stop = page.getByTestId("when-play");
    await expect(stop).toHaveText("Stop");
    await stop.tap();
  } else {
    await play.click();
  }
  await expect(play).toHaveAttribute("aria-pressed", "false");
  const held = page.url();
  // An accidental restart is observable only after at least one 700 ms playback interval.
  await page.waitForTimeout(1500);
  expect(page.url()).toBe(held);
  await expect(page.getByRole("button", { name: "Apply footprint" })).toBeDisabled();
});

test("a saved archive trip retains the chosen time on reload", async ({ page }) => {
  const archive = new Date(Date.parse(fixture.dates.at(-1)!) + 86400000).toISOString().slice(0, 10);
  await page.goto(trip.replace(`now=${day}`, `now=${archive}`));
  await expect(page.getByRole("button", { name: "Plan shade and shelter" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Plan shade and shelter" })).toBeVisible();
  await expect(page.getByText(/Those dates have passed/)).toBeVisible();
  await expect(page.getByTestId("now-note")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`date=${day}&time=1500`));
});

test("map taps wait for the visible route when the basemap loads slowly", async ({ page, isMobile }) => {
  let resume!: () => void;
  const pending = new Promise<void>((resolve) => { resume = resolve; });
  await page.route("https://tiles.openfreemap.org/styles/**", async (route) => {
    await pending;
    await route.abort("failed");
  });
  await openTrip(page);
  await page.getByRole("button", { name: "Plan shade and shelter" }).click();
  const panel = page.getByRole("region", { name: "Plan shade and shelter" });
  const tap = () => isMobile ? page.touchscreen.tap(185, 210) : page.mouse.click(785, 320);
  const loading = page.getByTestId("planner-map-loading");
  try {
    await expect(loading).toBeVisible();
    await expect(page.getByTestId("map-poster")).toHaveCount(0);
    await tap();
    await expect(panel.getByLabel("Proposed cover")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Apply footprint" })).toHaveCount(0);
  } finally {
    resume();
  }
  await expect(page.getByTestId("map")).toHaveAttribute("data-basemap", "fallback");
  await expect(loading).toHaveCount(0);
  await expect(panel).toContainText("Tap the first corner");
  await tap();
  await expect(panel).toContainText("1 corner");
});
