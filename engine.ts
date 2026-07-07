// The local Desktop Destroyer engine, ported from the desktop-destroyer game and
// cut down to the blog post's approach: the live page renders INTO a
// <canvas layoutsubtree> via drawElementImage every paint (staying interactive
// through the returned-matrix sync), destruction is keep-live (nodes stay in the
// DOM; void stamps erase their pixels and the washer resurrects them), and the
// only render path is the experimental HTML-in-Canvas one — no overlay fallback,
// no WebGL branch. Without the flag we show a gate instead of playing.

import { AudioManager } from "./audio";
import { AntColony } from "./colony";
import { collectFields, isField, MAX_WORDS, prepareWords } from "./dom";
import { extractGlyphOutline } from "./glyph";
import { Effects, debrisColors } from "./effects";
import { injectOverlayStyles } from "./styles";
import { createTools, type Tool, type ToolContext } from "./tools";
import { buildSwitchMenu, createToolButton, layoutFlyout } from "./ui";

export type DamageKind = "cut" | "smash" | "shoot" | "burn" | "shock";

const BURN_DURATION = 3.5; // seconds an element burns before it crumbles
const MAX_BURNING = 24; // cap concurrent burning/electrified elements
// The taser's crackle window and the fire's creep cadence, matching the
// finale sandbox's weapons: shock is a TEMPORARY effect (never destroys), and
// every so often a burning element ignites its nearest unburnt neighbour.
const SHOCK_DURATION = 0.65; // seconds an element crackles after the last zap
const CREEP_INTERVAL = 0.45; // seconds between fire-spread ticks
const CREEP_RANGE = 48; // CSS px a burning element can jump to a neighbour

/** Per-element state while it burns before crumbling. The glyph outline is
 *  extracted ONCE at ignite and cached here, so effects ride the letterforms
 *  every frame without re-reading pixels. */
interface BurnState {
  remaining: number;
  outline: { x: number; y: number }[];
  filterStep?: number;
}

/** A smashed interactive control flying (then resting) as a REAL element:
 *  shard physics drive its CSS transform. Device-px document space; ox/oy is
 *  its laid-out origin the translate is relative to. */
interface LiveShard {
  el: HTMLElement;
  x: number;
  y: number;
  w: number;
  h: number;
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  rot: number;
  vr: number;
  rest: number;
  settled: boolean;
}

/** A custom button the host can add to the bottom-left fly-out menu (the demo
 *  routes' page switcher), styled exactly like a tool. */
export interface MenuItem {
  icon: string;
  label: string;
  active?: boolean;
  onClick: () => void;
}

export interface PageDestroyerOptions {
  /** The live element to render & destroy. */
  stageEl: HTMLElement;
  /** Buttons for the second (bottom-left) fly-out — the demo page switcher. */
  menuItems?: MenuItem[];
  /** true → debris settles into a heap at the document floor. */
  debrisPile?: boolean;
  /** Called when the user exits the game (Esc), after teardown. */
  onExit?: () => void;
  /** Where the overlay + canvas mount (default document.body). Embeds whose
   *  React root does NOT include <body> (a #root div) must pass that root:
   *  the stage moves into the canvas, and if the canvas sits outside the root
   *  container, React's delegated events (every onClick/onChange in the scene)
   *  stop firing — the "still counts mid-rubble" trick dies silently. */
  host?: HTMLElement;
}

/** Whether this browser exposes the 2D HTML-in-Canvas surface the engine needs
 *  (chrome://flags/#canvas-draw-element). */
export function isHtmlInCanvasSupported(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined")
    return false;
  const ctxProto = window.CanvasRenderingContext2D?.prototype as
    | (CanvasRenderingContext2D & { drawElementImage?: unknown })
    | undefined;
  const canvasProto = window.HTMLCanvasElement?.prototype as
    | (HTMLCanvasElement & { requestPaint?: unknown })
    | undefined;
  return (
    typeof ctxProto?.drawElementImage === "function" &&
    typeof canvasProto?.requestPaint === "function"
  );
}

/** Show the enable-the-flag gate (used by start() when unsupported; the host can
 *  also call it directly). Dismissing leaves the plain page behind. */
export function showUnsupportedGate() {
  injectOverlayStyles();
  if (document.querySelector(".dd-fallback")) return;
  const gate = document.createElement("div");
  gate.className = "dd-fallback";
  gate.innerHTML = `
    <div class="dd-box">
      <h2>🔨 Desktop Destroyer</h2>
      <p>This toy renders the live page into a canvas with the experimental
      <strong>HTML-in-Canvas</strong> API — Chromium-only and behind a flag, which your
      browser doesn't expose yet.</p>
      <p>Open this page in <strong>Chrome, Canary, or Brave</strong>, enable
      <code>chrome://flags/#canvas-draw-element</code> and relaunch the browser.
      <em>chrome://</em> addresses aren't clickable from a page — copy one into a new
      tab.</p>
      <button type="button">Just browse</button>
    </div>`;
  gate.querySelector("button")?.addEventListener("click", () => gate.remove());
  document.body.appendChild(gate);
}

export class PageDestroyer {
  private opts: PageDestroyerOptions;
  private running = false;

  private overlay: HTMLDivElement | null = null;
  private spacer: HTMLDivElement | null = null;
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  /** Pristine snapshot of the current frame's rendered band (for shards). */
  private source!: HTMLCanvasElement;
  private sourceCtx!: CanvasRenderingContext2D;

  private stage!: HTMLElement;
  private stageParent: Node | null = null;
  private stageNextSibling: Node | null = null;
  private stageStyle: string | null = null;
  /** Videos in the stage: their frames freeze inside the paint-contained canvas
   *  (Chromium stops rasterizing "non-visible" videos), so each frame we stamp
   *  their REAL current frame over the page render. Refreshed on rescan. */
  private stageVideos: HTMLVideoElement[] = [];

