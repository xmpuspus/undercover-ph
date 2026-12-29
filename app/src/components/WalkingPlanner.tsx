import { useDeferredValue, useMemo, useState, type FormEvent } from "react";
import { fmtMinute } from "../lib/time";
import type { Mode, Result } from "../types";
import { compareDepartures, exposedMinutes, recommendedRoute } from "../lib/walkPlanning";
import { MAX_FOOTPRINTS, MAX_VERTICES, type CoverKind, type Data, type Point, type Query } from "../lib/routerClient";

const button = "min-h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-brand hover:bg-slate-50 disabled:opacity-40";
const field = "w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-ink";
const section = "rounded-card bg-white p-3 text-ink shadow-card";

const clockTime = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
function readTime(value: string) {
  const [h, m] = value.split(":").map(Number);
  return value ? h * 60 + m : NaN;
}

export function DepartureComparison({ data, query, earliestMinute, proposedCover, onPick }: {
  data: Data;
  query: Query;
  earliestMinute: number;
  proposedCover?: Query["proposedCover"];
  onPick(slot: number, minute: number): void;
}) {
  const first = Math.min(1439, Math.ceil(Math.max(earliestMinute, query.departMin) / 30) * 30);
  const [start, setStart] = useState(() => clockTime(first));
  const [end, setEnd] = useState(() => clockTime(Math.min(1439, first + 120)));
  const [includeCover, setIncludeCover] = useState(true);
  const [window, setWindow] = useState<[number, number] | null>(null);
  const [error, setError] = useState("");
  const request = useMemo(() => ({
    data, query: includeCover && proposedCover ? { ...query, proposedCover } : query, window, earliestMinute,
  }), [data, query, window, earliestMinute, proposedCover, includeCover]);
  const deferred = useDeferredValue(request);
  const rows = useMemo(() => deferred.window ? compareDepartures(deferred.data, deferred.query,
    Math.max(deferred.earliestMinute, deferred.window[0]), deferred.window[1]) : [], [deferred]);
  const dated = data.manifest.dates[query.dateIdx];
  const best = rows.reduce<(typeof rows)[number] | null>((lowest, row) =>
    row.exposure !== null && (!lowest || row.exposure < (lowest.exposure ?? Infinity)) ? row : lowest, null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const from = readTime(start), to = readTime(end);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from > to) {
      setError("Enter a start and end time in order on the same day.");
      setWindow(null);
      return;
    }
    if (to < earliestMinute) {
      setError("This window has passed. Choose a later departure or another date.");
      setWindow(null);
      return;
    }
    setError("");
    setWindow([from, to]);
  };
  return (
    <section className={section} aria-label="Compare departure times">
      <h2 className="text-base font-semibold">Compare departure times</h2>
      <p className="mb-3 text-xs leading-snug text-slate-600">
        {dated}, Manila time. Compare the recommended walk at each available half-hour.
        {earliestMinute > 0 && " Earlier times today are excluded."}
      </p>
      {proposedCover && <label className="mb-2 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={includeCover} onChange={(event) => setIncludeCover(event.target.checked)} />
        Include proposed cover
      </label>}
      <form onSubmit={submit} onChange={() => { setWindow(null); setError(""); }} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
        <label className="min-w-0 text-xs font-medium">From <input className={field} type="time" value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="min-w-0 text-xs font-medium">Until <input className={field} type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        <button className={button}>Compare</button>
      </form>
      {error && <p role="alert" className="mt-2 text-sm text-red-800">{error}</p>}
      {request !== deferred && <p role="status" className="mt-2 text-sm text-slate-600">Comparing walks…</p>}
      {deferred.window && request === deferred && (
        rows.length ? <>
        {best && <div className="mt-3 flex items-center justify-between gap-2 rounded-lg bg-emerald-50 px-2 py-1.5 text-xs text-emerald-900">
          <p><strong>Least exposure</strong><br />{best.exposure?.toFixed(1)} min {query.mode === "shade" ? "in sun" : "without a roof"}</p>
          <button type="button" className={button} onClick={() => onPick(best.slot, best.minute)}>Use {fmtMinute(best.minute, true)}</button>
        </div>}
        <div tabIndex={0} role="region" aria-label="Departure options" className="mt-2 max-h-[min(34dvh,27rem)] overflow-y-auto overscroll-contain">
        <table className="w-full text-left text-xs tabular-nums" data-testid="departure-results">
          <thead><tr className="border-b border-slate-200 text-slate-600"><th className="py-2">Leave</th><th>Walk</th><th>{query.mode === "shade" ? "In sun" : "Without a roof"}</th></tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.slot} className="border-b border-slate-100">
              <td className="py-1">
                <button type="button" disabled={row.walk === null} className={button} onClick={() => onPick(row.slot, row.minute)}
                  aria-label={`Leave at ${fmtMinute(row.minute, true)}`} aria-pressed={row.minute === query.departMin}>{fmtMinute(row.minute, true)}</button>
              </td>
              <td>{row.walk === null ? "N/A" : `${row.walk} min`}</td>
              <td className={row.exposure !== null && row.exposure === best?.exposure ? "font-semibold text-emerald-800" : "text-slate-700"}>
                {row.exposure === null ? row.note : `${row.exposure.toFixed(1)} min`}
                {row.exposure !== null && row.exposure === best?.exposure && <span className="sr-only">, lowest exposure in window</span>}
              </td>
            </tr>
          ))}</tbody>
        </table>
        </div>
        </> : <p role="status" className="mt-2 text-sm">No half-hour slots in this window. Choose a wider window.</p>
      )}
    </section>
  );
}

