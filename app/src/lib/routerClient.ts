// The only module that imports the router. Everything else goes through here.
export { WALK_M_PER_MIN, MAX_SNAP_M, REC_MAX_DETOUR, REC_MIN_CUT, findRoutes, footprintError, isNight, loadData, loadShadeDate, MAX_FOOTPRINTS, MAX_VERTICES, openAt, placeKeys, proposedEdgeCover, searchPlaces, snapToNode } from "./router/index";
export type { CoverKind, Data, Footprint, Point, Query } from "./router/index";
