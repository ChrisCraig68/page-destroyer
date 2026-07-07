import type { AudioManager } from "../audio";
import type { AntColony } from "../colony";
import type { Effects } from "../effects";
import * as aim from "../kit/aim";

// Weapon/effect constants live in the framework-neutral kit (shared with the
// arsenal sandbox); re-export them so tools keep importing from "./common".
export {
  SPARK_FIRE,
  SAWDUST,
  METAL_MID,
  METAL_DARK,
  METAL_DEEP,
  TAU,
} from "../kit/constants";

/** Everything a tool needs from the engine, in canvas backing-store coords. */
export interface ToolContext {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** Pristine snapshot of the current frame's rendered pixels (for shards). */
  source: HTMLCanvasElement;
  effects: Effects;
  stage: HTMLElement;
  /** Shared termite colony — tools can spawn into it or squash from it. */
  colony: AntColony;
  audio: AudioManager;
  /** Live pointer state, in canvas backing coords. `aimX/aimY` is a unit vector
   * tracking the pointer's recent movement direction (for directional tools). */
  pointer: { x: number; y: number; down: boolean; aimX: number; aimY: number };
  /** All prepared word spans + form fields in the stage (shared with the colony). */
  words: HTMLElement[];
  fields: HTMLElement[];
  /** Destroy (or, for "burn"/"shock", ignite) the topmost real DOM element at a canvas point. */
  destroyAt(
    x: number,
    y: number,
    kind: "cut" | "smash" | "shoot" | "burn" | "shock",
  ): void;
  /** True if there's destroyable content at a canvas point (used for projectile collision). */
  probeAt(x: number, y: number): boolean;
  dpr: number;
  /** Full document height in backing px (the canvas is only viewport-tall, so tools
   *  that bound things to the page — e.g. projectile culling — use this, not canvas.height). */
  worldHeight: number;
  /** Map a pointer event's client coords → canvas backing coords. */
  toCanvas(clientX: number, clientY: number): { x: number; y: number };
  /** Map a client-space DOMRect → canvas backing coords. */
  rectToCanvas(rect: DOMRect): { x: number; y: number; w: number; h: number };
  /** keep-live mode: destruction is visual-only (nodes stay in the DOM). The
   *  colony branches on this; tools just call destroyAt and never care. */
  keepLive: boolean;
  /** Damage-shader effects bus (doc-space backing px). Impact tools publish
   *  shockwave ripples; the flamethrower publishes its stream as a heat-haze
   *  region (haze is rebuilt every frame — re-publish while firing). Renders
   *  only on the WebGL path; harmless no-ops on the 2D fallback. */
  fx: {
    addRipple(x: number, y: number, amp: number): void;
    addHaze(
      x: number,
      y: number,
      w: number,
      h: number,
      intensity: number,
    ): void;
  };
  /** Elements that LOOK destroyed but are still in the DOM (keep-live). Consumers
   *  must skip these when picking chew/strike targets. */
  destroyed: WeakSet<HTMLElement>;
}

export interface Tool {
  id: string;
  label: string;
  onDown?(c: ToolContext, x: number, y: number): void;
  onMove?(c: ToolContext, x: number, y: number, down: boolean): void;
  onUp?(c: ToolContext, x: number, y: number): void;
  /** Per-frame simulation, when this tool is active. */
  update?(c: ToolContext, dt: number): void;
  /** Per-frame draw on the overlay canvas, when this tool is active. */
  render?(c: ToolContext): void;
  /** Draw the tool sprite at the cursor. `swing` is 0 (idle) → 1 (struck). */
  drawTool?(c: ToolContext, x: number, y: number, swing: number): void;
  reset?(): void;
}

// ToolContext-flavoured wrappers over the neutral kit/aim helpers, so tool logic
// keeps calling orientToAim(c, …) / tipPoint(c, …) / aimWithSpread(c, …) unchanged
// while the underlying math lives in one place (shared with the arsenal).

/** Orient the canvas so a sprite drawn from its grip (local origin) points toward
 * the aim direction, then slide forward by `reach` so the grip sits at the cursor
 * and the sprite reaches out ahead of it. The caller owns ctx.save()/restore(). */
export function orientToAim(c: ToolContext, x: number, y: number, reach = 0) {
  aim.orientToAim(c.ctx, c.pointer, x, y, reach, c.dpr);
}

