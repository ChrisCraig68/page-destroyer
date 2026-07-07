// Shared destruction substrate: jagged erased holes, textured shards flung from
// the real pixels, additive sparks, rising fire particles, and persistent
// decals (bullet holes, termite goo, scorch). Pure, dependency-free 2D canvas.

import { distToSegSq } from "./geometry";

export type RGB = [number, number, number];

export interface Hole {
  x: number;
  y: number;
  r: number;
}

export interface Shard {
  /** Pixels captured at birth from the (viewport-sized) source. For a LIVE shard
   *  this is only the fallback: while its origin stays inside the captured band,
   *  drawShards re-samples the pristine source there every frame, so debris is a
   *  moving window onto the still-alive content (type into a smashed field and
   *  the flying pieces update). tex takes over when the origin scrolls out of
   *  the band, the shard settles, or the element was really removed. */
  tex: HTMLCanvasElement;
  /** Doc-space origin of the pixels (backing px, top-left) — where to re-sample. */
  srcX: number;
  srcY: number;
  /** Re-sample the live source while possible (keep-live + element not removed). */
  live: boolean;
  w: number;
  h: number;
  /** Document-space position (backing px) — drawn under the per-frame scroll translate. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  /** Debris-pile mode: a shard that has come to rest in the heap — no gravity, never
   *  culled. In "document" mode it's frozen in place; in "viewport" mode it re-anchors
   *  to the bottom of the screen each frame so the pile rides the scroll (see update). */
  settled?: boolean;
}

export interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  base: RGB;
}

export interface Flame {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
}

export interface Splat {
  x: number;
  y: number;
  r: number;
  color: RGB;
  alpha: number;
  rim: boolean;
  blobs: { dx: number; dy: number; r: number }[];
  /** Aerosol spray paint: render as a soft translucent core + fine speckled overspray
   *  (the `blobs` are the speckle) instead of the hard blob cluster used by goo/bullets. */
  soft?: boolean;
}

/** A slice (sword) or torn kerf (chainsaw) erased along a segment. */
export interface Cut {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  width: number;
  ragged: boolean;
  poly?: { x: number; y: number }[];
}

/** A visually-destroyed element (keep-live mode): the node stays in the DOM —
 *  still laid out, still interactive — and this stamp erases its pixels from the
 *  render instead. `el` anchors the stamp so the engine can re-measure it if the
 *  host page reflows itself, and so the washer can resurrect the element. */
export interface VoidStamp {
  el: HTMLElement | null;
  x: number; // doc-space backing px
  y: number;
  w: number;
  h: number;
  /** Pure invisibility (the morgue strip): erase only — no backdrop fill stamp. */
  bare?: boolean;
  /** The backdrop the element sat on (nearest opaque ancestor background color).
   *  drawVoidFills paints it over the void so destruction reads as "the element
   *  is gone", not as a white card with a border. */
  fill?: string;
}

/** True iff `color` parses as an rgb/rgba() that is fully opaque. */
function isOpaqueColor(color: string): boolean {
  const m = color.match(/^rgba?\(([^)]+)\)$/);
  if (!m) return false; // unparsable (e.g. color(srgb …))
  const parts = m[1].split(",");
  return parts.length < 4 || parseFloat(parts[3]) >= 0.99;
}

/** The backdrop a removed element would reveal: the nearest ancestor with a fully
 *  opaque background color (white when nothing up the chain paints one). */
function backdropColor(el: Element | null): string {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    const bg = getComputedStyle(n).backgroundColor;
    if (isOpaqueColor(bg)) return bg;
  }
  return "#fff";
}

/** Debris colors for an element when no captured page pixels exist (overlay mode):
 *  its own background if it paints an opaque one, else the backdrop it sat on;
 *  flecks use its computed text color. */
export function debrisColors(el: Element | null): { bg: string; fg: string } {
  if (!el) return { bg: "#e8e4dc", fg: "#555" };
  const cs = getComputedStyle(el);
  return {
    bg: isOpaqueColor(cs.backgroundColor)
      ? cs.backgroundColor
      : backdropColor(el),
    fg: cs.color || "#555",
  };
}

function traceVoidPath(ctx: CanvasRenderingContext2D, v: VoidStamp) {
  // a plain rect, exactly the element box: removal leaves no decorative shape
  ctx.beginPath();
  ctx.rect(v.x, v.y, v.w, v.h);
}

function traceHolePath(
  ctx: CanvasRenderingContext2D,
  hole: Hole,
  scale: number,
) {
  const jag = hole.r * 0.22;
  const steps = 22;
  ctx.beginPath();
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const rr =
      hole.r * scale +
      Math.sin(a * 6 + hole.x * 0.003) * jag +
      Math.cos(a * 3.7 + hole.y * 0.004) * jag * 0.6;
    const px = hole.x + Math.cos(a) * rr;
    const py = hole.y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function traceCutPath(ctx: CanvasRenderingContext2D, cut: Cut) {
  const p = cut.poly!;
  ctx.beginPath();
  ctx.moveTo(p[0].x, p[0].y);
  for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y);
  ctx.closePath();
}

/**
 * Paint the erase geometry (jagged holes + slices/kerfs) with the ctx's CURRENT
 * styles and composite op. One geometry source for two renderers: the classic 2D
 * path fills "erase" with destination-out and strokes "rim" in translucent black;
 * the GL erase mask paints the same passes into separate color channels for the
 * damage shader. "erase" = the cut shapes themselves; "rim" = the slightly larger
 * edge outline (lineWidth is owned here so both renderers match exactly).
 */