  private effects!: Effects;
  private colony!: AntColony;
  private audio!: AudioManager;
  private tools: Tool[] = [];
  private active!: Tool;
  private context!: ToolContext;
  private words: HTMLElement[] = [];
  private fields: HTMLElement[] = [];
  private burning = new Map<HTMLElement, BurnState>();
  /** Elements crackling under the taser: cyan tint + outline arcs until the
   *  timestamp, then restored untouched — the finale sandbox's shock, not the
   *  old game's crumble. Refreshed while the bolt keeps landing. */
  private shocked = new Map<
    HTMLElement,
    { until: number; outline: { x: number; y: number }[] }
  >();
  private spreadCd = 0; // fire-creep tick countdown
  /** Elements that LOOK destroyed but are still in the DOM (keep-live).
   *  Targeting skips them; the washer removes entries when it resurrects. */
  private destroyed = new WeakSet<HTMLElement>();
  /** Smashed interactive controls mid-flight / in the rubble — still real,
   *  still typable; their CSS transform is animated by stepLiveShards. */
  private liveShards: LiveShard[] = [];
  private voidSyncTick = 0;
  private lastDocH = 0;

  private raf = 0;
  private lastTime = 0;
  private lastPaintReq = 0;
  private lastWheelT = -Infinity; // scrolling runs the loop at 60fps
  private lastActionT = -Infinity; // keeps `source` fresh while projectiles fly
  private lastSnapOff = -1; // scroll offset of the last `source` snapshot
  private dpr = 1;
  private pointer = { x: 0, y: 0, down: false, has: false, aimX: -1, aimY: 0 };
  // Last cursor position in CLIENT space — pointer.x/y (document space) is
  // re-derived from this every frame so scrolling keeps them aligned.
  private pointerClient = { x: 0, y: 0, has: false };
  private swingT = Infinity;

  private fabIcon: HTMLSpanElement | null = null;
  private toolButtons = new Map<
    string,
    { btn: HTMLButtonElement; icon: string }
  >();

  constructor(opts: PageDestroyerOptions) {
    this.opts = opts;
  }

