import type { Result, Route } from "../types";
import { findRoutes, isNight, WALK_M_PER_MIN, type Data, type Query } from "./routerClient";

export function recommendedRoute(result: Result): Route | undefined {
  return result.routes.find((route) => route.label === "recommended") ?? result.routes.find((route) => route.label === "shortest");
}

export function exposedMinutes(data: Data, query: Query, result: Result, route: Route): number | null {
  if (query.mode === "rain") {
    if (result.state !== "night") return route.sun_minutes;
    return Math.ceil((route.split.sun_m + route.split.tree_m + route.split.building_m) / WALK_M_PER_MIN * 10 - 1e-9) / 10;
  }
  return result.state === "night" || data.shade?.loaded[query.dateIdx] !== 1 ? null : route.sun_minutes;
}

export interface Departure {
  slot: number;
  minute: number;
  walk: number | null;
  exposure: number | null;
  note: string;
}

export function compareDepartures(data: Data, query: Query, start: number, end: number): Departure[] {
  return data.manifest.buckets_min.flatMap((minute, slot) => {
    if (minute < start || minute > end) return [];
    const candidate = { ...query, bucketIdx: slot, departMin: minute };
    const result = findRoutes(data, candidate);
    const route = recommendedRoute(result);
    const exposure = route ? exposedMinutes(data, candidate, result, route) : null;
    const note = !route ? "No route at this time" : exposure !== null ? "" :
      isNight(data, query.dateIdx, slot) ? "Sun too low" : "Shade data unavailable";
    return [{ slot, minute, walk: route?.minutes ?? null, exposure, note }];
  });
}