export function paintEraseShapes(
  ctx: CanvasRenderingContext2D,
  holes: Hole[],
  cuts: Cut[],
  voids: VoidStamp[],
  dpr: number,
  pass: "erase" | "rim",
) {
  ctx.lineCap = "round";
  if (pass === "erase") {
    for (const v of voids) {
      traceVoidPath(ctx, v);
      ctx.fill();
    }
    for (const hole of holes) {
      traceHolePath(ctx, hole, 1);
      ctx.fill();
    }
    for (const cut of cuts) {
      if (cut.ragged && cut.poly) {
        traceCutPath(ctx, cut);
        ctx.fill();
      } else {
        ctx.lineWidth = cut.width;
        ctx.beginPath();
        ctx.moveTo(cut.ax, cut.ay);
        ctx.lineTo(cut.bx, cut.by);
        ctx.stroke();
      }
    }
    return;
  }
  // voids get no ring at all: a destroyed element should read as REMOVED, not as
  // a pale card with a border (its backdrop fill stamp covers it instead)
  ctx.lineWidth = 2 * dpr;
  for (const hole of holes) {
    traceHolePath(ctx, hole, 1.04);
    ctx.stroke();
  }
  for (const cut of cuts) {
    if (cut.ragged && cut.poly) {
      ctx.lineWidth = 2 * dpr;
      traceCutPath(ctx, cut);
      ctx.stroke();
    } else {
      ctx.lineWidth = cut.width + 2 * dpr;
      ctx.beginPath();
      ctx.moveTo(cut.ax, cut.ay);
      ctx.lineTo(cut.bx, cut.by);
      ctx.stroke();
    }
  }
}

/**
 * Paint the soft depth field the GL damage shader shades holes/cuts with: full
 * blue deep inside a shape, ~half at its edge, fading to zero just outside. The
 * shader derives the pit interior, its bevel lighting and a tight contact shadow
 * from this one field. Built from gradients + layered strokes instead of a
 * ctx.filter blur — the mask re-rasterizes on every scrolled frame, and a
 * full-band blur there was a large slice of scroll jank. Caller sets composite
 * to "lighter"; only the blue channel is written. Voids are deliberately absent:
 * a removed element leaves no mark.
 */