  start() {
    if (this.running) return;
    if (!isHtmlInCanvasSupported()) {
      showUnsupportedGate();
      return;
    }
    injectOverlayStyles();
    const stage = this.opts.stageEl;
    // Defense-in-depth: never re-grab a stage already living inside a game
    // canvas, and never stack a second full-viewport instance.
    if (stage.parentElement?.classList.contains("dd-canvas")) return;
    if (document.querySelector(".dd-overlay")) return;
    this.stage = stage;
    this.stageStyle = stage.getAttribute("style");

    const host = this.opts.host ?? document.body;
    this.overlay = document.createElement("div");
    this.overlay.className = "dd-overlay";
    host.appendChild(this.overlay);

    // See styles.ts for why the canvas is a direct child of the host, not of
    // the overlay: a layoutsubtree canvas inside the fixed overflow:auto
    // overlay never gets its subtree painted.
    this.canvas = document.createElement("canvas");
    this.canvas.className = "dd-canvas";
    this.canvas.setAttribute("layoutsubtree", "");
    host.appendChild(this.canvas);
    // In-flow spacer inside the overlay: its height carries the document-height
    // scroll range the wheel handler turns into overlay.scrollTop.
    this.spacer = document.createElement("div");
    this.spacer.className = "dd-spacer";
    this.overlay.appendChild(this.spacer);

    const ctx = this.canvas.getContext("2d", { desynchronized: true });
    if (!ctx) {
      this.canvas.remove();
      this.overlay.remove();
      this.overlay = null;
      this.spacer = null;
      return;
    }
    this.running = true;
    this.ctx = ctx;
    this.source = document.createElement("canvas");
    this.sourceCtx = this.source.getContext("2d")!;

    // Move the live stage into the canvas (drawElementImage needs a direct child).
    this.stageParent = stage.parentNode;
    this.stageNextSibling = stage.nextSibling;
    this.canvas.appendChild(stage);
    // Wrap every word so any tool can chop text at word granularity.
    prepareWords(stage);
    this.words = Array.from(stage.querySelectorAll<HTMLElement>(".dd-word"));
    this.fields = collectFields(stage);
    this.stageVideos = Array.from(stage.querySelectorAll("video"));
    // Re-parenting into the canvas can pause media (the spec's removed-from-
    // document steps); muted play() needs no gesture — resume them.
    for (const vid of this.stageVideos) {
      if (vid.autoplay || !vid.paused) vid.play()?.catch(() => {});
    }

    this.audio = new AudioManager();
    this.tools = createTools();
    this.active = this.tools[0];
    this.dpr = window.devicePixelRatio || 1;
    this.effects = new Effects();
    this.effects.setDpr(this.dpr);
    this.effects.debrisMode = this.opts.debrisPile ? "document" : "off";
    this.effects.liveDebris = true; // keep-live: debris re-samples the live page
    this.destroyed = new WeakSet();
    this.liveShards = [];
    this.colony = new AntColony();
    // The washer wiped a void away — the element becomes destroyable (and
    // chewable) again.
    this.effects.onVoidsCleared = (els) => {
      for (const el of els) this.destroyed.delete(el);
      this.colony.markDirty();
    };
    this.context = {
      canvas: this.canvas,
      ctx: this.ctx,
      source: this.source,
      effects: this.effects,
      stage,
      colony: this.colony,
      audio: this.audio,
      pointer: this.pointer,
      words: this.words,
      fields: this.fields,
      destroyAt: this.destroyAt,
      probeAt: this.probeAt,
      dpr: this.dpr,
      worldHeight: 0, // updated each frame in paint()
      toCanvas: (cx, cy) => this.toCanvas(cx, cy),
      rectToCanvas: (r) => this.rectToCanvas(r),
      keepLive: true,
      destroyed: this.destroyed,
      // The damage-shader effects bus only renders on the game's WebGL path,
      // which this port drops — tools publish into a no-op.
      fx: { addRipple: () => {}, addHaze: () => {} },
    };

    this.buildToolbar();
    buildSwitchMenu(this.overlay, this.opts.menuItems ?? []);
    document.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("resize", this.onWindowResize);

    this.pointer.has = false;
    this.pointer.down = false;
    this.swingT = Infinity;
    this.relayout();
    this.attachCanvasInput();
    this.applyBrowseMode();

    // The paint event drives the whole frame (sims + render); the rAF loop just
    // requests paints, at 60fps — the same cadence as the finale sandbox's
    // rAF loop, so tracers, jets and arcs read identically.
    this.canvas.onpaint = this.paint;
    this.lastTime = performance.now();
    this.lastPaintReq = 0;
    const FRAME_MS = 1000 / 60;
    const loop = (t: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      if (t - this.lastPaintReq < FRAME_MS) return;
      this.lastPaintReq = t;
      this.canvas.requestPaint();
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    document.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("resize", this.onWindowResize);
    // Clear per-tool transient state (e.g. in-flight gun bullets).
    this.tools.forEach((t) => t.reset?.());
    this.audio?.stopAll();
    this.audio?.dispose();
    this.colony?.clear();
    this.burning.forEach((_, el) => {
      el.style.filter = "";
    });
    this.burning.clear();
    this.shocked.forEach((_, el) => {
      el.style.filter = "";
    });
    this.shocked.clear();
    // Put smashed-but-live controls back where they were laid out.
    for (const s of this.liveShards) {
      s.el.style.transform = "";
      s.el.style.transformOrigin = "";
    }
    this.liveShards = [];

    // Restore the stage to its original spot in the live page.
    this.stage.style.transform = "";
    if (this.stageStyle === null) this.stage.removeAttribute("style");
    else this.stage.setAttribute("style", this.stageStyle);
    const parent = this.stageParent;
    if (parent && parent.isConnected) {
      if (
        this.stageNextSibling &&
        this.stageNextSibling.parentNode === parent
      ) {
        parent.insertBefore(this.stage, this.stageNextSibling);
      } else {
        parent.appendChild(this.stage);
      }
    }
    this.stageParent = null;
    this.stageNextSibling = null;
    this.canvas?.remove();
    this.overlay?.remove();
    this.overlay = null;
    this.spacer = null;
    this.fabIcon = null;
    this.toolButtons.clear();
    this.opts.onExit?.();
  }

  isRunning(): boolean {
    return this.running;
  }

  /**
   * Pick up content the host added after start (live comments, lazy feeds):
   * wraps the new text into destroyable word spans, refreshes the field list,
   * and re-points the termites. Cheap when nothing actually changed.
   */
  rescan() {
    if (!this.running) return;
    const fresh = prepareWords(
      this.stage,
      Math.max(0, MAX_WORDS - this.words.length),
    );
    const fields = collectFields(this.stage);
    const fieldsChanged = fields.length !== this.fields.length;
    if (!fresh.length && !fieldsChanged) return;
    // in place: this.context.words/fields alias these arrays
    this.words.push(...fresh);
    this.fields.length = 0;
    this.fields.push(...fields);
    this.stageVideos = Array.from(this.stage.querySelectorAll("video"));
    this.colony.refreshTargets(this.context);
  }

  private selectTool(id: string) {
    const tool = this.tools.find((t) => t.id === id);
    if (!tool) return;
    this.audio?.stopAll();
    if (this.active && this.active !== tool) this.active.reset?.();
    this.active = tool;
    this.pointer.down = false;
    this.swingT = Infinity;
    this.applyBrowseMode();
    this.toolButtons.forEach(({ btn }) => btn.classList.remove("dd-active"));
    const entry = this.toolButtons.get(id);
    if (entry) {
      entry.btn.classList.add("dd-active");
      if (this.fabIcon) this.fabIcon.textContent = entry.icon;
    }
  }

  // ── input / coordinate mapping ─────────────────────────────────────────────
  private scale() {
    const rect = this.canvas.getBoundingClientRect();
    return {
      rect,
      sx: rect.width ? this.canvas.width / rect.width : 1,
      sy: rect.height ? this.canvas.height / rect.height : 1,
    };
  }

  // The canvas is only viewport-tall; all engine/tool coords are DOCUMENT space:
  // client→canvas adds the scroll offset, canvas→client subtracts it.
  private viewOff(sy: number) {
    return (this.overlay?.scrollTop ?? 0) * sy;
  }

  private toCanvas(clientX: number, clientY: number) {
    const { rect, sx, sy } = this.scale();
    return {
      x: (clientX - rect.left) * sx,
      y: (clientY - rect.top) * sy + this.viewOff(sy),
    };
  }

  private rectToCanvas(r: DOMRect) {
    const { rect, sx, sy } = this.scale();
    return {
      x: (r.left - rect.left) * sx,
      y: (r.top - rect.top) * sy + this.viewOff(sy),
      w: r.width * sx,
      h: r.height * sy,
    };
  }

  private clientFromCanvas(cx: number, cy: number) {
    const { rect, sx, sy } = this.scale();
    return {
      x: rect.left + cx / sx,
      y: rect.top + (cy - this.viewOff(sy)) / sy,
    };
  }

  // ── real-DOM destruction (shared by every tool) ─────────────────────────────
  private isDestroyed(el: HTMLElement): boolean {
    for (
      let n: HTMLElement | null = el;
      n && n !== this.stage;
      n = n.parentElement
    ) {
      if (this.destroyed.has(n)) return true;
    }
    return false;
  }

  private destroyAt = (cx: number, cy: number, kind: DamageKind) => {
    const target = this.targetAt(cx, cy);
    if (!target) return;
    if (kind === "burn" || kind === "shock") this.ignite(target, kind);
    else this.removeTarget(target, cx, cy);
  };

  // probeAt shares targetAt so projectiles only stop where a strike would
  // actually land: a full-bleed wrapper or a protected container no longer
  // soaks up bullets at the muzzle or stops the taser bolt point-blank — the
  // finale sandbox's letterAt semantics (fly until you meet a letter/control).
  private probeAt = (cx: number, cy: number): boolean =>
    this.targetAt(cx, cy) !== null;

  /** The destroyable target at a canvas point, or null. */
  private targetAt(cx: number, cy: number): HTMLElement | null {
    const cl = this.clientFromCanvas(cx, cy);
    // Walk the full hit-test stack so visually-destroyed elements don't soak up
    // hits forever: repeat strikes drill through to whatever is beneath.
    const hit =
      (document.elementsFromPoint(cl.x, cl.y) as HTMLElement[]).find(
        (e) =>
          e !== this.canvas &&
          e !== this.stage &&
          this.stage.contains(e) &&
          !this.isDestroyed(e),
      ) ?? null;
    if (!hit) {
      return this.wordAtClient(cl.x, cl.y); // fallback if hit-testing didn't reach inside the canvas
    }
    const target = this.pickTarget(hit);
    if (target && target !== this.stage) return target;
    // A protected container (still holds live words / too big to fell): seek a
    // word under the point inside it instead of swallowing the hit, so flames,
    // beams and rounds reach the text behind window chrome and wrappers.
    return this.wordWithin(hit, cl.x, cl.y);
  }

  private wordWithin(el: HTMLElement, x: number, y: number): HTMLElement | null {
    for (const w of Array.from(
      el.querySelectorAll<HTMLElement>(".dd-word"),
    )) {
      if (this.isDestroyed(w)) continue;
      const r = w.getBoundingClientRect();
      if (
        x >= r.left - 4 &&
        x <= r.right + 4 &&
        y >= r.top - 4 &&
        y <= r.bottom + 4
      )
        return w;
    }
    return null;
  }

  private wordAtClient(x: number, y: number): HTMLElement | null {
    for (const w of this.words) {
      if (!w.isConnected || this.isDestroyed(w)) continue;
      const r = w.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return w;
    }
    return null;
  }

  private pickTarget(el: HTMLElement): HTMLElement | null {
    // An interactive control flies WHOLE — hit an input, the CTA or the
    // editable name (even through a word inside it) and the entire control is
    // the target, never a chipped word (finale parity).
    const control = this.controlOf(el);
    if (control) return control;
    // Text chips one word/letter at a time.
    if (el.classList.contains("dd-letter") || el.classList.contains("dd-word"))
      return el;
    // Protect any block that still holds text — you must chip its words first,
    // so a single hit can't wipe a whole paragraph/card. "Still holds text"
    // means "holds a word that hasn't been destroyed yet" (keep-live).
    for (const w of Array.from(
      el.querySelectorAll<HTMLElement>(".dd-word, .dd-letter"),
    )) {
      if (!this.isDestroyed(w)) return null;
    }
    // Otherwise it's a text-free leaf or an emptied wrapper: remove it unless big.
    const r = el.getBoundingClientRect();
    const stageRect = this.stage.getBoundingClientRect();
    if (r.width * r.height > stageRect.width * stageRect.height * 0.33)
      return null;
    return el;
  }

  /** The interactive control that owns `el` (itself or an ancestor), if any.
   *  For contenteditable, the editing HOST — not every editable descendant. */
  private controlOf(el: HTMLElement): HTMLElement | null {
    for (
      let n: HTMLElement | null = el;
      n && n !== this.stage;
      n = n.parentElement
    ) {
      if (
        isField(n) ||
        n.tagName === "BUTTON" ||
        (n.isContentEditable && !n.parentElement?.isContentEditable)
      )
        return n;
    }
    return null;
  }

  private removeTarget(el: HTMLElement, fromX?: number, fromY?: number) {
    const r = this.rectToCanvas(el.getBoundingClientRect());
    this.burning.delete(el);
    this.shocked.delete(el);
    el.style.filter = "";
    if (isField(el) || el.tagName === "BUTTON" || el.isContentEditable) {
      // The party trick: a smashed control flies WHOLE as a LIVE shard. Its
      // pixels travel with it inside the stage capture (a CSS transform the
      // physics animates each paint), so it lands in the rubble still real —
      // typable, clickable, counting. No void: nothing is erased.
      this.destroyed.add(el); // targeting skips it mid-flight and in the rubble
      this.launchLiveShard(el, r, fromX ?? r.x + r.w / 2, fromY ?? r.y - 1);
      return;
    }
    // Keep-live keeps the element alive in the pristine source, so its shards
    // can re-sample live.
    this.effects.shatter(
      this.source,
      r.x,
      r.y,
      r.w,
      r.h,
      true,
      debrisColors(el),
    );
    // The node stays (laid out, clickable in browse mode); a void stamp erases
    // its pixels. No reflow, no empty-ancestor crumble.
    this.destroyed.add(el);
    this.effects.addVoid(el, r);
  }

  // ── live shards: smashed controls that stay real ────────────────────────────
  // The finale sandbox's liveShards, ported onto the single-stage capture: the
  // element is never detached or voided — a CSS transform (translate + rotate,
  // origin at its centre) carries it through shard physics, the stage
  // drawElementImage paints it at the transformed spot every frame, and DOM
  // hit-testing follows the transform natively, so it stays interactive
  // wherever it tumbles. All positions are device-px document space.
  private launchLiveShard(
    el: HTMLElement,
    r: { x: number; y: number; w: number; h: number },
    fromX: number,
    fromY: number,
  ) {
    const d = this.dpr;
    const rand = (a: number, b: number) => this.effects.rand(a, b);
    const dx = r.x + r.w / 2 - fromX;
    const dy = r.y + r.h / 2 - fromY;
    const dist = Math.hypot(dx, dy) || 1;
    const floor = Math.max(this.context.worldHeight, this.canvas.height);
    el.style.transformOrigin = "50% 50%";
    this.liveShards.push({
      el,
      x: r.x,
      y: r.y,
      w: r.w,
      h: r.h,
      ox: r.x,
      oy: r.y,
      vx: (dx / dist) * rand(60, 220) * d,
      vy: (dy / dist) * rand(40, 180) * d - rand(140, 300) * d,
      rot: 0,
      vr: rand(-5, 5),
      rest: floor - r.h - rand(0, 0.1 * this.canvas.height),
      settled: false,
    });
  }

  private stepLiveShards(dt: number) {
    if (!this.liveShards.length) return;
    const d = this.dpr;
    const sucking = this.active.id === "vacuum" && this.pointer.down;
    for (const s of this.liveShards) {
      if (!s.el.isConnected) continue;
      if (sucking) {
        // The vacuum drags a live control about too — but can't eat a real element.
        const dx = this.pointer.x - (s.x + s.w / 2);
        const dy = this.pointer.y - (s.y + s.h / 2);
        const R = 200 * d;
        const d2 = dx * dx + dy * dy;
        if (d2 < R * R) {
          const dist = Math.sqrt(d2) || 1;
          const pull = 2600 * d * (1 - dist / R);
          s.settled = false;
          s.vx += (dx / dist) * pull * dt;
          s.vy += (dy / dist) * pull * dt;
          s.vr += this.effects.rand(-3, 3) * dt;
        }
      }
      if (s.settled) continue;
      s.vy += 900 * d * dt; // gravity
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.rot += s.vr * dt;
      // Bounce off the side walls — the control must stay reachable to keep
      // the trick honest (you type into it where it lands).
      if (s.x < 0) {
        s.x = 0;
        s.vx = Math.abs(s.vx) * 0.6;
      } else if (s.x > this.canvas.width - s.w) {
        s.x = this.canvas.width - s.w;
        s.vx = -Math.abs(s.vx) * 0.6;
      }
      if (s.vy > 0 && s.y >= s.rest) {
        s.y = s.rest;
        s.vy *= -0.28;
        s.vx *= 0.8;
        s.vr *= 0.7;
        if (Math.abs(s.vy) < 24 * d && Math.abs(s.vx) < 24 * d) {
          s.vx = 0;
          s.vy = 0;
          s.vr = 0;
          s.settled = true;
        }
      }
      s.el.style.transform = `translate(${(s.x - s.ox) / d}px, ${
        (s.y - s.oy) / d
      }px) rotate(${s.rot}rad)`;
    }
  }

  private extractOutline(el: HTMLElement) {
    // Trace the glyph outline ONCE, at ignite — never per frame.
    return extractGlyphOutline(el, {
      dpr: this.dpr,
      rectToCanvas: (r) => this.rectToCanvas(r),
      source: this.source,
      viewOffset: this.effects.viewOffset,
    });
  }

  private ignite(el: HTMLElement, kind: "burn" | "shock" = "burn") {
    if (this.isDestroyed(el)) return; // don't char an invisible void
    if (kind === "shock") {
      // The finale sandbox's electric: a temporary crackle riding the glyph
      // outline. The element is never destroyed — the tint just fades once the
      // bolt moves on.
      const cur = this.shocked.get(el);
      const until = performance.now() / 1000 + SHOCK_DURATION;
      if (cur) {
        cur.until = until; // keep crackling while the bolt lands
        return;
      }
      if (this.shocked.size >= MAX_BURNING) return;
      const outline = this.extractOutline(el);
      el.style.filter = "saturate(1.5) brightness(1.15) hue-rotate(160deg)";
      this.shocked.set(el, { until, outline });
      return;
    }
    if (this.burning.has(el)) return;
    if (this.burning.size >= MAX_BURNING) return;
    this.shocked.delete(el); // fire wins — the char filter owns the element now
    this.burning.set(el, {
      remaining: BURN_DURATION,
      outline: this.extractOutline(el),
    });
  }

  private processBurning(dt: number) {
    if (!this.burning.size) return;
    for (const [el, st] of Array.from(this.burning)) {
      if (!el.isConnected) {
        this.burning.delete(el);
        continue;
      }
      const left = st.remaining - dt;
      if (left <= 0) {
        el.style.filter = "";
        // Ref parity: fire is cosmetic on form controls — an input/button/editable
        // keeps its pixels and stays typable; only text crumbles when its burn ends.
        if (isField(el) || el.tagName === "BUTTON" || el.isContentEditable) {
          this.burning.delete(el);
          continue;
        }
        this.removeTarget(el); // crumbles into shards + a void stamp
        continue;
      }
      st.remaining = left;
      this.tickBurn(el, st, 1 - left / BURN_DURATION);
    }
  }

  /** The taser's crackle: arcs along the outline while it lasts; expiry
   *  restores the element exactly as it was. */
  private processShocked() {
    if (!this.shocked.size) return;
    const now = performance.now() / 1000;
    for (const [el, st] of Array.from(this.shocked)) {
      if (!el.isConnected || st.until <= now) {
        if (el.isConnected) el.style.filter = "";
        this.shocked.delete(el);
        continue;
      }
      this.tickShock(el, st.outline);
    }
  }

  /** The finale sandbox's creeping fire: every so often a burning element
   *  ignites its nearest unburnt word, so fire eats across the page on its own
   *  instead of only where the tool touches. Bounded by MAX_BURNING and the
   *  burn's own crumble, so a spreading fire consumes rather than accumulates. */
  private processCreep(dt: number) {
    if (!this.burning.size) return;
    this.spreadCd -= dt;
    if (this.spreadCd > 0) return;
    this.spreadCd = CREEP_INTERVAL;
    if (this.burning.size >= MAX_BURNING) return;
    // Candidate centers, measured once per creep tick — one layout pass, then
    // cheap float math for every burning element.
    const cands: { el: HTMLElement; cx: number; cy: number }[] = [];
    for (const w of [...this.words, ...this.fields]) {
      if (!w.isConnected || this.burning.has(w) || this.isDestroyed(w))
        continue;
      const r = w.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const c = this.rectToCanvas(r);
      cands.push({ el: w, cx: c.x + c.w / 2, cy: c.y + c.h / 2 });
    }
    if (!cands.length) return;
    const range = CREEP_RANGE * this.dpr;
    for (const el of Array.from(this.burning.keys())) {
      if (this.burning.size >= MAX_BURNING) break;
      if (Math.random() > 0.3 || !el.isConnected) continue;
      const r = this.rectToCanvas(el.getBoundingClientRect());
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      let best: HTMLElement | null = null;
      let bd = range;
      for (const c of cands) {
        if (this.burning.has(c.el)) continue;
        const d = Math.hypot(c.cx - cx, c.cy - cy);
        if (d < bd) {
          bd = d;
          best = c.el;
        }
      }
      if (best) this.ignite(best, "burn");
    }
  }

  /** The washer puts fires (and crackles) out — finale parity: anything alight
   *  near the nozzle is restored, not just the decals effects.clearAt wipes. */
  private douseAt(x: number, y: number, r: number) {
    const hit = (el: HTMLElement) => {
      if (!el.isConnected) return true;
      const c = this.rectToCanvas(el.getBoundingClientRect());
      const nx = Math.max(c.x, Math.min(x, c.x + c.w));
      const ny = Math.max(c.y, Math.min(y, c.y + c.h));
      return (nx - x) ** 2 + (ny - y) ** 2 <= r * r;
    };
    for (const el of Array.from(this.burning.keys())) {
      if (!hit(el)) continue;
      this.burning.delete(el);
      if (el.isConnected) el.style.filter = "";
    }
    for (const el of Array.from(this.shocked.keys())) {
      if (!hit(el)) continue;
      this.shocked.delete(el);
      if (el.isConnected) el.style.filter = "";
    }
  }

  /** Char the element and shed fire from its glyph EDGES (or its bbox mid-line
   *  when no outline was found). */
  private tickBurn(el: HTMLElement, st: BurnState, k: number) {
    // Quantize the char progression to 14 steps: visually identical, but the
    // filter string (→ style invalidation → re-raster) changes ~4×/sec instead
    // of every frame.
    const step = Math.round(k * 14);
    if (step !== st.filterStep) {
      st.filterStep = step;
      const q = step / 14;
      el.style.filter = `sepia(1) saturate(${1 + q}) brightness(${1 - 0.55 * q}) contrast(${1 + 0.6 * q})`;
    }
    for (const p of this.seedFrom(el, st.outline, 10))
      this.effects.addClingFire(p.x, p.y);
    if (Math.random() < 0.18) {
      const p = this.seedFrom(el, st.outline, 1)[0];
      this.effects.addFire(p.x, p.y, 1);
    }
    // Rising embers, NOT addSparks: a radial spark burst reads as firecrackers,
    // which is exactly what the blog-post fire look isn't.
    if (Math.random() < 0.4) {
      const e = this.seedFrom(el, st.outline, 1)[0];
      this.effects.addEmber(e.x, e.y);
    }
    if (Math.random() < 0.1) {
      const s = this.seedFrom(el, st.outline, 1)[0];
      this.effects.addSmoke(s.x, s.y - 6 * this.dpr, 1);
    }
  }

  /** Crackle cyan arcs ALONG the glyph outline while the shock lasts. */
  private tickShock(el: HTMLElement, outline: { x: number; y: number }[]) {
    if (Math.random() >= 0.5) return;
    const pts = this.seedFrom(el, outline, 4);
    for (let i = 0; i + 1 < pts.length; i++)
      this.effects.addArc(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y);
    if (Math.random() < 0.4)
      this.effects.addSparks(pts[0].x, pts[0].y, 2, [125, 249, 255]);
  }

  private seedFrom(
    el: HTMLElement,
    outline: { x: number; y: number }[],
    n: number,
  ): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    if (outline.length) {
      for (let i = 0; i < n; i++)
        out.push(outline[(Math.random() * outline.length) | 0]);
      return out;
    }
    const r = this.rectToCanvas(el.getBoundingClientRect());
    for (let i = 0; i < n; i++)
      out.push({ x: r.x + this.effects.rand(0, r.w), y: r.y + r.h * 0.5 });
    return out;
  }

