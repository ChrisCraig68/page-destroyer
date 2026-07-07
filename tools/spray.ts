import type { RGB } from "../effects";
import { orientToAim as spriteOrient, type Aim } from "../kit/aim";
import {
  METAL_DARK,
  METAL_MID,
  tipPoint,
  type Tool,
  type ToolContext,
} from "./common";

const reach = 30;

// ─── Spray paint: lay down colour, non-destructively ──────────────────────────
// A real aerosol can. It sprays paint — persistent splat decals (only the washer
// removes them; they never fade) — while it has CHARGE, which drains as you hold the
// nozzle. When it runs low you SHAKE it: flick the pointer rapidly UP AND DOWN and the
// ball rattles the can back up (an empty can shaken alive also grabs a fresh colour). Purely
// cosmetic — it never touches the DOM, so there's nothing here that can spike
// allocations. A little gauge above the cursor shows how much paint is left.
export function createSpray(): Tool {
  // A graffiti palette — a fresh colour each time you shake a dead can back to life.
  const COLORS: RGB[] = [
    [255, 59, 92], // red
    [255, 149, 0], // orange
    [255, 214, 10], // yellow
    [52, 199, 89], // green
    [10, 132, 255], // blue
    [191, 90, 242], // purple
    [255, 45, 200], // magenta
    [0, 199, 190], // teal
  ];
  let color: RGB = COLORS[0];
  let charge = 1; // 0..1 paint remaining
  let dirSign = 0; // last vertical pointer direction, for shake reversal detection
  let prevY = 0;
  let hasPrev = false;

  const DRAIN = 0.4; // charge spent per second of continuous spraying (empties in ~2.5s)
  const SHAKE_MIN_DY = 14; // CSS px between moves: a vertical jump big enough to be a FAST flick
  const SHAKE_MAX_DY = 160; // CSS px: bigger than this is a teleport/scroll jump, not a shake
  const SHAKE_PER_FLIP = 0.26; // charge restored per direction reversal (~4 flips fills it)

  function pickColor(c: ToolContext) {
    // a different colour than the current one, so a shake visibly swaps the can
    let next = color;
    for (let i = 0; i < 6 && next === color; i++) {
      next = COLORS[Math.floor(c.effects.rand(0, COLORS.length))];
    }
    color = next;
  }

  return {
    id: "spray",
    label: "🥫 Spray paint",
    reset() {
      color = COLORS[0];
      charge = 1;
      dirSign = 0;
      prevY = 0;
      hasPrev = false;
    },
    onMove(c, _x, y) {
      // Shake works whether or not you're spraying (you shake with the nozzle
      // released, like a real can). Count rapid VERTICAL reversals — a fast up/down
      // flick — so only a brisk shake refills it, not a slow drag across the page.
      if (!hasPrev) {
        prevY = y;
        hasPrev = true;
        return;
      }
      const dy = y - prevY;
      prevY = y;
      const ady = Math.abs(dy);
      if (ady < SHAKE_MIN_DY * c.dpr) return; // too small/slow to be a fast flick
      const sign = dy > 0 ? 1 : -1;
      if (ady < SHAKE_MAX_DY * c.dpr && dirSign !== 0 && sign !== dirSign) {
        // a genuine rapid reversal = one shake stroke
        const wasEmpty = charge <= 0.001;
        charge = Math.min(1, charge + SHAKE_PER_FLIP);
        c.audio.rattle();
        if (wasEmpty) pickColor(c); // shook a dead can alive → fresh colour
      }
      dirSign = sign;
    },
    update(c, dt) {
      if (!c.pointer.down || charge <= 0) {
        c.audio.stopLoop("spray"); // released, or empty = dry sputter (no hiss, no paint)
        return;
      }
      c.audio.startLoop("spray");
      const d = c.dpr;
      const tip = tipPoint(c, reach); // paint leaves the nozzle, out ahead of the grip
      charge = Math.max(0, charge - DRAIN * dt);
      // One aerosol stamp per frame: a soft misted core + fine overspray speckle
      // (and the odd drip). Overlapping stamps build density, so holding still
      // darkens toward solid while sweeping lays a feathered band. Persists until
      // the washer wipes it; cheap enough not to churn the MAX_SPLATS budget.
      c.effects.addSpray(tip.x, tip.y, c.effects.rand(11, 15) * d, color, 0.5);
    },
    drawTool(c, x, y) {
      drawSprayCan(c.ctx, c.pointer, x, y, color, charge, c.dpr);
    },
  };
}

// ─── Spray can: body in the paint colour + a charge gauge above the cursor ───
function drawSprayCan(
  ctx: CanvasRenderingContext2D,
  aim: Aim,
  x: number,
  y: number,
  color: readonly [number, number, number],
  charge: number,
  dpr = 1,
) {
  const d = dpr;
  const [r, g, b] = color;
  ctx.save();
  spriteOrient(ctx, aim, x, y, reach, d); // local origin = the nozzle (out ahead of the grip)
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(-30 * d, -9 * d, 24 * d, 18 * d);
  ctx.fillStyle = METAL_MID;
  ctx.fillRect(-34 * d, -7 * d, 6 * d, 14 * d); // base cap
  ctx.fillStyle = METAL_DARK;
  ctx.fillRect(-7 * d, -4 * d, 7 * d, 8 * d); // nozzle shoulder
  ctx.fillStyle = METAL_MID;
  ctx.fillRect(-2 * d, -1.5 * d, 3 * d, 3 * d); // nozzle tip
  ctx.restore();
  const gw = 32 * d;
  const gh = 5 * d;
  const gx = x - gw * 0.5;
  const gy = y - 30 * d;
  ctx.save();
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.fillRect(gx, gy, gw, gh);
  ctx.fillStyle = charge > 0.2 ? `rgb(${r},${g},${b})` : "rgba(255,80,80,0.95)";
  ctx.fillRect(gx, gy, gw * charge, gh);
  ctx.strokeStyle = "rgba(255,255,255,0.65)";
  ctx.lineWidth = Math.max(1, d);
  ctx.strokeRect(gx, gy, gw, gh);
  if (charge <= 0.001) {
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.font = `${10 * d}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText("shake!", x, gy - 3 * d);
  }
  ctx.restore();
}
