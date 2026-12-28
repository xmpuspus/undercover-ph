import type { Data } from "./types";

export type Point = [number, number];
export type CoverKind = "shade" | "roof";
export interface Footprint {
  kind: CoverKind;
  points: Point[];
}
export interface AddedCover {
  roof: number;
  shade: number;
}

export const MAX_VERTICES = 24;
export const MAX_FOOTPRINTS = 12;
const MIN_POLYGON_AREA_M2 = 1;
const MAX_SPAN_M = 2_000;
const OUTSIDE_GROUND = 2 | 4 | 8 | 16 | 512 | 1024;
const EPS = 1e-10;
type Box = [number, number, number, number];

function bounds(points: Point[]): Box {
  return points.reduce<Box>(([left, bottom, right, top], [lon, lat]) =>
    [Math.min(left, lon), Math.min(bottom, lat), Math.max(right, lon), Math.max(top, lat)], [Infinity, Infinity, -Infinity, -Infinity]);
}

function sides(points: Point[]): [Point, Point][] {
  return points.map((p, i) => [p, points[(i + 1) % points.length]]);
}

function cross(x: number, y: number, a: number, b: number) {
  return x * b - y * a;
}

function onSegment(p: Point, a: Point, b: Point): boolean {
  return Math.abs(cross(p[0] - a[0], p[1] - a[1], b[0] - a[0], b[1] - a[1])) < 1e-15
    && p[0] >= Math.min(a[0], b[0]) - EPS && p[0] <= Math.max(a[0], b[0]) + EPS
    && p[1] >= Math.min(a[1], b[1]) - EPS && p[1] <= Math.max(a[1], b[1]) + EPS;
}

/** Where the drawn edge intersects segment a to b, as fractions along a to b. */
function intersections(a: Point, b: Point, c: Point, d: Point): number[] {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const ex = d[0] - c[0], ey = d[1] - c[1];
  const cx = c[0] - a[0], cy = c[1] - a[1];
  const det = cross(dx, dy, ex, ey);
  if (Math.abs(det) < 1e-15) {
    if (Math.abs(cross(cx, cy, dx, dy)) >= 1e-15) return [];
    const sq = dx * dx + dy * dy;
    if (!sq) return [];
    return [
      (cx * dx + cy * dy) / sq,
      ((d[0] - a[0]) * dx + (d[1] - a[1]) * dy) / sq,
    ].filter((t) => t >= 0 && t <= 1);
  }
  const t = cross(cx, cy, ex, ey) / det;
  const u = cross(cx, cy, dx, dy) / det;
  return t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS ? [Math.max(0, Math.min(1, t))] : [];
}

export function footprintError(points: Point[], data: Pick<Data, "mPerLon" | "mPerLat">): string | null {
  if (points.length < 3 || points.length > MAX_VERTICES) return `Add 3 to ${MAX_VERTICES} corners.`;
  if (points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90)) {
    return "Use valid longitude and latitude coordinates.";
  }
  const [left, bottom, right, top] = bounds(points);
  if ((right - left) * data.mPerLon > MAX_SPAN_M || (top - bottom) * data.mPerLat > MAX_SPAN_M) {
    return "Keep the footprint within 2 km in each direction.";
  }
  if (new Set(points.map((p) => p.join(","))).size !== points.length) return "Each corner must be at a different point.";
  const segments = sides(points);
  for (let i = 0; i < segments.length; i++) {
    const [a, b] = segments[i];
    for (let j = i + 2; j < segments.length; j++) {
      if (i === 0 && j === segments.length - 1) continue;
      const [c, d] = segments[j];
      if (intersections(a, b, c, d).length || onSegment(a, c, d) || onSegment(b, c, d)) {
        return "The sides cross. Draw the corners in order around the footprint.";
      }
    }
  }
  const area = Math.abs(segments.reduce((sum, [a, b]) => sum + cross(a[0] - left, a[1] - bottom, b[0] - left, b[1] - bottom), 0))
    * data.mPerLon * data.mPerLat / 2;
  return area >= MIN_POLYGON_AREA_M2 ? null : "Draw a footprint of at least 1 square metre.";
}

function inside(point: Point, segments: [Point, Point][]): boolean {
  const [x, y] = point;
  let odd = false;
  for (const [a, b] of segments) {
    if (onSegment(point, a, b)) return true;
    if ((a[1] > y) !== (b[1] > y) && x < a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])) odd = !odd;
  }
  return odd;
}

/** Fractions of actual sidewalk geometry under drawn cover. Roof takes priority where footprints overlap. */
export function proposedEdgeCover(data: Data, footprints: Footprint[]): Map<number, AddedCover> {
  const result = new Map<number, AddedCover>();
  const shapes = footprints.filter(({ points }) => !footprintError(points, data)).map(({ kind, points }) => ({
    kind,
    box: bounds(points),
    segments: sides(points),
  }));
  if (!shapes.length) return result;
  for (let e = 0; e < data.edgeCount; e++) {
    if (data.edgeFlags[e] & OUTSIDE_GROUND || data.edgeNonGround?.[e] || data.incompleteEdges.has(e)) continue;
    let length = 0;
    let roof = 0;
    let shade = 0;
    for (let i = data.geomOff[e] + 1; i < data.geomOff[e + 1]; i++) {
      const a: Point = [data.geomXY[2 * i - 2], data.geomXY[2 * i - 1]];
      const b: Point = [data.geomXY[2 * i], data.geomXY[2 * i + 1]];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const metres = Math.hypot(dx * data.mPerLon, dy * data.mPerLat);
      if (!metres) continue;
      length += metres;
      const nearby = shapes.filter(({ box: [left, bottom, right, top] }) =>
        Math.min(a[0], b[0]) <= right && Math.max(a[0], b[0]) >= left &&
        Math.min(a[1], b[1]) <= top && Math.max(a[1], b[1]) >= bottom);
      if (!nearby.length) continue;
      const cuts = [0, 1, ...nearby.flatMap(({ segments }) => segments.flatMap(([c, d]) => intersections(a, b, c, d)))].sort((x, y) => x - y);
      for (let j = 1; j < cuts.length; j++) {
        const width = cuts[j] - cuts[j - 1];
        if (width <= EPS) continue;
        const t = (cuts[j] + cuts[j - 1]) / 2;
        const pt: Point = [a[0] + dx * t, a[1] + dy * t];
        const contains = ({ segments }: (typeof nearby)[number]) => inside(pt, segments);
        if (nearby.some((shape) => shape.kind === "roof" && contains(shape))) roof += width * metres;
        else if (nearby.some(contains)) shade += width * metres;
      }
    }
    if (length && (roof || shade)) {
      const roofShare = Math.min(1, roof / length);
      result.set(e, { roof: roofShare, shade: Math.min(1 - roofShare, shade / length) });
    }
  }
  return result;
}