  private attachCanvasInput() {
    const c = this.canvas;
    // The canvas captures pointer events, so drive the overlay scroll ourselves —
    // this is what lets you scroll the page over the interactive canvas.
    c.addEventListener(
      "wheel",
      (e) => {
        if (!this.overlay) return;
        this.overlay.scrollTop += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
        e.preventDefault();
        this.lastWheelT = performance.now();
        // Keep document-space state in sync with the new scroll position right
        // away, so a tool firing before the next frame maps correctly.
        this.effects.viewOffset = this.overlay.scrollTop * this.dpr;
        if (this.pointerClient.has) {
          const p = this.toCanvas(this.pointerClient.x, this.pointerClient.y);
          this.pointer.x = p.x;
          this.pointer.y = p.y;
        }
      },
      { passive: false },
    );
    c.addEventListener("pointermove", (e) => {
      if (this.active.id === "cursor") return; // browse mode: the live page handles it
      const p = this.toCanvas(e.clientX, e.clientY);
      const ddx = p.x - this.pointer.x;
      const ddy = p.y - this.pointer.y;
      const moved = Math.hypot(ddx, ddy);
      if (moved > 1.5 * this.dpr) {
        this.pointer.aimX = ddx / moved;
        this.pointer.aimY = ddy / moved;
      }
      this.pointer.x = p.x;
      this.pointer.y = p.y;
      this.pointer.has = true;
      this.pointerClient.x = e.clientX;
      this.pointerClient.y = e.clientY;
      this.pointerClient.has = true;
      this.active.onMove?.(this.context, p.x, p.y, this.pointer.down);
    });
    c.addEventListener("pointerdown", (e) => {
      if (this.active.id === "cursor") return; // browse mode: click falls through
      e.preventDefault();
      c.setPointerCapture?.(e.pointerId);
      this.audio.resume(); // AudioContext starts on this user gesture
      const p = this.toCanvas(e.clientX, e.clientY);
      this.pointer.down = true;
      this.lastActionT = performance.now();
      this.swingT = 0;
      this.active.onDown?.(this.context, p.x, p.y);
    });
    c.addEventListener("pointerup", (e) => {
      if (this.active.id === "cursor") return;
      const p = this.toCanvas(e.clientX, e.clientY);
      this.pointer.down = false;
      this.active.onUp?.(this.context, p.x, p.y);
    });
    c.addEventListener("pointerleave", () => {
      this.pointer.has = false;
      this.pointer.down = false;
      this.pointerClient.has = false;
    });
  }

