import { crumbleEmptyAncestors, isField, splitWord } from "./dom";
import { distToSegSq } from "./geometry";
import { debrisColors } from "./effects";
import type { RGB } from "./effects";
import type { ToolContext } from "./tools";

// A shared colony of termites that lives on the engine and runs every frame
// (so ants keep crawling/eating while you switch tools — and other tools can
// squash them). Eating is SLOW and gradual: ants fan out across nearby words
// (targeting is randomised so a swarm spreads instead of clumping into one
// super-group) and chew the first remaining letter, accumulating damage and
// punching small holes so you watch
// it get chewed away bit by bit before the span vanishes. They can also eat the
// text inside form fields (trimming .value / .placeholder a character at a time).

interface Ant {
  x: number;
  y: number;
  vx: number;
  vy: number;
  word: HTMLElement | null;
  biteCd: number;
  legPhase: number;
  jitter: number;
  ox: number; // per-ant target offset (backing px) so a swarm fans out around a
  oy: number; // word/letter instead of all stacking on its exact center point
}

interface WordCenter {
  el: HTMLElement;
  cx: number;
  cy: number;
}

interface BiteIntent {
  ant: Ant;
  word: HTMLElement;
  letter: HTMLElement | null;
}

const MOVE = 95;
const WANDER = 55;
const REACH = 16;
const TARGET_SPREAD = 11; // CSS px — per-ant target offset so a swarm fans out around a word/letter instead of stacking on one point
const WANDER_AMP = 0.45; // perpendicular drift while travelling so paths curve and diverge instead of marching one line
const BITE_INTERVAL = 0.5;
const BITE_DMG = 0.125; // ~1.5s per letter for a few ants, ~4s solo
const HOLE_STEP = 0.16;
const MAX_ANTS = 50; // hard cap — each ant is per-frame pathfinding + layout reads
const BOUNDARY_MARGIN = 40; // CSS px an ant may stray past a viewport edge before it's turned back

export class AntColony {
  private ants: Ant[] = [];
  private words: HTMLElement[] = [];
  private cache: WordCenter[] = [];
  private centerMap = new Map<HTMLElement, WordCenter>();
  private damage = new WeakMap<Element, number>();
  /** keep-live: how many box-bites each form field has taken (its text is never trimmed). */
  private fieldBites = new WeakMap<Element, number>();
  private dirty = true;
  private prepared = false;

  /** Whether any ants are alive (they chew — and sample the pristine source —
   *  on their own clock, long after the pointer that dropped them released). */
  hasAnts(): boolean {
    return this.ants.length > 0;
  }

  markDirty() {
    this.dirty = true;
  }

  /** Re-snapshot the chewable targets after the engine rescans (host lazy-loaded
   *  new content mid-game). No-op until the first spawn takes its snapshot. */
  refreshTargets(c: ToolContext) {
    if (!this.prepared) return; // first spawn will snapshot the (updated) lists
    // Ref parity: termites target words only, never form fields (inputs/CTA).
    this.words = [...c.words];
    this.dirty = true;
  }

  spawn(c: ToolContext, x: number, y: number, n = 1) {
    if (!this.prepared) {
      // Snapshot the engine's word/field lists on first use; refreshTargets()
      // re-syncs after a rescan adds lazy-loaded content.
      this.words = [...c.words]; // words only — never form fields (ref parity)
      this.prepared = true;
      this.dirty = true;
    }
    // Never exceed the colony cap, no matter how many times you drop.
    const add = Math.min(n, MAX_ANTS - this.ants.length);
    for (let i = 0; i < add; i++) {
      this.ants.push({
        x: x + c.effects.rand(-12, 12) * c.dpr,
        y: y + c.effects.rand(-12, 12) * c.dpr,
        vx: c.effects.rand(-1, 1),
        vy: c.effects.rand(-1, 1),
        word: null,
        biteCd: c.effects.rand(0, BITE_INTERVAL),
        legPhase: c.effects.rand(0, Math.PI * 2),
        jitter: c.effects.rand(0, Math.PI * 2),
        ox: c.effects.rand(-TARGET_SPREAD, TARGET_SPREAD) * c.dpr,
        oy: c.effects.rand(-TARGET_SPREAD, TARGET_SPREAD) * c.dpr,
      });
    }
  }

