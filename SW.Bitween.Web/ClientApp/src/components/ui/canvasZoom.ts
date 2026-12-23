import { createContext } from "react";

/** The canvas's zoom, for what it draws to show less when zoomed out: names and health only. */
export const CanvasZoom = createContext(1);

/** Below this zoom the cards show their names and health only; their details can't be read anyway. */
export const COMPACT_BELOW = 0.6;
