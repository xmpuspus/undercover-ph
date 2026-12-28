import { describe, expect, it } from "vitest";
import { findRoutes } from "../route";
import { footprintError, proposedEdgeCover, type Footprint } from "../proposedCover";
import { compareDepartures, recommendedRoute } from "../../walkPlanning";
import { DAY, NIGHT, fan, makeData, pt, query } from "./helpers";

const rectangle = (kind: Footprint["kind"], left: number, bottom: number, right: number, top: number): Footprint => ({
  kind,
  points: [pt(left, bottom), pt(right, bottom), pt(right, top), pt(left, top)],
});

describe("proposed ground cover", () => {
  it("clips a sidewalk and counts overlapping tree shade and roofs once", () => {
    const { data } = fan([{ y: 0 }]);
    const proposal = proposedEdgeCover(data, [rectangle("roof", 0, -2, 200, 2), rectangle("shade", 100, -3, 300, 3)]);
    expect(proposal.get(0)?.roof).toBeCloseTo(0.5, 8);
    expect(proposal.get(0)?.shade).toBeCloseTo(0.25, 8);
    expect(recommendedRoute(findRoutes(data, query({ proposedCover: proposal })))?.split).toEqual({
      roof_m: 200, building_m: 0, tree_m: 100, sun_m: 100,
    });
    expect(recommendedRoute(findRoutes(data, query({ mode: "rain", proposedCover: proposal })))?.sun_minutes).toBe(3.1);
    expect(recommendedRoute(findRoutes(data, query()))?.sun_minutes).toBe(6.1);
  });

  it("reroutes around sun after a new footprint while preserving step-free and wet-weather constraints", () => {
    const { data } = fan([{ y: 0 }, { y: 70 }, { y: -50, flags: 16 }]);
    const roof = proposedEdgeCover(data, [rectangle("roof", 10, 2, 390, 75)]);
    const trees = proposedEdgeCover(data, [rectangle("shade", 10, 2, 390, 75)]);
    const base = recommendedRoute(findRoutes(data, query({ stepFree: true })))!;
    const sunny = recommendedRoute(findRoutes(data, query({ stepFree: true, proposedCover: trees })))!;
    const rainy = recommendedRoute(findRoutes(data, query({ stepFree: true, mode: "rain", proposedCover: roof })))!;
    expect(base.edgeIds).toEqual([1000]);
    expect(sunny.edgeIds).toEqual([1001, 1002]);
    expect(rainy.edgeIds).toEqual(sunny.edgeIds);
    expect(sunny.sun_minutes).toBeLessThan(base.sun_minutes);
    expect(recommendedRoute(findRoutes(data, query({ stepFree: true, mode: "rain", proposedCover: trees })))?.edgeIds).toEqual(base.edgeIds);
    expect(recommendedRoute(findRoutes(data, query({ stepFree: true, proposedCover: new Map() })))).toEqual(base);
  });

  it("skips off-network, elevated and indoor paths and rejects invalid footprints", () => {
    const data = makeData({
      nodes: [[0, 0], [400, 0], [0, 10], [400, 10], [0, 20], [400, 20]],
      edges: [{ u: 0, v: 1, flags: 8 }, { u: 2, v: 3, flags: 4 }, { u: 4, v: 5 }],
    });
    data.edgeNonGround![2] = 1;
    expect(proposedEdgeCover(data, [rectangle("roof", 0, -2, 400, 22)]).size).toBe(0);
    expect(proposedEdgeCover(data, [rectangle("roof", 0, 70, 400, 80)]).size).toBe(0);
    expect(footprintError([pt(0, 0), pt(10, 10), pt(0, 10), pt(10, 0)], data)).toMatch(/cross/);
  });
});

describe("departure comparison", () => {
  it("uses model slots within the selected window and marks night and unavailable shade separately", () => {
    const { data } = fan([{ y: 0 }]);
    const minutes = data.manifest.buckets_min;
    const rows = compareDepartures(data, query(), minutes[DAY], minutes[NIGHT]);
    expect(rows[0]).toMatchObject({ slot: DAY, walk: 7, exposure: 6.1 });
    expect(rows.at(-1)).toMatchObject({ slot: NIGHT, walk: 7, exposure: null, note: "Sun too low" });
    expect(compareDepartures(fan([{ y: 0 }], { shade: false }).data, query(), minutes[DAY], minutes[DAY])[0])
      .toMatchObject({ walk: 7, exposure: null, note: "Shade data unavailable" });
    expect(compareDepartures(data, query(), minutes[DAY] + 1, minutes[DAY] + 2)).toEqual([]);
  });
});