  /** Other tools call this to kill ants in a radius, leaving a splat behind. */
  squashAt(
    c: ToolContext,
    x: number,
    y: number,
    r: number,
    splatColor: RGB = [70, 150, 45],
  ) {
    const r2 = r * r;
    let killed = 0;
    for (let i = this.ants.length - 1; i >= 0; i--) {
      const a = this.ants[i];
      if ((a.x - x) ** 2 + (a.y - y) ** 2 <= r2) {
        this.ants.splice(i, 1);
        killed++;
        this.splatKill(c, a, splatColor);
      }
    }
    if (killed > 0) c.audio.squash();
  }

  /** Kill ants swept by a moving point along the segment (x0,y0)->(x1,y1) — used by
   * projectiles (e.g. bullets), which jump many px per frame and would otherwise
   * tunnel past ants if only their endpoint were tested. */
  squashSegment(
    c: ToolContext,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    r: number,
    splatColor: RGB = [70, 150, 45],
  ) {
    if (!this.ants.length) return;
    const r2 = r * r;
    let killed = 0;
    for (let i = this.ants.length - 1; i >= 0; i--) {
      const a = this.ants[i];
      if (distToSegSq(a.x, a.y, x0, y0, x1, y1) <= r2) {
        this.ants.splice(i, 1);
        killed++;
        this.splatKill(c, a, splatColor);
      }
    }
    if (killed > 0) c.audio.squash();
  }

  /** Spawn the goo/droplets/sparks for one squashed ant at its position. */
  private splatKill(c: ToolContext, a: Ant, splatColor: RGB) {
    c.effects.addSplat(
      a.x,
      a.y,
      c.effects.rand(4, 7) * c.dpr,
      splatColor,
      0.8,
      5,
    ); // goo
    for (let k = 0; k < 3; k++) {
      c.effects.addSplat(
        a.x + c.effects.rand(-10, 10) * c.dpr,
        a.y + c.effects.rand(-10, 10) * c.dpr,
        c.effects.rand(1.5, 3) * c.dpr,
        splatColor,
        0.7,
        3,
      ); // flung droplets
    }
    c.effects.addSparks(a.x, a.y, 5, splatColor);
  }

  /** First letter of `word` the ants can still chew — keep-live leaves eaten
   *  letters in the DOM, so "next letter" means "next not-yet-destroyed one". */
  private nextLetter(c: ToolContext, word: HTMLElement): HTMLElement | null {
    for (const l of Array.from(
      word.querySelectorAll<HTMLElement>(".dd-letter"),
    )) {
      if (!c.destroyed.has(l)) return l;
    }
    return null;
  }

