import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import coverage from "../../public/data/areas.json";
import type { AreaInfo } from "../types";
import About from "./About";

const areas = coverage.areas as AreaInfo[];
const metro = areas.filter((a) => a.region?.id === "ncr");
const regional = areas.find((a) => a.region?.id !== "ncr")!;

function render(areas: AreaInfo[] | null) {
  return renderToStaticMarkup(createElement(About, { areas, manifest: null, onClose: () => {} }));
}

it("shows national coverage even before the regional lists load", () => {
  for (const list of [null, areas]) {
    const html = render(list);
    expect(html).toContain(`${areas.length} walking areas in the Philippines, including ${metro.length} in Metro Manila`);
    const names = html.match(/>Metro Manila<\/p><ul [^>]*data-testid="about-areas">(.*?)<\/ul>/)?.[1];
    expect(names?.match(/<li>/g)).toHaveLength(metro.length);
    expect(html).toContain("must be in the same covered area");
    expect(html).toContain("does not guarantee cooler air");
    expect(html.includes('data-testid="about-region"')).toBe(list !== null);
  }
});

it("uses the loaded list even when it differs from the build", () => {
  const html = render([metro[0], regional]);
  expect(html).toContain("2 walking areas in the Philippines, including 1 in Metro Manila");
  expect(html).toContain(regional.name);
  expect(render(metro)).not.toContain('data-testid="about-region"');
});