export function paintDepthField(
  ctx: CanvasRenderingContext2D,
  holes: Hole[],
  cuts: Cut[],
  dpr: number,
) {
  for (const h of holes) {
    const outer = h.r * 1.6;
    const g = ctx.createRadialGradient(h.x, h.y, 0, h.x, h.y, outer);
    g.addColorStop(0, "rgb(0,0,255)");
    g.addColorStop(Math.min(1, (h.r * 0.5) / outer), "rgb(0,0,255)");
    g.addColorStop(Math.min(1, h.r / outer), "rgb(0,0,128)");
    g.addColorStop(1, "rgb(0,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(h.x, h.y, outer, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // kerf/slice: the cut shape at a bright core plus two wider, fainter layers — a
  // stepped falloff the shader's smoothsteps read as one soft gradient
  const layers: [number, number][] = [
    [10 * dpr, 50],
    [4 * dpr, 75],
    [0, 130],
  ];
  for (const [extra, blue] of layers) {
    ctx.strokeStyle = `rgb(0,0,${blue})`;
    ctx.fillStyle = `rgb(0,0,${blue})`;
    for (const c of cuts) {
      if (c.ragged && c.poly) {
        traceCutPath(ctx, c);
        if (extra > 0) {
          ctx.lineWidth = extra;
          ctx.stroke();
        }
        ctx.fill();
      } else {
        ctx.lineWidth = c.width + extra;
        ctx.beginPath();
        ctx.moveTo(c.ax, c.ay);
        ctx.lineTo(c.bx, c.by);
        ctx.stroke();
      }
    }
  }
}

/** A fracture web (hammer impact), drawn on top of the content. */
export interface Crack {
  x: number;
  y: number;
  /** Jagged radiating polylines (with occasional side branches), built ONCE at
   *  impact — drawCracks only strokes them. Every path starts at its impact end,
   *  so the stroke can run thicker near the center and thinner outward. */
  paths: { x: number; y: number }[][];
}

/** A short-lived electric arc: a pre-jittered jagged polyline between two points, drawn
 *  additively so overlapping bolts glow. The path is built ONCE at birth (never
 *  re-jittered per frame — that would be a per-frame cost trap). */
export interface Arc {
  seg: { x: number; y: number }[];
  life: number;
  maxLife: number;
  width: number;
}

const GRAVITY = 1700;
const MAX_HOLES = 500;
const MAX_SHARDS = 700;
const MAX_FLAMES = 500;
const MAX_SMOKE = 140;
const MAX_SPLATS = 1500; // generous: spray paint + bullet holes/scorch/goo persist (washer-only removal)
const MAX_CUTS = 320;
const MAX_CRACKS = 220;
const MAX_ARCS = 140; // electric arcs are tiny + short-lived; this is a generous ceiling
// shatter(): target piece edge (CSS px) and the max grid dimension, so a destroyed
// element splits into ~(w/cell)×(h/cell) tiles, capped so a big card can't explode
// into hundreds of canvases. A word/letter falls out as just one or two pieces.
const SHATTER_CELL = 30;
const SHATTER_MAX = 5;

export class Effects {
  holes: Hole[] = [];
  shards: Shard[] = [];
  sparks: Spark[] = [];
  flames: Flame[] = [];
  embers: Spark[] = [];
  smoke: Flame[] = [];
  splats: Splat[] = [];
  cuts: Cut[] = [];
  cracks: Crack[] = [];
  arcs: Arc[] = [];
  dpr = 1;
  /** Vertical scroll offset (backing px) of the rendered band within the document,
   *  so addShards samples the viewport-sized source at the right place. */
  viewOffset = 0;
  /** How destroyed shards come to rest. Set once per session by the engine from
   *  DesktopDestroyerOptions.debrisPile:
   *  - "off": culled once they fall below the viewport.
   *  - "document": settle into a heap at the document floor (settleY).
   *  - "viewport": settle along the bottom of the visible screen (cullBelowY) and
   *    re-anchor to it each frame so the pile stays on-screen as the page scrolls. */
  debrisMode: "off" | "document" | "viewport" = "off";
  /** Bumped whenever the erase geometry (holes/cuts/voids) changes, so the GL
   *  erase mask re-rasterizes only on change instead of every frame. */
  damageVersion = 0;
  /** keep-live mode: elements that look destroyed but are still in the DOM.
   *  Deliberately uncapped — FIFO-capping would make old destruction reappear. */
  voids: VoidStamp[] = [];
  /** keep-live: newborn shards re-sample the pristine source each frame (live
   *  debris) instead of staying frozen at their birth pixels. Set by the engine. */
  liveDebris = false;
  /** Whether shard textures can be captured from real page pixels. False in overlay
   *  mode (no html-in-canvas capture) — shards bake a procedural texture instead. */
  pixelShards = true;
  /** Session-default debris colors for procedural shard textures (overlay mode),
   *  used when a call site has no element to derive colors from. */
  fallbackColors: { bg: string; fg: string } = { bg: "#e8e4dc", fg: "#555" };
  /** Overlay mode: el-less voids (e.g. field bites) get an opaque fill derived from
   *  fillFrom, since there is no erase pass to reveal anything underneath. */
  opaqueVoids = false;
  /** The washer wiped these stamps away — the engine un-marks the elements so
   *  they become destroyable (and visible) again. */
  onVoidsCleared?: (els: HTMLElement[]) => void;

  setDpr(dpr: number) {
    this.dpr = dpr;
  }

  rand(min: number, max: number) {
    return min + Math.random() * (max - min);
  }

  /** Keep an array at most `max` long by dropping the oldest entries (FIFO). */
  private cap<T>(arr: T[], max: number) {
    if (arr.length > max) arr.splice(0, arr.length - max);
  }

  addHole(x: number, y: number, r: number) {
    this.holes.push({ x, y, r });
    this.cap(this.holes, MAX_HOLES);
    this.damageVersion++;
  }

  /** Visually erase an element that stays in the DOM (keep-live destruction).
   *  The backdrop it sat on is sampled NOW (while the element is still laid out)
   *  so drawVoidFills can cover the gap with it — destruction reads as "removed". */
  addVoid(
    el: HTMLElement | null,
    rect: { x: number; y: number; w: number; h: number },
    bare = false,
    fillFrom?: HTMLElement,
  ) {
    // Un-anchored stamps keep the plain erase — except in overlay mode, where there
    // is no erase pass, so they take an opaque fill from fillFrom (e.g. the field
    // whose text a bite is hiding) to actually cover anything.
    const fill = bare
      ? undefined
      : el
        ? backdropColor(el)
        : this.opaqueVoids && fillFrom
          ? debrisColors(fillFrom).bg
          : undefined;
    this.voids.push({
      el,
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      bare,
      fill,
    });
    this.damageVersion++;
  }

  /** An element was relocated (parked in the morgue): shift the source rect of
   *  every live shard that was sampling inside its OLD rect so they keep
   *  re-sampling the same content at its new home. All doc-space backing px. */
  remapShardSources(
    old: { x: number; y: number; w: number; h: number },
    dx: number,
    dy: number,
  ) {
    for (const s of this.shards) {
      if (!s.live) continue;
      const cx = s.srcX + s.w * 0.5;
      const cy = s.srcY + s.h * 0.5;
      if (
        cx >= old.x &&
        cx <= old.x + old.w &&
        cy >= old.y &&
        cy <= old.y + old.h
      ) {
        s.srcX += dx;
        s.srcY += dy;
      }
    }
  }

  /** Radial debris scatter around an impact point (hammer/drill/firework, and the
   *  small crumbs ants spit while chewing). Each shard is a random crop near the
   *  point — use shatter() instead when a whole element is destroyed, so its pieces
   *  tile the element rather than looking like duplicated copies of it. */
  addShards(
    source: HTMLCanvasElement,
    x: number,
    y: number,
    radius: number,
    count = 7,
    sizeMin = 26,
    sizeMax = 56,
    liveOk = true,
    colors?: { bg: string; fg: string },
  ) {
    for (let i = 0; i < count; i++) {
      const ang = this.rand(0, Math.PI * 2);
      const dist = Math.sqrt(Math.random()) * radius;
      const cx = x + Math.cos(ang) * dist; // doc space
      const cy = y + Math.sin(ang) * dist;
      const w = this.rand(sizeMin, sizeMax) * this.dpr;
      const h = this.rand(sizeMin, sizeMax) * this.dpr;
      // Sample the source in VIEW space (only the visible band is captured), so
      // subtract the scroll offset on y. x is never offset (no horizontal scroll).
      const vsx = Math.max(0, Math.min(source.width - w, cx - w * 0.5));
      const vsy = Math.max(
        0,
        Math.min(source.height - h, cy - this.viewOffset - h * 0.5),
      );
      const tw = Math.max(1, Math.round(w));
      const th = Math.max(1, Math.round(h));
      const tex = document.createElement("canvas");
      tex.width = tw;
      tex.height = th;
      if (this.pixelShards)
        tex.getContext("2d")?.drawImage(source, vsx, vsy, w, h, 0, 0, tw, th);
      else this.paintShardTex(tex, colors ?? this.fallbackColors);
      const dirX = cx - x;
      const dirY = cy - y;
      const len = Math.hypot(dirX, dirY) || 1;
      this.shards.push({
        tex,
        srcX: vsx,
        srcY: vsy + this.viewOffset, // doc-space origin for live re-sampling
        live: this.liveDebris && liveOk,
        w,
        h,
        x: vsx + w * 0.5, // doc x (x is not scroll-offset)
        y: vsy + this.viewOffset + h * 0.5, // back to doc y
        vx: (dirX / len) * this.rand(220, 720) + this.rand(-60, 60),
        vy: (dirY / len) * this.rand(180, 620) - this.rand(280, 680),
        rot: this.rand(-0.3, 0.3),
        vr: this.rand(-5.5, 5.5),
      });
    }
    this.cap(this.shards, MAX_SHARDS);
  }

  /** Break a destroyed element into shards that TILE its rect: the rect (doc-space
   *  top-left x,y + size w,h, all backing px) is split into a small grid whose piece
   *  count scales with the element's size, and each piece carries its own distinct
   *  sub-region of the content. This avoids the "duplicated chunks" look of overlapping
   *  random crops, and small elements (a word, a letter) produce just one or two pieces. */
  shatter(
    source: HTMLCanvasElement,
    x: number,
    y: number,
    w: number,
    h: number,
    liveOk = true,
    colors?: { bg: string; fg: string },
  ) {
    if (w < 1 || h < 1) return;
    const cell = SHATTER_CELL * this.dpr; // target piece size
    const cols = Math.max(1, Math.min(SHATTER_MAX, Math.round(w / cell)));
    const rows = Math.max(1, Math.min(SHATTER_MAX, Math.round(h / cell)));
    const pw = w / cols;
    const ph = h / rows;
    const ecx = x + w * 0.5; // element center — pieces fly outward from it
    const ecy = y + h * 0.5;
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        const px = x + col * pw; // this piece's doc-space top-left
        const py = y + r * ph;
        // Sample the source in VIEW space (only the visible band is captured), so
        // subtract the scroll offset on y. x is never offset (no horizontal scroll).
        const vsx = Math.max(0, Math.min(source.width - pw, px));
        const vsy = Math.max(
          0,
          Math.min(source.height - ph, py - this.viewOffset),
        );
        const tw = Math.max(1, Math.round(pw));
        const th = Math.max(1, Math.round(ph));
        const tex = document.createElement("canvas");
        tex.width = tw;
        tex.height = th;
        if (this.pixelShards)
          tex
            .getContext("2d")
            ?.drawImage(source, vsx, vsy, pw, ph, 0, 0, tw, th);
        else this.paintShardTex(tex, colors ?? this.fallbackColors);
        const pcx = px + pw * 0.5;
        const pcy = py + ph * 0.5;
        const dirX = pcx - ecx;
        const dirY = pcy - ecy;
        const len = Math.hypot(dirX, dirY) || 1;
        this.shards.push({
          tex,
          srcX: vsx,
          srcY: vsy + this.viewOffset, // doc-space origin for live re-sampling
          live: this.liveDebris && liveOk,
          w: pw,
          h: ph,
          x: pcx,
          y: pcy,
          vx: (dirX / len) * this.rand(150, 440) + this.rand(-60, 60),
          vy: (dirY / len) * this.rand(130, 400) - this.rand(240, 600),
          rot: this.rand(-0.3, 0.3),
          vr: this.rand(-5.5, 5.5),
        });
      }
    }
    this.cap(this.shards, MAX_SHARDS);
  }

  /** Overlay mode has no captured page pixels — bake a plausible debris texture
   *  instead: the element's debris color with a few ink flecks and one torn edge. */
  private paintShardTex(
    tex: HTMLCanvasElement,
    colors: { bg: string; fg: string },
  ) {
    const g = tex.getContext("2d");
    if (!g) return;
    g.fillStyle = colors.bg;
    g.fillRect(0, 0, tex.width, tex.height);
    g.fillStyle = colors.fg;
    const flecks = 3 + Math.floor(Math.random() * 4);
    for (let i = 0; i < flecks; i++) {
      const s = Math.max(1, Math.round(this.rand(1, 2) * this.dpr));
      g.fillRect(
        Math.random() * (tex.width - s),
        Math.random() * (tex.height - s),
        s,
        s,
      );
    }
    // One darkened edge (not a full outline — bordered shards read as boxes).
    g.fillStyle = "rgba(0,0,0,0.16)";
    if (Math.random() < 0.5)
      g.fillRect(0, Math.random() < 0.5 ? 0 : tex.height - 1, tex.width, 1);
    else g.fillRect(Math.random() < 0.5 ? 0 : tex.width - 1, 0, 1, tex.height);
  }

  /** Vacuum: drag shards toward the nozzle at (x,y); any that reach the mouth (within
   *  `eat`) are removed — "hoovered up", so the page is sucked clean with no debris left
   *  behind. Pull is strongest at the nozzle and fades to zero at `radius`, so only what's
   *  close is taken. Settled heap pieces are re-activated so the debris pile can be sucked
   *  up too. All distances in backing px; `strength` is an acceleration (backing px/s²). */
  vacuum(
    x: number,
    y: number,
    radius: number,
    strength: number,
    eat: number,
    dt: number,
  ) {
    if (!this.shards.length) return;
    const r2 = radius * radius;
    const eat2 = eat * eat;
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i];
      const dx = x - s.x;
      const dy = y - s.y;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      if (d2 <= eat2) {
        this.shards.splice(i, 1); // reached the nozzle mouth → hoovered up, gone
        continue;
      }
      const d = Math.sqrt(d2) || 1;
      const pull = strength * (1 - d / radius); // stronger the closer it gets to the mouth
      s.settled = false; // re-activate a settled heap piece so update() integrates it again
      s.vx += (dx / d) * pull * dt;
      s.vy += (dy / d) * pull * dt;
      s.vr += this.rand(-3, 3) * dt; // a little tumble as it's drawn in
    }
  }

  addSparks(x: number, y: number, count = 12, base: RGB = [252, 152, 56]) {
    for (let i = 0; i < count; i++) {
      const ang = this.rand(0, Math.PI * 2);
      const speed = this.rand(220, 740);
      const life = this.rand(0.2, 0.5);
      this.sparks.push({
        x,
        y,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed,
        life,
        maxLife: life,
        base,
      });
    }
  }

  addFire(x: number, y: number, count = 6, dirX = 0, dirY = -1) {
    const baseAng = Math.atan2(dirY, dirX); // default (0,-1) = up
    for (let i = 0; i < count; i++) {
      const ang = baseAng + this.rand(-0.4, 0.4);
      const speed = this.rand(70, 200) * this.dpr;
      const life = this.rand(0.35, 0.8);
      this.flames.push({
        x: x + this.rand(-6, 6) * this.dpr,
        y: y + this.rand(-4, 4) * this.dpr,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - 30 * this.dpr, // slight buoyancy
        life,
        maxLife: life,
        size: this.rand(6, 14) * this.dpr,
      });
    }
    this.cap(this.flames, MAX_FLAMES);
  }

  /** The flamethrower's tongue: particles seeded ALONG the stream — dense at
   *  the nozzle, sparse and fatter toward the tip — drifting forward with a
   *  buoyant curl. Spawning along the path (instead of launching everything
   *  from the nozzle at high speed) is what reads as a continuous flame rather
   *  than a spray of glowing dots. */
  addFlameJet(x: number, y: number, dirX: number, dirY: number, reach: number) {
    for (let i = 0; i < 10; i++) {
      const t = Math.pow(Math.random(), 1.6); // bias spawn toward the nozzle
      const spread = (2 + 11 * t) * this.dpr; // cone widens downstream
      const drift = this.rand(70, 150) * this.dpr * (1 - 0.55 * t);
      const life = this.rand(0.2, 0.45);
      this.flames.push({
        x: x + dirX * reach * t + this.rand(-spread, spread),
        y: y + dirY * reach * t + this.rand(-spread, spread),
        vx: dirX * drift + this.rand(-18, 18) * this.dpr,
        vy: dirY * drift + this.rand(-18, 18) * this.dpr - 55 * t * this.dpr, // hot tip curls up
        life,
        maxLife: life,
        size: (4 + 9 * t) * this.dpr,
      });
    }
    this.cap(this.flames, MAX_FLAMES);
  }

  /** Small, slow, short-lived flames that CLING to a glyph outline point — many of
   *  these per tick is what makes fire visibly hug the letterforms (the blog-post
   *  look). addFire stays the taller rising tongue / flamethrower stream. */
  addClingFire(x: number, y: number) {
    const life = this.rand(0.3, 0.65);
    this.flames.push({
      x: x + this.rand(-2, 2) * this.dpr,
      y: y + this.rand(-2, 2) * this.dpr,
      vx: this.rand(-16, 16) * this.dpr,
      vy: this.rand(-95, -45) * this.dpr,
      life,
      maxLife: life,
      size: this.rand(4.5, 7) * this.dpr,
    });
    this.cap(this.flames, MAX_FLAMES);
  }

  /** A single glowing ember RISING off a burning element (the glyph-fx demo's
   *  look) — unlike addSparks, which bursts radially and reads as impact
   *  debris, not fire. */
  addEmber(x: number, y: number) {
    const life = this.rand(0.5, 0.9);
    this.embers.push({
      x,
      y,
      vx: this.rand(-24, 24) * this.dpr,
      vy: this.rand(-135, -85) * this.dpr,
      life,
      maxLife: life,
      base: [255, 200, 80],
    });
    this.cap(this.embers, MAX_FLAMES);
  }

  addSmoke(x: number, y: number, count = 2) {
    for (let i = 0; i < count; i++) {
      const life = this.rand(0.8, 1.6);
      this.smoke.push({
        x: x + this.rand(-6, 6) * this.dpr,
        y,
        vx: this.rand(-20, 20) * this.dpr,
        vy: -this.rand(30, 70) * this.dpr,
        life,
        maxLife: life,
        size: this.rand(10, 18) * this.dpr,
      });
    }
    this.cap(this.smoke, MAX_SMOKE);
  }

  /** Washer: erase holes and decals within a radius (reveals the content again).
   *  In keep-live mode this also wipes void stamps — and because the elements were
   *  never removed, the real, live content REAPPEARS under the spray. */
  clearAt(x: number, y: number, r: number) {
    const r2 = r * r;
    this.damageVersion++;
    const resurrected: HTMLElement[] = [];
    this.voids = this.voids.filter((v) => {
      const nx = Math.max(v.x, Math.min(x, v.x + v.w));
      const ny = Math.max(v.y, Math.min(y, v.y + v.h));
      if ((nx - x) ** 2 + (ny - y) ** 2 > r2) return true;
      if (v.el) resurrected.push(v.el);
      return false;
    });
    if (resurrected.length) this.onVoidsCleared?.(resurrected);
    this.holes = this.holes.filter((h) => (h.x - x) ** 2 + (h.y - y) ** 2 > r2);
    this.splats = this.splats.filter(
      (s) => (s.x - x) ** 2 + (s.y - y) ** 2 > r2,
    );
    this.cracks = this.cracks.filter(
      (c) => (c.x - x) ** 2 + (c.y - y) ** 2 > r2,
    );
    this.cuts = this.cuts.filter((c) => {
      const thr = r + c.width * 0.5;
      return distToSegSq(x, y, c.ax, c.ay, c.bx, c.by) > thr * thr;
    });
  }

  /** A persistent decal: termite goo, bullet hole, scorch mark. */
  addSplat(
    x: number,
    y: number,
    r: number,
    color: RGB,
    alpha: number,
    blobCount = 5,
    rim = false,
  ) {
    const blobs: { dx: number; dy: number; r: number }[] = [];
    for (let i = 0; i < blobCount; i++) {
      blobs.push({
        dx: this.rand(-r, r) * 0.7,
        dy: this.rand(-r, r) * 0.7,
        r: this.rand(r * 0.35, r),
      });
    }
    this.splats.push({ x, y, r, color, alpha, rim, blobs });
    this.cap(this.splats, MAX_SPLATS);
  }

  /** A single aerosol spray-paint stamp: a soft translucent core ringed by fine
   *  overspray speckle whose density falls off with radius — the look of paint
   *  misting onto a surface, not a hard blob. Overlapping stamps build density, so
   *  holding the nozzle still darkens to near-solid; sweeping lays a feathered band.
   *  Occasionally seeds a gravity drip (a short run of shrinking dots) for realism. */
  addSpray(x: number, y: number, r: number, color: RGB, alpha: number) {
    const blobs: { dx: number; dy: number; r: number }[] = [];
    const reach = r * 1.6;
    for (let i = 0; i < 28; i++) {
      const a = this.rand(0, Math.PI * 2);
      // bias toward the centre (pow > 1) with a sparse tail of stray overspray dots
      const dist = Math.pow(Math.random(), 1.8) * reach;
      const dotR = this.rand(0.4, 1.8) * this.dpr * (1 - 0.5 * (dist / reach));
      blobs.push({
        dx: Math.cos(a) * dist,
        dy: Math.sin(a) * dist,
        r: Math.max(0.4 * this.dpr, dotR),
      });
    }
    // Occasional run: a few shrinking dots streaking down below the core.
    if (Math.random() < 0.07) {
      const len = this.rand(8, 22) * this.dpr;
      const drops = 3 + ((Math.random() * 3) | 0);
      for (let i = 0; i < drops; i++) {
        const t = i / drops;
        blobs.push({
          dx: this.rand(-1.2, 1.2) * this.dpr,
          dy: r * 0.4 + t * len,
          r: (1.6 - t) * this.dpr,
        });
      }
    }
    this.splats.push({ x, y, r, color, alpha, rim: false, blobs, soft: true });
    this.cap(this.splats, MAX_SPLATS);
  }

  /** A slice (ragged=false) or torn kerf (ragged=true) erased along a segment. */
  addCut(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    width: number,
    ragged: boolean,
  ) {
    const poly = ragged
      ? this.buildRaggedStrip(ax, ay, bx, by, width)
      : undefined;
    this.cuts.push({ ax, ay, bx, by, width, ragged, poly });
    this.cap(this.cuts, MAX_CUTS);
    this.damageVersion++;
  }

  private buildRaggedStrip(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    width: number,
  ) {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const segs = Math.max(2, Math.round(len / (7 * this.dpr)));
    const top: { x: number; y: number }[] = [];
    const bot: { x: number; y: number }[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const px = ax + dx * t;
      const py = ay + dy * t;
      const wt = width * 0.5 + this.rand(-width * 0.25, width * 0.45);
      const wb = width * 0.5 + this.rand(-width * 0.25, width * 0.45);
      top.push({ x: px + nx * wt, y: py + ny * wt });
      bot.push({ x: px - nx * wb, y: py - ny * wb });
    }
    bot.reverse();
    return top.concat(bot);
  }

  /** A fracture web for a hammer impact (drawn on top of the content). Rays
   *  radiate roughly evenly (a real shatter web), each one kinking per step, with
   *  occasional short side branches — straight spokes read as a marker-pen
   *  asterisk, kinked branched ones as a cracked surface. Built ONCE here;
   *  drawCracks only strokes the stored paths. */
  addCrack(x: number, y: number, radius: number) {
    const paths: { x: number; y: number }[][] = [];
    const n = 5 + Math.floor(Math.random() * 3);
    const spread = (Math.PI * 2) / n;
    for (let i = 0; i < n; i++) {
      let a = i * spread + this.rand(-spread * 0.4, spread * 0.4);
      const len = radius * this.rand(0.75, 1.9);
      const segs = 3 + Math.floor(Math.random() * 3);
      const pts = [{ x, y }];
      let px = x;
      let py = y;
      for (let s = 1; s <= segs; s++) {
        a += this.rand(-0.35, 0.35);
        const step = (len / segs) * this.rand(0.75, 1.25);
        px += Math.cos(a) * step;
        py += Math.sin(a) * step;
        pts.push({ x: px, y: py });
        if (s === 1 + (segs >> 1) && Math.random() < 0.45) {
          const ba = a + (Math.random() < 0.5 ? -1 : 1) * this.rand(0.5, 1.1);
          const bl = len * this.rand(0.25, 0.45);
          paths.push([
            { x: px, y: py },
            {
              x: px + Math.cos(ba) * bl * 0.55,
              y: py + Math.sin(ba) * bl * 0.55,
            },
            {
              x: px + Math.cos(ba + this.rand(-0.3, 0.3)) * bl,
              y: py + Math.sin(ba + this.rand(-0.3, 0.3)) * bl,
            },
          ]);
        }
      }
      paths.push(pts);
    }
    this.cracks.push({ x, y, paths });
    this.cap(this.cracks, MAX_CRACKS);
  }

  /** A crackling electric arc between two points (doc space, backing px). The jagged path
   *  is built ONCE here; drawArcs just fades and strokes it — no per-frame re-jitter. */
  addArc(ax: number, ay: number, bx: number, by: number) {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len; // unit normal — kinks push sideways off the straight line
    const ny = dx / len;
    const segs = Math.max(2, Math.min(7, Math.round(len / (9 * this.dpr))));
    const seg: { x: number; y: number }[] = [{ x: ax, y: ay }];
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      const off = this.rand(-0.32, 0.32) * len; // sideways kink, scaled to the span
      seg.push({ x: ax + dx * t + nx * off, y: ay + dy * t + ny * off });
    }
    seg.push({ x: bx, y: by });
    const life = this.rand(0.1, 0.2); // a flicker, not a persistent bolt
    this.arcs.push({
      seg,
      life,
      maxLife: life,
      width: this.rand(1.4, 2.8) * this.dpr,
    });
    this.cap(this.arcs, MAX_ARCS);
  }

  update(dt: number, cullBelowY: number, settleY: number) {
    // Where shards come to rest in pile mode: the document floor ("document") or the
    // bottom of the visible viewport ("viewport", which moves as the page scrolls).
    const restLine = this.debrisMode === "viewport" ? cullBelowY : settleY;
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const s = this.shards[i];
      if (s.settled) {
        // A "viewport" heap rides the screen bottom as you scroll; a "document" heap
        // is fixed in the page, so it just stays where it landed.
        if (this.debrisMode === "viewport") s.y = restLine - s.h * 0.5;
        continue; // no gravity, never culled
      }
      s.vy += GRAVITY * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.rot += s.vr * dt;
      if (this.debrisMode !== "off") {
        // Gather into a heap instead of culling. NEVER cull here: in "document" mode the
        // viewport bottom (cullBelowY) sits at or above the floor (settleY), so a shard
        // past the fold is still above the floor and must keep falling. Once its bottom
        // edge reaches restLine, clamp it flush, kill vy, damp the slide/spin, and freeze.
        const restY = restLine - s.h * 0.5;
        if (s.y >= restY) {
          s.y = restY;
          s.vy = 0;
          s.vx *= 0.4;
          s.vr *= 0.4;
          s.settled = true;
        }
      } else if (s.y - s.h * 0.5 > cullBelowY) {
        // No fade: debris just falls under gravity until it drops off the bottom of
        // the visible page, then it's gone.
        this.shards.splice(i, 1);
      }
    }
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.sparks.splice(i, 1);
        continue;
      }
      s.vy += GRAVITY * 0.45 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    for (let i = this.flames.length - 1; i >= 0; i--) {
      const f = this.flames[i];
      f.life -= dt;
      if (f.life <= 0) {
        this.flames.splice(i, 1);
        continue;
      }
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vy *= 0.94;
      f.vx *= 0.96;
      f.size *= 1.012;
    }
    for (let i = this.embers.length - 1; i >= 0; i--) {
      const e = this.embers[i];
      e.life -= dt;
      if (e.life <= 0) {
        this.embers.splice(i, 1);
        continue;
      }
      e.vy -= 30 * this.dpr * dt; // buoyant — embers keep rising as they fade
      e.x += e.vx * dt;
      e.y += e.vy * dt;
    }
    for (let i = this.smoke.length - 1; i >= 0; i--) {
      const s = this.smoke[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.smoke.splice(i, 1);
        continue;
      }
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy *= 0.98;
      s.size *= 1.01;
    }
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      this.arcs[i].life -= dt;
      if (this.arcs[i].life <= 0) this.arcs.splice(i, 1);
    }
  }

  /** The subset of erase geometry that can touch the visible band [top, bottom]
   *  (doc-space backing px), so rasterization cost scales with the damage on
   *  SCREEN, not everything ever destroyed down a long page. Margins cover the
   *  jagged rim and the depth field's outer falloff. */
  visibleDamage(top: number, bottom: number) {
    const holes = this.holes.filter(
      (h) => h.y + h.r * 2 >= top && h.y - h.r * 2 <= bottom,
    );
    const cuts = this.cuts.filter((c) => {
      const pad = c.width + 12 * this.dpr;
      return (
        Math.max(c.ay, c.by) + pad >= top &&
        Math.min(c.ay, c.by) - pad <= bottom
      );
    });
    const voids = this.voids.filter((v) => v.y + v.h >= top && v.y <= bottom);
    return { holes, cuts, voids };
  }

  /** Erase pass (destination-out): round holes + slices/kerfs, then their pit
   *  shading. 2D-render-path only — the GL path cuts the same shapes in the
   *  damage shader via the erase mask (gl/eraseMask.ts), sharing the geometry.
   *  [top, bottom] is the visible band (doc-space backing px) — see visibleDamage. */
  drawErase(ctx: CanvasRenderingContext2D, top: number, bottom: number) {
    const { holes, cuts, voids } = this.visibleDamage(top, bottom);
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "#000";
    ctx.strokeStyle = "#000";
    paintEraseShapes(ctx, holes, cuts, voids, this.dpr, "erase");
    ctx.restore();

    this.paintPits(ctx, holes, cuts);
  }

  /** Overlay mode: there is nothing to erase on a transparent effects canvas —
   *  paint the same shadowed pits opaquely over the live page instead. Voids need
   *  no pit (drawVoidFills covers them with their stored backdrop color). */
  drawPits(ctx: CanvasRenderingContext2D, top: number, bottom: number) {
    const { holes, cuts } = this.visibleDamage(top, bottom);
    this.paintPits(ctx, holes, cuts);
  }

  /** Holes and cuts read as a shadowed pit, not a white gap. Voids get nothing
   *  here — a destroyed element's backdrop fill covers it (see drawVoidFills). */
  private paintPits(ctx: CanvasRenderingContext2D, holes: Hole[], cuts: Cut[]) {
    ctx.save();
    ctx.fillStyle = "rgba(26,22,19,0.88)";
    ctx.strokeStyle = "rgba(26,22,19,0.88)";
    paintEraseShapes(ctx, holes, cuts, [], this.dpr, "erase");
    ctx.strokeStyle = "rgba(0,0,0,0.5)";
    paintEraseShapes(ctx, holes, cuts, [], this.dpr, "rim");
    ctx.restore();
  }

  /** keep-live void stamps: cover each destroyed element with the backdrop color
   *  it sat on, so it reads as removed. Drawn under decals/debris on the effects
   *  canvas (both render paths) — on the GL path the mask also cuts these pixels,
   *  but this fill is what the player actually sees. Voids are uncapped, so cull
   *  to the visible band [top, bottom] instead of filling every stamp ever made. */
  drawVoidFills(ctx: CanvasRenderingContext2D, top: number, bottom: number) {
    for (const v of this.voids) {
      if (!v.fill || v.y + v.h < top || v.y > bottom) continue;
      ctx.fillStyle = v.fill;
      ctx.fillRect(v.x, v.y, v.w, v.h);
    }
  }

  /** Persistent decals on top of the (already eroded) content. */
  drawSplats(ctx: CanvasRenderingContext2D) {
    ctx.save();
    for (const s of this.splats) {
      const [r, g, b] = s.color;
      if (s.soft) {
        // Aerosol: a soft translucent core (two stacked discs approximate a misted
        // gradient cheaply) under the fine overspray speckle (the blobs).
        const col = `${r},${g},${b}`;
        ctx.fillStyle = `rgba(${col},${s.alpha * 0.4})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 0.72, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(${col},${s.alpha * 0.6})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(${col},${Math.min(1, s.alpha * 0.95)})`;
        for (const blob of s.blobs) {
          ctx.beginPath();
          ctx.arc(s.x + blob.dx, s.y + blob.dy, blob.r, 0, Math.PI * 2);
          ctx.fill();
        }
        continue;
      }
      ctx.fillStyle = `rgba(${r},${g},${b},${s.alpha})`;
      for (const blob of s.blobs) {
        ctx.beginPath();
        ctx.arc(s.x + blob.dx, s.y + blob.dy, blob.r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (s.rim) {
        ctx.strokeStyle = "rgba(210,214,224,0.5)";
        ctx.lineWidth = Math.max(1, this.dpr);
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Fracture webs: each ray strokes three times — a displaced light edge under a
   *  dark crack, plus a thicker re-stroke of the inner half so the line tapers
   *  outward. The offset highlight is what makes it read as a cracked surface
   *  catching light instead of pen lines. */
  drawCracks(ctx: CanvasRenderingContext2D) {
    if (!this.cracks.length) return;
    const d = Math.max(1, this.dpr);
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const cr of this.cracks) {
      for (const p of cr.paths) {
        const trace = (ox: number, oy: number, upTo: number) => {
          ctx.beginPath();
          ctx.moveTo(p[0].x + ox, p[0].y + oy);
          for (let i = 1; i < upTo; i++) ctx.lineTo(p[i].x + ox, p[i].y + oy);
          ctx.stroke();
        };
        ctx.strokeStyle = "rgba(255,255,255,0.3)";
        ctx.lineWidth = d;
        trace(0.8 * d, 0.8 * d, p.length);
        ctx.strokeStyle = "rgba(15,12,10,0.6)";
        ctx.lineWidth = d;
        trace(0, 0, p.length);
        ctx.lineWidth = 2 * d;
        trace(0, 0, Math.ceil(p.length / 2));
      }
    }
    ctx.restore();
  }

  /** Draw the debris. With `source` (the pristine per-frame render), LIVE shards
   *  re-sample their origin every frame — the Wes Bos trick: debris is a window
   *  onto the still-alive content, so typing in a smashed field (or a smashed
   *  video still playing) updates the pieces — flying AND settled in the heap:
   *  the pile keeps showing the live page for as long as its origin is on
   *  screen. The baked tex is the fallback whenever the origin leaves the
   *  captured band (only the visible viewport is rendered each frame). */
  drawShards(
    ctx: CanvasRenderingContext2D,
    source?: HTMLCanvasElement,
    // the morgue strip's live render: corpses parked at (x, y) doc-space backing
    // px, captured into `canvas` each frame. Shards remapped there sample it no
    // matter where the page is scrolled — debris of a morgued video never dies.
    morgue?: { canvas: HTMLCanvasElement; x: number; y: number },
  ) {
    for (const s of this.shards) {
      let liveSrc: HTMLCanvasElement | null = null;
      let sx = 0;
      let sy = 0;
      if (s.live && source) {
        const bandY = s.srcY - this.viewOffset;
        if (
          bandY >= 0 &&
          bandY + s.h <= source.height &&
          s.srcX >= 0 &&
          s.srcX + s.w <= source.width
        ) {
          liveSrc = source;
          sx = s.srcX;
          sy = bandY;
        } else if (morgue) {
          const mx = s.srcX - morgue.x;
          const my = s.srcY - morgue.y;
          if (
            mx >= 0 &&
            my >= 0 &&
            mx + s.w <= morgue.canvas.width &&
            my + s.h <= morgue.canvas.height
          ) {
            liveSrc = morgue.canvas;
            sx = mx;
            sy = my;
          }
        }
      }
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);
      if (liveSrc)
        ctx.drawImage(
          liveSrc,
          sx,
          sy,
          s.w,
          s.h,
          -s.w * 0.5,
          -s.h * 0.5,
          s.w,
          s.h,
        );
      else ctx.drawImage(s.tex, -s.w * 0.5, -s.h * 0.5, s.w, s.h);
      ctx.restore();
    }
  }

  drawFlames(ctx: CanvasRenderingContext2D) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    // The glyph-fx demo's ramp: born small, hot and bright (white-yellow),
    // swelling and reddening as it cools, fading to FULLY transparent — the old
    // 0.05 alpha floor left dim yellow ghost dots that read as sparks, not fire.
    for (const f of this.flames) {
      const t = f.life / f.maxLife; // 1 (new) → 0 (old)
      const g = Math.round(120 + t * 135);
      const b = Math.round(40 * t);
      ctx.fillStyle = `rgba(255,${g},${b},${0.5 * t})`;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.size * (1.3 - t * 0.75), 0, Math.PI * 2);
      ctx.fill();
    }
    for (const e of this.embers) {
      const t = e.life / e.maxLife;
      const [r, g, b] = e.base;
      ctx.fillStyle = `rgba(${r},${Math.round(g * t + 40)},${b},${0.9 * t})`;
      ctx.beginPath();
      ctx.arc(e.x, e.y, 1.6 * this.dpr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawSmoke(ctx: CanvasRenderingContext2D) {
    ctx.save();
    for (const s of this.smoke) {
      const t = s.life / s.maxLife;
      ctx.fillStyle = `rgba(90,90,95,${0.18 * t})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size * (1.4 - t * 0.4), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawSparks(ctx: CanvasRenderingContext2D) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const s of this.sparks) {
      const t = s.life / s.maxLife;
      const [r, g, b] = s.base;
      ctx.fillStyle = `rgba(${r},${g},${b},${0.2 + t * 0.8})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, (1.5 + t * 2.5) * this.dpr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Electric arcs: additive cyan bolts — a wide faint halo and mid glow under a bright
   *  core. Layered strokes of ONE path, never ctx.shadowBlur: a shadowed stroke
   *  Gaussian-blurs its whole bounds on every call, and dozens of arcs per frame made
   *  that the dominant render cost while the electric tool was held. */
  drawArcs(ctx: CanvasRenderingContext2D) {
    if (!this.arcs.length) return;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const a of this.arcs) {
      const t = a.life / a.maxLife; // 1 (new) → 0 (gone)
      ctx.beginPath();
      ctx.moveTo(a.seg[0].x, a.seg[0].y);
      for (let i = 1; i < a.seg.length; i++) ctx.lineTo(a.seg[i].x, a.seg[i].y);
      ctx.strokeStyle = `rgba(120,225,255,${0.1 * t})`; // soft outer halo
      ctx.lineWidth = a.width * 5;
      ctx.stroke();
      ctx.strokeStyle = `rgba(120,225,255,${0.28 * t})`;
      ctx.lineWidth = a.width * 2.4;
      ctx.stroke();
      ctx.strokeStyle = `rgba(225,252,255,${0.9 * t})`; // bright white-cyan core
      ctx.lineWidth = a.width;
      ctx.stroke();
    }
    ctx.restore();
  }
}