  private rebuildCache(c: ToolContext) {
    const out: WordCenter[] = [];
    this.centerMap.clear();
    for (let i = this.words.length - 1; i >= 0; i--) {
      const el = this.words[i];
      if (!el.isConnected) {
        this.words.splice(i, 1);
        continue;
      }
      // visually destroyed words stay connected (keep-live) — out of the target
      // set for now, but NOT spliced out: the washer may resurrect them
      if (c.destroyed.has(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const m = c.rectToCanvas(r);
      const wc: WordCenter = { el, cx: m.x + m.w / 2, cy: m.y + m.h / 2 };
      out.push(wc);
      this.centerMap.set(el, wc);
    }
    this.cache = out;
    this.dirty = false;
  }

  private nearest(c: ToolContext, x: number, y: number): HTMLElement | null {
    let best: HTMLElement | null = null;
    let bestD = Infinity;
    for (const w of this.cache) {
      if (!w.el.isConnected) continue;
      // Fuzz each distance so ants in the same spot don't all lock onto the
      // identical nearest word — they scatter across nearby words instead of
      // forming one super-group, while still strongly preferring close text.
      const d = ((w.cx - x) ** 2 + (w.cy - y) ** 2) * c.effects.rand(0.55, 1.7);
      if (d < bestD) {
        bestD = d;
        best = w.el;
      }
    }
    return best;
  }

  update(c: ToolContext, dt: number) {
    if (!this.ants.length) return;
    if (this.dirty) this.rebuildCache(c);

    const move = MOVE * c.dpr;
    const wander = WANDER * c.dpr;
    const reach = REACH * c.dpr;
    const nearWord = reach * 6;
    const biters: BiteIntent[] = [];

    // Soft fence in DOCUMENT space: an ant may stray BOUNDARY_MARGIN past an edge, then
    // it's turned back. Without this, an aimless ant — one with no word left to head for,
    // once the page is fully eaten — wanders off for good. The canvas is only viewport-
    // tall, but ants live in document space (spawned at the scrolled cursor, anchored to
    // page content), so the vertical bound is the FULL document height — using
    // canvas.height here snapped every ant dropped below the first screen up to the top
    // band. X has no scroll offset, so canvas.width is the right horizontal bound.
    const margin = BOUNDARY_MARGIN * c.dpr;
    const minX = -margin;
    const maxX = c.canvas.width + margin;
    const minY = -margin;
    const maxY = c.worldHeight + margin;

    // ── read pass: move ants, decide who bites (no DOM writes) ──────────────
    for (const ant of this.ants) {
      ant.jitter += dt * 4;
      if (!ant.word || !ant.word.isConnected || c.destroyed.has(ant.word))
        ant.word = this.nearest(c, ant.x, ant.y);
      const wc = ant.word ? this.centerMap.get(ant.word) : undefined;

      if (ant.word && wc) {
        let tx = wc.cx;
        let ty = wc.cy;
        let focus: HTMLElement | null = null;
        let biteReady = false;
        const wdx = wc.cx - ant.x;
        const wdy = wc.cy - ant.y;

        if (wdx * wdx + wdy * wdy < nearWord * nearWord) {
          focus = isField(ant.word) ? null : this.nextLetter(c, ant.word);
          if (focus) {
            const m = c.rectToCanvas(focus.getBoundingClientRect());
            tx = m.x + m.w / 2;
            ty = m.y + m.h / 2;
            const fdx = tx - ant.x;
            const fdy = ty - ant.y;
            if (fdx * fdx + fdy * fdy < reach * reach) biteReady = true;
          } else if (wdx * wdx + wdy * wdy < reach * 2 * (reach * 2)) {
            biteReady = true; // field, or unsplit/empty word — handled in write pass
          }
        }

        if (biteReady) {
          ant.x += Math.cos(ant.jitter) * 5 * c.dpr * dt;
          ant.y += Math.sin(ant.jitter * 1.3) * 5 * c.dpr * dt;
          ant.legPhase += dt * 6;
          ant.biteCd -= dt;
          if (ant.biteCd <= 0) {
            ant.biteCd = BITE_INTERVAL;
            biters.push({ ant, word: ant.word, letter: focus });
          }
        } else {
          // steer toward the target nudged by this ant's personal offset, plus a
          // perpendicular wobble — so ants curve along their own paths and settle
          // spread around the word rather than marching/stacking on one point.
          const dx = tx + ant.ox - ant.x;
          const dy = ty + ant.oy - ant.y;
          const dist = Math.hypot(dx, dy) || 1;
          const ux0 = dx / dist;
          const uy0 = dy / dist;
          const wob = Math.sin(ant.jitter) * WANDER_AMP;
          let ux = ux0 - uy0 * wob;
          let uy = uy0 + ux0 * wob;
          const n = Math.hypot(ux, uy) || 1;
          ux /= n;
          uy /= n;
          ant.x += ux * move * dt;
          ant.y += uy * move * dt;
          ant.vx = ux;
          ant.vy = uy;
          ant.legPhase += dt * 14;
        }
      } else {
        ant.vx += c.effects.rand(-1, 1) * dt * 4;
        ant.vy += c.effects.rand(-1, 1) * dt * 4;
        const s = Math.hypot(ant.vx, ant.vy) || 1;
        ant.vx /= s;
        ant.vy /= s;
        ant.x += ant.vx * wander * dt;
        ant.y += ant.vy * wander * dt;
        ant.legPhase += dt * 8;
      }

      // Turn the ant back at the fence (reflect its heading inward).
      if (ant.x < minX) {
        ant.x = minX;
        ant.vx = Math.abs(ant.vx);
      } else if (ant.x > maxX) {
        ant.x = maxX;
        ant.vx = -Math.abs(ant.vx);
      }
      if (ant.y < minY) {
        ant.y = minY;
        ant.vy = Math.abs(ant.vy);
      } else if (ant.y > maxY) {
        ant.y = maxY;
        ant.vy = -Math.abs(ant.vy);
      }
    }

    // ── write pass: accumulate damage, erode/remove letters & fields ────────
    let removed = false;
    for (const b of biters) {
      const word = b.word;
      if (!word.isConnected || c.destroyed.has(word)) {
        b.ant.word = null;
        continue;
      }
      if (isField(word)) {
        if (this.eatField(c, b.ant, word)) removed = true;
        continue;
      }

      let letter =
        b.letter && b.letter.isConnected && !c.destroyed.has(b.letter)
          ? b.letter
          : null;
      if (!letter) {
        if (!word.querySelector(".dd-letter")) splitWord(word);
        letter = this.nextLetter(c, word);
      }
      if (!letter) {
        // nothing chewable left in this word
        if (c.keepLive) {
          c.effects.addVoid(word, c.rectToCanvas(word.getBoundingClientRect()));
          c.destroyed.add(word);
        } else {
          const parent = word.parentElement;
          word.remove();
          this.devourEmptyAncestors(c, parent);
        }
        b.ant.word = null;
        removed = true;
        continue;
      }

      const prev = this.damage.get(letter) ?? 0;
      const next = prev + BITE_DMG;
      this.damage.set(letter, next);
      const lr = c.rectToCanvas(letter.getBoundingClientRect());

      if (Math.floor(next / HOLE_STEP) > Math.floor(prev / HOLE_STEP)) {
        const hx = lr.x + c.effects.rand(0.15, 0.85) * lr.w;
        const hy = lr.y + c.effects.rand(0.2, 0.8) * lr.h;
        c.effects.addHole(hx, hy, Math.max(2.5 * c.dpr, lr.h * 0.16));
        // a tiny crumb of the letter's real pixels — kept small so a busy colony
        // doesn't spawn a storm of falling debris
        c.effects.addShards(
          c.source,
          hx,
          hy,
          3 * c.dpr,
          1,
          5,
          11,
          true,
          debrisColors(letter),
        );
        c.effects.addSparks(hx, hy, 1, [150, 110, 70]);
      }

      if (next >= 1) {
        const cx = lr.x + lr.w / 2;
        const cy = lr.y + lr.h / 2;
        const dc = debrisColors(letter); // sample while the letter is still attached
        if (c.keepLive) {
          c.effects.addVoid(letter, lr);
          c.destroyed.add(letter);
        } else {
          letter.remove();
        }
        removed = true;
        c.effects.addHole(cx, cy, Math.max(3 * c.dpr, lr.h * 0.28));
        c.effects.shatter(c.source, lr.x, lr.y, lr.w, lr.h, c.keepLive, dc); // the eaten letter pops off as a piece
        c.effects.addSparks(cx, cy, 2, [150, 110, 70]);
        if (c.keepLive) {
          if (!this.nextLetter(c, word)) {
            // last letter chewed — the whole word reads as gone
            c.effects.addVoid(
              word,
              c.rectToCanvas(word.getBoundingClientRect()),
            );
            c.destroyed.add(word);
            b.ant.word = null;
          }
        } else if (
          !word.querySelector(".dd-letter") &&
          (word.textContent ?? "").trim() === ""
        ) {
          const parent = word.parentElement;
          word.remove();
          b.ant.word = null;
          this.devourEmptyAncestors(c, parent);
        }
      }
    }
    if (removed) this.dirty = true;
  }

  /** Eat one character of an <input>/<textarea> per full damage cycle. */
  private eatField(
    c: ToolContext,
    ant: Ant,
    field: HTMLInputElement | HTMLTextAreaElement,
  ): boolean {
    const prev = this.damage.get(field) ?? 0;
    const next = prev + BITE_DMG;
    const lr = c.rectToCanvas(field.getBoundingClientRect());

    if (Math.floor(next / HOLE_STEP) > Math.floor(prev / HOLE_STEP)) {
      const hx = lr.x + c.effects.rand(0.1, 0.9) * lr.w;
      const hy = lr.y + lr.h * 0.5;
      c.effects.addHole(hx, hy, Math.max(3 * c.dpr, lr.h * 0.2));
      c.effects.addShards(
        c.source,
        hx,
        hy,
        3 * c.dpr,
        1,
        5,
        11,
        true,
        debrisColors(field),
      );
      c.effects.addSparks(hx, hy, 1, [150, 110, 70]);
    }

    if (next < 1) {
      this.damage.set(field, next);
      return false;
    }
    this.damage.set(field, 0);
    if (c.keepLive) {
      // The field stays REAL — its value is sacred (the user may be typing in it
      // under browse mode). Chew the BOX instead: bite-sized voids march
      // right-to-left until the whole field reads as eaten.
      const biteW = Math.max(6 * c.dpr, lr.h * 0.55);
      const eaten = (this.fieldBites.get(field) ?? 0) + 1;
      this.fieldBites.set(field, eaten);
      const bx = lr.x + lr.w - eaten * biteW;
      if (bx <= lr.x) {
        c.effects.addVoid(field, lr);
        c.destroyed.add(field);
        ant.word = null;
        return true; // out of the target set → retarget
      }
      c.effects.addVoid(
        null,
        { x: bx, y: lr.y, w: biteW * 1.2, h: lr.h },
        false,
        field,
      );
      c.effects.addSparks(
        bx + biteW * 0.5,
        lr.y + lr.h * 0.5,
        2,
        [150, 110, 70],
      );
      return false;
    }
    // a character's worth of damage reached — remove one trailing glyph
    if (field.value.length) {
      field.value = field.value.slice(0, -1);
    } else if (field.placeholder.length) {
      field.placeholder = field.placeholder.slice(0, -1);
    } else {
      const parent = field.parentElement;
      field.remove();
      ant.word = null;
      this.devourEmptyAncestors(c, parent);
      return true; // element gone → positions changed
    }
    c.effects.addSparks(
      lr.x + lr.w * 0.5,
      lr.y + lr.h * 0.5,
      2,
      [150, 110, 70],
    );
    return false; // field box keeps its size → no reflow of others
  }

  private devourEmptyAncestors(c: ToolContext, from: Element | null) {
    crumbleEmptyAncestors(from, c.stage, (el) => {
      const pr = c.rectToCanvas(el.getBoundingClientRect());
      c.effects.shatter(
        c.source,
        pr.x,
        pr.y,
        pr.w,
        pr.h,
        false,
        debrisColors(el),
      ); // ancestor really removed
    });
  }

  render(c: ToolContext) {
    if (!this.ants.length) return;
    const ctx = c.ctx;
    const s = 4 * c.dpr;
    ctx.save();
    // A saddle brown instead of near-black: termites read as brown on light pages
    // and still stand out against dark-mode backgrounds (near-black vanished there).
    ctx.fillStyle = "#7a4a24";
    ctx.strokeStyle = "#7a4a24";
    for (const ant of this.ants) {
      const angle = Math.atan2(ant.vy, ant.vx);
      ctx.save();
      ctx.translate(ant.x, ant.y);
      ctx.rotate(angle);

      // animated legs
      ctx.lineWidth = Math.max(1, 0.9 * c.dpr);
      const wig = Math.sin(ant.legPhase) * s * 0.6;
      for (let li = -1; li <= 1; li++) {
        ctx.beginPath();
        ctx.moveTo(li * s * 0.5, 0);
        ctx.lineTo(li * s * 0.5 + wig, s * 1.6);
        ctx.moveTo(li * s * 0.5, 0);
        ctx.lineTo(li * s * 0.5 - wig, -s * 1.6);
        ctx.stroke();
      }

      // body: head, thorax, abdomen
      for (const [ox, rx, ry] of [
        [s * 1.25, s * 0.55, s * 0.45],
        [0, s * 0.72, s * 0.58],
        [-s * 1.3, s * 0.98, s * 0.74],
      ] as ReadonlyArray<readonly [number, number, number]>) {
        ctx.beginPath();
        ctx.ellipse(ox, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // antennae
      ctx.lineWidth = Math.max(1, 0.7 * c.dpr);
      ctx.beginPath();
      ctx.moveTo(s * 1.6, 0);
      ctx.lineTo(s * 2.4, -s * 0.6);
      ctx.moveTo(s * 1.6, 0);
      ctx.lineTo(s * 2.4, s * 0.6);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  clear() {
    this.ants = [];
    this.cache = [];
    this.centerMap.clear();
  }
}
