// Glyph-outline extraction for "effects that ride the glyph". Given a text element
// that's about to burn/crackle, return points along its character EDGES (document /
// canvas backing px), so fire and electric arcs can be seeded on the real letterforms
// instead of the bounding box. Run ONCE per ignite and cached by the caller — never
// per frame.
//
// Hybrid, because the input quality varies, with a graceful fall-through:
//   (a) Re-render the bare element to a transparent scratch canvas via the experimental
//       drawElementImage, then trace the alpha edge (ink next to transparency) — the
//       cleanest, glyph-true mask. BUT drawElementImage is spec'd for a
//       `<canvas layoutsubtree>` child, so on an arbitrary deep span it may render blank
//       or throw; we guard it and fall through.
//   (b) Contrast edges on the already-composited `source` snapshot within the element's
//       rect — works on any opaque real page (text against its background), a touch
//       looser. This is the workhorse.
//   (c) Nothing usable → return [] and the caller seeds from the bounding box (the
//       original behavior), so the feature degrades but never breaks.

export interface EdgePoint {
  x: number;
  y: number;
}

export interface OutlineOptions {
  dpr: number;
  /** Element client rect → canvas backing coords (document space). */
  rectToCanvas(rect: DOMRect): { x: number; y: number; w: number; h: number };
  /** Viewport-sized snapshot of the composited page (for the contrast fallback). */
  source: HTMLCanvasElement;
  /** Vertical scroll offset (backing px) of the captured band: source y = docY - viewOffset. */
  viewOffset: number;
}

const ALPHA_THRESHOLD = 90; // a pixel counts as "ink" at alpha ≥ this (matches the blog demo)
const CONTRAST_THRESHOLD = 44; // luminance jump (0–255) that reads as a glyph edge
const STRIDE = 2; // sample every other pixel — ample for seeding, ~4× cheaper
const MIN_POINTS = 8; // fewer than this from a strategy ⇒ fall through to the next
const MAX_POINTS = 200; // cap returned points (decimated, kept spatially spread)
const MAX_SCRATCH = 1024; // clamp the re-render so a huge element can't blow up memory

// One reusable scratch canvas for strategy (a), shared across every extraction — never
// one per ignite (per-allocation churn is exactly what OOM-crashed the old laser).
let scratch: HTMLCanvasElement | null = null;
function getScratch(w: number, h: number): HTMLCanvasElement {
  const c = scratch ?? (scratch = document.createElement("canvas"));
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return c;
}

/** Decimate to at most MAX_POINTS, kept evenly spread (not a head slice). */
function decimate(pts: EdgePoint[]): EdgePoint[] {
  if (pts.length <= MAX_POINTS) return pts;
  const out: EdgePoint[] = [];
  const step = pts.length / MAX_POINTS;
  for (let i = 0; i < MAX_POINTS; i++) out.push(pts[Math.floor(i * step)]);
  return out;
}

/** Edge points along the glyphs of `el`, in document/canvas backing px. [] ⇒ caller
 *  should fall back to bounding-box emission. Per-letter bucketing is intentionally
 *  skipped: the only burn/shock targets are single word/letter spans, and the emitters
 *  just pick random points — a flat list is enough and far cheaper. */
export function extractGlyphOutline(
  el: HTMLElement,
  o: OutlineOptions,
): EdgePoint[] {
  const rect = el.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return [];
  const c = o.rectToCanvas(rect); // element box in document/canvas backing px

  const viaAlpha = traceAlphaEdges(el, c);
  if (viaAlpha.length >= MIN_POINTS) return decimate(viaAlpha);

  const viaContrast = traceContrastEdges(c, o);
  if (viaContrast.length >= MIN_POINTS) return decimate(viaContrast);

  return [];
}

