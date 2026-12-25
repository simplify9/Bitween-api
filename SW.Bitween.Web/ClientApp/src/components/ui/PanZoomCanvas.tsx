import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CanvasZoom } from "./canvasZoom";
import { Maximize2, Minus, Plus } from "lucide-react";

/**
 * A scrollable diagram surface: scroll or drag the background to pan, pinch or
 * Ctrl + scroll to zoom.
 *
 * Pannable but never free-form - nodes are not dragged in either diagram that uses
 * this, because both layouts are derived from the configuration and rearranging them
 * could only produce pictures that disagree with it. What panning buys is real: a
 * gateway's routes, or a topology of a dozen gateways, is wider and taller than any
 * screen.
 *
 * Shared by the bus-gateway studio and the flow map so the two feel like one tool.
 * The zoom range, the keyboard shortcuts and the control cluster all have to agree
 * between them, and two copies of this would start disagreeing on the first edit.
 */

/** Low enough for a large map to fit whole; above the maximum nodes are bigger than they were drawn for. */
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 1.5;
/** One click of − or +. */
const STEP = 1.2;

const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));

export function PanZoomCanvas({
  children,
  /** Changes when the subject changes - the view returns to the start of it. */
  resetKey,
  /** What the fit control offers, e.g. "Fit the whole path". Shown in its tooltip. */
  fitLabel,
  contentClassName = "",
  contentStyle,
  /** Extra controls drawn over the top-left of the canvas, e.g. a search bar. */
  overlay,
}: {
  children: ReactNode;
  resetKey: string;
  fitLabel: string;
  contentClassName?: string;
  contentStyle?: CSSProperties;
  overlay?: ReactNode;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  /** Height of the room left for the overlay (`h-16`). It sits outside the zoom, so it never scales. */
  const spacer = overlay ? 64 : 0;
  /**
   * The point to keep still while zooming, in viewport pixels, and where it was on the content.
   * Applied after the zoom has reflowed the content, which is when the new scroll extents exist.
   */
  const anchor = useRef<{ x: number; y: number; cx: number; cy: number; spacer: number } | null>(null);

  // A new subject means a new diagram: start it at the beginning rather than
  // wherever the last one happened to be scrolled to.
  useEffect(() => {
    viewport.current?.scrollTo({ left: 0, top: 0 });
  }, [resetKey]);

  useLayoutEffect(() => {
    const box = viewport.current;
    const a = anchor.current;
    if (!box || !a) return;
    anchor.current = null;
    box.scrollLeft = a.cx * zoom - a.x;
    box.scrollTop = a.cy * zoom + a.spacer - a.y;
  }, [zoom]);

  /** Zoom to `next`, keeping the content under (x, y) - the viewport's centre by default - where it is. */
  const zoomTo = (next: number, x?: number, y?: number) => {
    const box = viewport.current;
    if (!box) return;
    const z = clamp(next);
    if (z === zoom) return;
    const px = x ?? box.clientWidth / 2;
    const py = y ?? box.clientHeight / 2;
    // The overlay's spacer sits outside the zoom, so it is taken off before scaling and put back after.
    anchor.current = { x: px, y: py, cx: (box.scrollLeft + px) / zoom, cy: (box.scrollTop + py - spacer) / zoom, spacer };
    setZoom(z);
  };

  /** The largest zoom, up to 100%, at which the whole diagram fits - so "everything at once" is one click. */
  const fit = () => {
    const box = viewport.current;
    const inner = content.current;
    if (!box || !inner) return;
    // Divided by the current zoom because scroll sizes are already scaled by it.
    const width = inner.scrollWidth / zoom;
    const height = inner.scrollHeight / zoom;
    anchor.current = null;
    setZoom(clamp(Math.min(1, box.clientWidth / width, (box.clientHeight - spacer) / height)));
    box.scrollTo({ left: 0, top: 0 });
  };

  // Pinch on a trackpad arrives as a wheel event with ctrlKey set, in every browser but Safari,
  // which sends its own gesture events. A plain wheel is left alone: it scrolls, which is the pan.
  // Registered by hand because React's wheel listener is passive and can't stop the page zooming.
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  useEffect(() => {
    const box = viewport.current;
    if (!box) return;
    const at = (e: { clientX: number; clientY: number }) => {
      const r = box.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top] as const;
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const [x, y] = at(e);
      // A trackpad pinch sends small steps; one mouse-wheel notch sends ~100, which uncapped
      // went straight from 100% to the minimum.
      const delta = Math.max(-25, Math.min(25, e.deltaY));
      zoomToRef.current(zoomRef.current * Math.exp(-delta * 0.01), x, y);
    };
    let gestureStart = 1;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureStart = zoomRef.current;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      const [x, y] = at(g);
      zoomToRef.current(gestureStart * g.scale, x, y);
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    box.addEventListener("gesturestart", onGestureStart);
    box.addEventListener("gesturechange", onGestureChange);
    return () => {
      box.removeEventListener("wheel", onWheel);
      box.removeEventListener("gesturestart", onGestureStart);
      box.removeEventListener("gesturechange", onGestureChange);
    };
  }, []);
  const zoomToRef = useRef(zoomTo);
  zoomToRef.current = zoomTo;

  // Drag the background to pan. Refused on controls: a drag that started on a
  // button or a link would either swallow the click or move what you were aiming at.
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    if ((e.target as HTMLElement).closest("button, a, input, select, textarea, [role=combobox]")) return;
    const box = viewport.current;
    if (!box) return;
    drag.current = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop };
    box.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const box = viewport.current;
    if (!d || !box) return;
    box.scrollLeft = d.left - (e.clientX - d.x);
    box.scrollTop = d.top - (e.clientY - d.y);
  };
  const endDrag = (e: React.PointerEvent) => {
    if (drag.current) viewport.current?.releasePointerCapture(e.pointerId);
    drag.current = null;
    setDragging(false);
  };

  // Keyboard zoom, stood down while typing - an operator editing a handler URL
  // types "+" and "-" constantly.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = document.activeElement;
      if (el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)))
        return;
      if (e.key === "+" || e.key === "=") zoomTo(zoom * STEP);
      else if (e.key === "-" || e.key === "_") zoomTo(zoom / STEP);
      else if (e.key === "0") fit();
      else if (e.key === "1") zoomTo(1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom]);

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={viewport}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className={`h-full overflow-auto bg-canvas ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
        style={{
          backgroundImage: "radial-gradient(var(--color-ink-200) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      >
        {/*
          `zoom` rather than a transform: it reflows, so the scroll extents stay
          correct on their own and hit testing keeps working. A transform would need
          the wrapper's size compensated by hand and would still leave every node's
          click target in the wrong place.
        */}
        {/* Room for the overlay, outside the zoom: zoomed out, padding inside the content
            shrinks under the overlay and the top of the diagram ends up behind it. */}
        {overlay && <div className="h-16" aria-hidden />}
        <div ref={content} className={contentClassName} style={{ ...contentStyle, zoom }}>
          <CanvasZoom.Provider value={zoom}>{children}</CanvasZoom.Provider>
        </div>
      </div>

      {overlay && <div className="pointer-events-none absolute top-3 left-3 z-10 flex max-w-[calc(100%-1.5rem)]">{overlay}</div>}

      {/* Bottom-right, out of the diagram's way and out of any floating panel's. */}
      <div className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-xl border border-ink-200 bg-white/95 p-1 shadow-sm backdrop-blur">
        <button
          type="button"
          onClick={() => zoomTo(zoom / STEP)}
          disabled={zoom <= MIN_ZOOM}
          title="Zoom out  −  (or pinch, or Ctrl + scroll)"
          aria-label="Zoom out"
          className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-800 disabled:opacity-30"
        >
          <Minus className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => zoomTo(1)}
          title="Back to 100%  1"
          aria-label="Zoom to 100%"
          className="min-w-11 rounded-lg px-1.5 py-1 text-[11px] font-medium text-ink-500 tabular-nums hover:bg-ink-100 hover:text-ink-800"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => zoomTo(zoom * STEP)}
          disabled={zoom >= MAX_ZOOM}
          title="Zoom in  +  (or pinch, or Ctrl + scroll)"
          aria-label="Zoom in"
          className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-800 disabled:opacity-30"
        >
          <Plus className="size-3.5" />
        </button>
        <span className="mx-0.5 h-4 w-px bg-ink-200" aria-hidden />
        <button
          type="button"
          onClick={fit}
          title={`${fitLabel}  0`}
          aria-label={fitLabel}
          className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100 hover:text-ink-800"
        >
          <Maximize2 className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