/** The tool's working tip: `reach` CSS px out from the grip (at the cursor) along
 * the aim direction. This is where a held tool actually bites. */
export function tipPoint(
  c: ToolContext,
  reach: number,
): { x: number; y: number } {
  return aim.tipPoint(c.pointer.x, c.pointer.y, c.pointer, reach, c.dpr);
}

/** The aim unit vector rotated by a random ± spread, for projectile tools. */
export function aimWithSpread(
  c: ToolContext,
  spread: number,
): { x: number; y: number } {
  return aim.aimWithSpread(c.pointer, spread, c.effects.rand);
}

// Drag tools (chainsaw, sword) trace a cut from the previous to the current pointer
// position. Scrolling the page while holding one shifts the cursor in document space
// with no actual drag; that jump is far larger than any single-frame hand movement,
// so we treat a step over this distance as a teleport and skip it rather than carve a
// long phantom gash across the skipped content.
const MAX_DRAG_STEP = 260; // CSS px between frames

export interface DragCutterOptions {
  /** Grip→tip length (CSS px): the cut lands this far ahead of the cursor, along the drag. */
  reach: number;
  /** Erased-cut width passed to addCut. */
  cutWidth: number;
  /** Ragged kerf (chainsaw) vs clean slice (sword). */
  ragged: boolean;
  /** Squash radius for ants caught under the cut (CSS px). */
  squashRadius: number;
  /** Runs once per drag segment long enough to cut (after addCut) — e.g. the sword's slash SFX. */
  onCut?(c: ToolContext, x: number, y: number): void;
  /** Runs at each marched destroy step along the segment — e.g. the chainsaw's sawdust sparks. */
  onStep?(c: ToolContext, px: number, py: number, step: number): void;
}

export interface DragCutter {
  /** The live drag direction (radians), for the tool's drawTool to orient its sprite. */
  getAngle(): number;
  reset(): void;
  onDown(c: ToolContext, x: number, y: number): void;
  onUp(): void;
  onMove(c: ToolContext, x: number, y: number, down: boolean): void;
}

/** Shared drag-to-cut scaffold for the chainsaw and sword. Both trace a cut from the
 *  previous pointer position to the current one, offset OUT to the tool's tip (REACH
 *  ahead of the grip along the drag), re-anchor on scroll-teleports instead of carving,
 *  and march destroyAt("cut") + squashAt in even steps along the segment. The per-tool
 *  differences (reach, cut style, squash radius, slash SFX, sparks) are options. */
export function createDragCutter(opts: DragCutterOptions): DragCutter {
  let last: { x: number; y: number } | null = null;
  let angle = 0;
  return {
    getAngle: () => angle,
    reset() {
      last = null;
      angle = 0;
    },
    onDown(_c, x, y) {
      last = { x, y };
    },
    onUp() {
      last = null;
    },
    onMove(c, x, y, down) {
      const prev = last ?? { x, y };
      if (down) {
        const dx = x - prev.x;
        const dy = y - prev.y;
        const dist = Math.hypot(dx, dy);
        if (dist > MAX_DRAG_STEP * c.dpr) {
          last = { x, y }; // teleport (likely a scroll) — re-anchor, don't carve
          return;
        }
        if (dx !== 0 || dy !== 0) angle = Math.atan2(dy, dx);
        // The working edge reaches out ahead of the grip, so the cut lands at the tip.
        const ox = Math.cos(angle) * opts.reach * c.dpr;
        const oy = Math.sin(angle) * opts.reach * c.dpr;
        if (dist > 3 * c.dpr) {
          c.effects.addCut(
            prev.x + ox,
            prev.y + oy,
            x + ox,
            y + oy,
            opts.cutWidth * c.dpr,
            opts.ragged,
          );
          opts.onCut?.(c, x, y);
        }
        const steps = Math.max(1, Math.round(dist / (8 * c.dpr)));
        for (let i = 1; i <= steps; i++) {
          const px = prev.x + (dx * i) / steps + ox;
          const py = prev.y + (dy * i) / steps + oy;
          opts.onStep?.(c, px, py, i);
          c.colony.squashAt(c, px, py, opts.squashRadius * c.dpr);
          c.destroyAt(px, py, "cut");
        }
      }
      last = { x, y };
    },
  };
}