  /** Browse mode: when the 🖱️ Cursor tool is active, show the real OS cursor and
   *  re-enable text selection; any other tool hides the cursor for its sprite. */
  private applyBrowseMode() {
    this.canvas?.classList.toggle("dd-browse", this.active.id === "cursor");
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") this.stop();
  };

  private onWindowResize = () => {
    if (this.running) this.relayout();
  };

  // ── UI ─────────────────────────────────────────────────────────────────────
  private buildToolbar() {
    const bar = document.createElement("div");
    bar.className = "dd-toolbar";

    const fab = document.createElement("button");
    fab.type = "button";
    fab.className = "dd-fab";
    fab.title = "Tools of destruction";
    const fabLabel = document.createElement("span");
    fabLabel.className = "dd-fab-label";
    fabLabel.textContent = "Tools of destruction";
    const fabIcon = document.createElement("span");
    fabIcon.className = "dd-fab-icon";
    fab.append(fabLabel, fabIcon);
    this.fabIcon = fabIcon;

    const flyout = document.createElement("div");
    flyout.className = "dd-flyout";

    for (const tool of this.tools) {
      const sp = tool.label.indexOf(" ");
      const icon = sp === -1 ? tool.label : tool.label.slice(0, sp);
      const name = sp === -1 ? tool.label : tool.label.slice(sp + 1);
      const btn = createToolButton(icon, name);
      if (tool === this.active) {
        btn.classList.add("dd-active");
        fabIcon.textContent = icon;
      }
      btn.addEventListener("click", () => this.selectTool(tool.id));
      this.toolButtons.set(tool.id, { btn, icon });
      flyout.appendChild(btn);
    }

    // "↺ Reset" reloads the page — same do-over the finale sandbox's rack has.
    // Esc fully quits the game.
    const reset = createToolButton("↺", "Reset");
    reset.addEventListener("click", () => window.location.reload());

    flyout.append(reset);

    fab.addEventListener("click", () => bar.classList.toggle("dd-open"));

    bar.append(flyout, fab);
    this.overlay!.appendChild(bar);

    layoutFlyout(flyout);
  }