interface ProposalProps {
  data: Data;
  query: Query;
  baseline: Result;
  scenario: Result | null;
  count: number;
  matchedEdges: number;
  draft: { kind: CoverKind; points: Point[] } | null;
  mapReady: boolean;
  playback: { playing: boolean; onToggle(): void } | null;
  kind: CoverKind;
  onKind(kind: CoverKind): void;
  message: string;
  onStart(): void;
  onAdd(point: Point): void;
  onUndo(): void;
  onFinish(): void;
  onCancel(): void;
  onReset(): void;
}

function metric(mode: Mode, value: number | null) {
  return value === null ? "Sun estimate unavailable" : `${value.toFixed(1)} min ${mode === "shade" ? "in sun" : "without a roof"}`;
}

export function CoverPlanner(p: ProposalProps) {
  const [coords, setCoords] = useState("");
  const [error, setError] = useState("");
  const [coordinateEntry, setCoordinateEntry] = useState(false);
  const base = recommendedRoute(p.baseline);
  const change = p.scenario ? recommendedRoute(p.scenario) : undefined;
  const current = base ? exposedMinutes(p.data, p.query, p.baseline, base) : null;
  const proposed = p.scenario && change ? exposedMinutes(p.data, p.query, p.scenario, change) : null;
  const difference = current !== null && proposed !== null ? Number((proposed - current).toFixed(1)) : null;
  const differs = base && change && base.edgeIds.join(",") !== change.edgeIds.join(",");

  const addCoord = (event: FormEvent) => {
    event.preventDefault();
    const parts = coords.trim().split(/\s*,\s*/);
    const [lon, lat] = parts.map(Number);
    if (parts.length !== 2 || parts.some((part) => !part) || !Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) {
      setError("Enter longitude, latitude as two decimal numbers.");
      return;
    }
    p.onAdd([lon, lat]);
    setCoords("");
    setError("");
  };
  return (
    <section className={section} aria-label="Plan shade and shelter">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h2 className="text-base font-semibold">Plan shade and shelter</h2>
        {p.playback && (
          <button type="button" className={button} data-scrubber data-testid="planner-play" aria-pressed={p.playback.playing}
            aria-label={p.playback.playing ? "Stop playing the day" : "Play the day in 30-minute steps"} onClick={p.playback.onToggle}>
            {p.playback.playing ? "Stop" : "Play day"}
          </button>
        )}
      </div>
      <p className="text-xs leading-snug text-slate-600">
        Trees add shade. A roof also shelters from rain.
        {!p.draft && p.count < MAX_FOOTPRINTS && (p.mapReady
          ? " Tap the first corner on the map or select Draw footprint."
          : " Select Draw footprint to enter corners by longitude and latitude.")}
      </p>
      {p.draft ? (
        <div className="mt-2 space-y-2">
          <p className="text-sm font-medium" aria-live="polite">{p.draft.kind === "roof" ? "Draw a roof" : "Draw tree shade"} · {p.draft.points.length} {p.draft.points.length === 1 ? "corner" : "corners"}</p>
          <p className="text-xs text-slate-600">{p.mapReady ? "Tap at least three corners around a path on the map." : "Enter at least three corners around a path below."} Then apply the footprint.</p>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={button} onClick={p.onFinish} disabled={p.draft.points.length < 3}>Apply footprint</button>
            <button type="button" className={button} onClick={p.onUndo} disabled={!p.draft.points.length}>Undo corner</button>
            <button type="button" className={button} onClick={() => { setError(""); setCoords(""); p.onCancel(); }}>Cancel</button>
          </div>
          {p.mapReady && <button type="button" aria-expanded={coordinateEntry} className="text-xs font-medium text-brand underline" onClick={() => setCoordinateEntry((v) => !v)}>Enter coordinates</button>}
          {(coordinateEntry || !p.mapReady) && (
            <form onSubmit={addCoord} className="flex items-end gap-2">
              <label className="min-w-0 flex-1 text-xs">Longitude, latitude<input className={field} value={coords} onFocus={() => setCoordinateEntry(true)} onChange={(e) => setCoords(e.target.value)} placeholder="121.02, 14.55" /></label>
              <button className={button} disabled={p.draft.points.length >= MAX_VERTICES}>Add corner</button>
            </form>
          )}
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-end gap-1.5">
          <label className="text-xs font-medium">Proposed cover
            <select className={field} value={p.kind} onChange={(e) => p.onKind(e.target.value as CoverKind)}>
              <option value="shade">Tree shade</option><option value="roof">Roof</option>
            </select>
          </label>
          <button type="button" className={button} disabled={p.count >= MAX_FOOTPRINTS} onClick={p.onStart}>Draw footprint</button>
          {p.count > 0 && <button type="button" className={button} onClick={p.onUndo}>Undo footprint</button>}
          {p.count > 0 && <button type="button" className={button} onClick={p.onReset}>Reset</button>}
        </div>
      )}
      {(p.message || error) && <p role="status" className="mt-2 text-sm text-slate-700">{error || p.message}</p>}
      {p.count > 0 && <p className="mt-2 text-xs text-slate-600">{p.count} {p.count === 1 ? "footprint" : "footprints"} · {p.matchedEdges} mapped path segments intersect</p>}
      {change && base && (
        <div className="mt-2" data-testid="scenario-result">
          <dl className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2 text-xs tabular-nums">
            <div><dt className="font-semibold text-slate-700">Current route</dt><dd>{base.length_m.toLocaleString()} m · {base.minutes} min</dd><dd>{metric(p.query.mode, current)}</dd></div>
            <div><dt className="font-semibold text-teal-800">With proposed cover</dt><dd>{change.length_m.toLocaleString()} m · {change.minutes} min</dd><dd>{metric(p.query.mode, proposed)}</dd></div>
          </dl>
          <p className="mt-1 text-xs text-slate-700">
            {difference === 0 ? "Modeled exposure stays the same. " :
              difference !== null ? `${Math.abs(difference).toFixed(1)} min ${difference > 0 ? "more" : "less"} ${p.query.mode === "shade" ? "in sun" : "without a roof"}. ` : ""}
            {differs ? (p.mapReady ? "Teal dashes show the new recommended route." : "The recommended path changes.") : "The recommended path stays the same."}
          </p>
        </div>
      )}
      <p className="mt-2 text-xs leading-snug text-slate-600">
        Cover is estimated from the mapped path within the footprint. Tree heights, moving shadows and construction feasibility are outside this model. Drawings stay in this tab.
      </p>
    </section>
  );
}