// (a) Re-render just this element to a transparent canvas and trace the ink/transparent
// boundary. Returns [] on any failure (blank render, thrown call, no edges) so the caller
// falls through to the contrast pass.
function traceAlphaEdges(
  el: HTMLElement,
  c: { x: number; y: number; w: number; h: number },
): EdgePoint[] {
  const sw = Math.min(MAX_SCRATCH, Math.max(1, Math.round(c.w)));
  const sh = Math.min(MAX_SCRATCH, Math.max(1, Math.round(c.h)));
  let data: Uint8ClampedArray;
  try {
    const canvas = getScratch(sw, sh);
    // willReadFrequently keeps the scratch CPU-backed: it's drawn-into then read
    // back on EVERY ignite (up to ~14/s under the electric tool), and a GPU-backed
    // getImageData is a full pipeline stall each time.
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];
    ctx.clearRect(0, 0, sw, sh);
    // Draw the live element at the origin, scaled to fill the scratch. Experimental: may
    // render blank or throw for a non-canvas-child element — guarded, with (b) as backup.
    ctx.drawElementImage(el, 0, 0, sw, sh);
    data = ctx.getImageData(0, 0, sw, sh).data;
  } catch {
    return [];
  }
  const a = (x: number, y: number) => data[(y * sw + x) * 4 + 3];
  const pts: EdgePoint[] = [];
  for (let y = STRIDE; y < sh - STRIDE; y += STRIDE) {
    for (let x = STRIDE; x < sw - STRIDE; x += STRIDE) {
      if (a(x, y) < ALPHA_THRESHOLD) continue;
      if (
        a(x - STRIDE, y) < ALPHA_THRESHOLD ||
        a(x + STRIDE, y) < ALPHA_THRESHOLD ||
        a(x, y - STRIDE) < ALPHA_THRESHOLD ||
        a(x, y + STRIDE) < ALPHA_THRESHOLD
      ) {
        // local (scratch) → document/canvas backing px via the element-box fraction
        pts.push({ x: c.x + (x / sw) * c.w, y: c.y + (y / sh) * c.h });
      }
    }
  }
  return pts;
}

// (b) Contrast edges on the composited page snapshot. The element sits on an opaque
// background here, so alpha is useless — instead mark pixels whose luminance jumps sharply
// against the neighbour to the right / below (the ink↔background boundary).
function traceContrastEdges(
  c: { x: number; y: number; w: number; h: number },
  o: OutlineOptions,
): EdgePoint[] {
  const ctx = o.source.getContext("2d");
  if (!ctx) return [];
  // Element box in the source's VIEW space (only the visible band is captured): x has no
  // horizontal scroll; y is shifted up by the scroll offset. Clamp to the snapshot so a
  // partly-scrolled element samples just its on-screen part.
  const vx0 = Math.max(0, Math.min(o.source.width, Math.floor(c.x)));
  const vy0 = Math.max(
    0,
    Math.min(o.source.height, Math.floor(c.y - o.viewOffset)),
  );
  const vx1 = Math.max(0, Math.min(o.source.width, Math.ceil(c.x + c.w)));
  const vy1 = Math.max(
    0,
    Math.min(o.source.height, Math.ceil(c.y - o.viewOffset + c.h)),
  );
  const w = vx1 - vx0;
  const h = vy1 - vy0;
  if (w < 2 || h < 2) return [];
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(vx0, vy0, w, h).data;
  } catch {
    return [];
  }
  const lum = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };
  const pts: EdgePoint[] = [];
  for (let y = 0; y < h - STRIDE; y += STRIDE) {
    for (let x = 0; x < w - STRIDE; x += STRIDE) {
      const l = lum(x, y);
      if (
        Math.abs(l - lum(x + STRIDE, y)) > CONTRAST_THRESHOLD ||
        Math.abs(l - lum(x, y + STRIDE)) > CONTRAST_THRESHOLD
      ) {
        // local (view) → document/canvas backing px: docX = vx0 + x, docY = vy0 + y + viewOffset
        pts.push({ x: vx0 + x, y: vy0 + y + o.viewOffset });
      }
    }
  }
  return pts;
}