  // ── sizing ─────────────────────────────────────────────────────────────────
  // The canvas is viewport-tall and fixed; the spacer carries the document
  // scroll range. Each frame draws the stage at its natural width but shifted up
  // by the scroll offset to show the live band.
  private relayout() {
    this.dpr = window.devicePixelRatio || 1;
    this.effects.setDpr(this.dpr);
    this.context.dpr = this.dpr;

    const cssW = this.canvas.clientWidth || window.innerWidth;
    const cssH = this.canvas.clientHeight || window.innerHeight;
    this.canvas.width = Math.max(1, Math.round(cssW * this.dpr));
    this.canvas.height = Math.max(1, Math.round(cssH * this.dpr));
    this.source.width = this.canvas.width;
    this.source.height = this.canvas.height;
    this.lastSnapOff = -1; // resizing blanked `source` — next paint re-snapshots

    // The spacer must span the FULL document height so overlay.scrollTop ranges
    // 0…(docH − viewport) and the bottom band stays reachable.
    const docH = Math.max(this.stage.scrollHeight, cssH);
    if (this.spacer) this.spacer.style.height = `${docH}px`;

    this.colony.markDirty();
    this.canvas.requestPaint();
  }

  /** Re-anchor el-bound void stamps to their current layout rects. */
  private syncVoids() {
    for (const v of this.effects.voids) {
      if (!v.el || !v.el.isConnected) continue;
      const r = this.rectToCanvas(v.el.getBoundingClientRect());
      if (
        Math.abs(r.x - v.x) > 0.5 ||
        Math.abs(r.y - v.y) > 0.5 ||
        Math.abs(r.w - v.w) > 0.5 ||
        Math.abs(r.h - v.h) > 0.5
      ) {
        v.x = r.x;
        v.y = r.y;
        v.w = r.w;
        v.h = r.h;
        this.effects.damageVersion++;
      }
    }
  }

  /**
   * Overwrite each in-band video's region of the page render with its REAL
   * current frame. Chromium stops rasterizing videos it considers non-visible —
   * and a video inside the paint-contained layoutsubtree canvas counts — so
   * drawElementImage serves a frozen frame while playback runs on.
   */
  private stampVideos(off: number) {
    for (const vid of this.stageVideos) {
      if (!vid.isConnected || vid.readyState < 2) continue;
      if (this.isDestroyed(vid)) continue; // voided: leave it erased
      const r = this.rectToCanvas(vid.getBoundingClientRect());
      const bandY = r.y - off;
      if (r.w < 1 || r.h < 1 || bandY + r.h <= 0 || bandY >= this.canvas.height)
        continue;
      this.ctx.drawImage(vid, r.x, bandY, r.w, r.h);
    }
  }

  // ── render loop ────────────────────────────────────────────────────────────
  private paint = () => {
    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;
    if (this.swingT !== Infinity) {
      this.swingT += dt;
      if (this.swingT > 0.5) this.swingT = Infinity;
    }

    const sh = this.stage.clientHeight;
    const sw = this.stage.clientWidth;
    const docH = this.stage.scrollHeight;
    const off = (this.overlay?.scrollTop ?? 0) * this.dpr;
    this.effects.viewOffset = off; // so addShards samples the source band correctly
    this.context.worldHeight = docH * this.dpr;
    // Content can grow without any DOM mutation event — keep the scroll range in
    // step so the player can actually reach it. Change-gated.
    if (this.spacer && Math.abs(docH - this.lastDocH) > 1) {
      this.lastDocH = docH;
      this.spacer.style.height = `${Math.max(docH, this.canvas.clientHeight)}px`;
    }

    // Re-derive the document-space pointer from the last client position, so a
    // scroll with the mouse held still keeps the cursor + held tools aligned.
    if (this.pointerClient.has) {
      const p = this.toCanvas(this.pointerClient.x, this.pointerClient.y);
      this.pointer.x = p.x;
      this.pointer.y = p.y;
    }

    this.effects.update(dt, off + this.canvas.height, this.context.worldHeight);
    this.active.update?.(this.context, dt);
    this.colony.update(this.context, dt);
    // Before the stage draw below, so this frame paints the new transforms.
    this.stepLiveShards(dt);
    this.processBurning(dt);
    this.processShocked();
    this.processCreep(dt);
    // The washer douses whatever is alight near the nozzle (finale parity) —
    // effects.clearAt only wipes decals, not the burning/shocked state.
    if (this.active.id === "washer" && this.pointer.down)
      this.douseAt(this.pointer.x, this.pointer.y, 42 * this.dpr);

    const ctx = this.ctx;
    ctx.reset();
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // Void stamps are anchored to still-living elements; if the host page
    // reflows itself (live comments arriving), re-measure so the erasure stays
    // glued. Every 8th frame.
    if (this.effects.voids.length && (this.voidSyncTick++ & 7) === 0)
      this.syncVoids();

    // 1) Render the live DOM's visible band; the returned transform keeps DOM
    //    hit-testing aligned with the drawn pixels.
    if (this.stage.parentElement === this.canvas && sw > 0 && sh > 0) {
      try {
        const transform = ctx.drawElementImage(
          this.stage,
          0,
          -off,
          sw * this.dpr,
          sh * this.dpr,
        );
        this.stage.style.transform = transform.toString();
        this.stampVideos(off);
      } catch {
        // A single frame can fail on exotic page content; skip it rather than
        // throw out of onpaint (which would freeze the loop on a blank canvas).
      }
    }

    // 2) Snapshot the pristine band so a shard can capture real content the
    //    instant it's born. Skipped on idle frames when nothing can read it.
    if (this.pointer.down) this.lastActionT = now;
    const needSource =
      off !== this.lastSnapOff ||
      now - this.lastActionT < 3000 ||
      this.burning.size > 0 ||
      this.colony.hasAnts() ||
      this.effects.shards.some((s) => s.live);
    if (needSource) {
      this.sourceCtx.reset();
      this.sourceCtx.clearRect(0, 0, this.source.width, this.source.height);
      this.sourceCtx.drawImage(this.canvas, 0, 0);
      this.lastSnapOff = off;
    }

    // 3) Destruction passes — all in document space, so shift the whole pass up
    //    by the scroll offset to map document coords into the visible band.
    ctx.save();
    ctx.translate(0, -off);
    const bandBottom = off + this.canvas.height;
    this.effects.drawErase(ctx, off, bandBottom);
    this.effects.drawVoidFills(ctx, off, bandBottom);
    this.effects.drawSplats(ctx);
    this.effects.drawCracks(ctx);
    this.effects.drawShards(ctx, this.source);
    this.active.render?.(this.context);
    this.colony.render(this.context);
    this.effects.drawFlames(ctx);
    this.effects.drawSmoke(ctx);
    this.effects.drawSparks(ctx);
    this.effects.drawArcs(ctx);
    this.drawCursor(ctx);
    ctx.restore();
  };

  /** Swing progress 0→1→0 over the press, for the active tool's sprite. */
  private swingAmount(): number {
    const DUR = 0.26;
    const PEAK = 0.35;
    const t = this.swingT;
    if (t >= DUR) return 0;
    const p = t / DUR;
    return p < PEAK ? p / PEAK : 1 - (p - PEAK) / (1 - PEAK);
  }

  private drawCursor(ctx: CanvasRenderingContext2D) {
    if (this.active.id === "cursor") return; // browse mode shows the real cursor
    if (!this.pointer.has) return;
    if (this.active.drawTool) {
      this.active.drawTool(
        this.context,
        this.pointer.x,
        this.pointer.y,
        this.swingAmount(),
      );
      return;
    }
    // Default aiming ring (e.g. termites = drop indicator).
    const r = 14 * this.dpr;
    ctx.save();
    ctx.strokeStyle = "rgba(110,168,254,0.9)";
    ctx.lineWidth = 2 * this.dpr;
    ctx.beginPath();
    ctx.arc(this.pointer.x, this.pointer.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(110,168,254,0.9)";
    ctx.beginPath();
    ctx.arc(this.pointer.x, this.pointer.y, 1.5 * this.dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
