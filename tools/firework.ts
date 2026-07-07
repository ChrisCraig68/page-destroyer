import type { RGB } from "../effects";
import { orientToAim as spriteOrient, type Aim } from "../kit/aim";
import {
  aimWithSpread,
  METAL_DARK,
  METAL_MID,
  type Tool,
  type ToolContext,
} from "./common";

const TWO_PI = Math.PI * 2;

// ─── Firework: launch ONE rocket that flies, then bursts within a range ───────
// One rocket in flight at a time (reload only after it detonates). The burst's
// VISUAL punch (crater, sparks, boom) is instant, but it destroys the real DOM by
// IGNITING the struck elements ("burn"), not smashing them — so the shard
// allocation is deferred and serialized through processBurning (like the
// flamethrower) instead of shattering 7 elements + their emptied ancestor chains
// in one synchronous frame (the kind of synchronous allocation spike that can OOM the tab).
export function createFirework(): Tool {
  // A few festive colors mixed into every burst.
  const BURST_COLORS: RGB[] = [
    [255, 200, 70],
    [255, 90, 90],
    [110, 180, 255],
    [170, 120, 255],
    [120, 230, 150],
  ];
  let rocket: {
    x: number;
    y: number;
    vx: number;
    vy: number;
    traveled: number;
    explodeAt: number;
    color: RGB;
  } | null = null;

  function explode(c: ToolContext) {
    if (!rocket) return;
    const x = rocket.x;
    const y = rocket.y;
    const d = c.dpr;
    // If the rocket left the page (flew off an edge), it's a silent dud — no burst,
    // no boom — rather than a bang with nothing visible. Just reload.
    if (x < 0 || x > c.canvas.width || y < 0 || y > c.worldHeight) {
      rocket = null;
      return;
    }
    // Multi-color spark burst (one-off; sparks are cheap and lifetime-culled).
    for (const col of BURST_COLORS) c.effects.addSparks(x, y, 14, col);
    // Instant VISUAL punch — crater, cracks, crumbs, scorch — lands synchronously so
    // the bang reads immediately. The DOM destruction, though, is dealt as "burn"
    // (ignite), NOT "smash": a "smash" is an immediate removeTarget that shatters the
    // element AND climbs/clears its emptied ancestors right then, so firing 7 of them
    // in one frame (center + ring) allocated hundreds of shard <canvas>es synchronously
    // on deeply nested pages — a synchronous allocation spike big enough to OOM the tab.
    // "burn" just sets a timer (idempotent, zero alloc at strike); processBurning then
    // crumbles each struck element serially over BURN_DURATION, spreading the shard
    // creation over time like the flamethrower. So the blast smolders out instead of
    // detonating a whole DOM subtree in a single frame.
    const r = c.effects.rand(26, 42) * d;
    c.effects.addHole(x, y, r);
    c.fx.addRipple(x, y, 16 * d); // the blast wave rolls across the live page
    c.effects.addCrack(x, y, r * 1.4);
    c.effects.addShards(c.source, x, y, r, 5); // instant impact crumbs of the real pixels
    c.effects.addSplat(x, y, r * 0.8, [28, 20, 16], 0.16, 6); // scorch
    c.colony.squashAt(c, x, y, r * 1.4);
    c.destroyAt(x, y, "burn"); // ignite the center…
    const N = 6; // …and a small fixed ring around it — all deferred burns, not smashes
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      c.destroyAt(x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, "burn");
    }
    c.audio.boom();
    rocket = null; // detonated → reloaded, can fire again
  }

  return {
    id: "firework",
    label: "🎆 Firework",
    reset() {
      rocket = null;
    },
    onDown(c) {
      if (rocket) return; // one at a time — wait for the burst before reloading
      const d = c.dpr;
      // Launch along the aim direction (flick the mouse the way you want it to go),
      // with a little spread; detonate after a random distance in [MIN,MAX] range.
      // Aim is the engine's unit vector (defaults to (-1,0) until you move the mouse),
      // so the very first shot before any movement flies left — same as the gun.
      const dir = aimWithSpread(c, 0.15);
      const muzzle = { x: c.pointer.x, y: c.pointer.y }; // leaves the mortar muzzle, AT the cursor
      const speed = c.effects.rand(820, 1000) * d;
      const MIN_RANGE = 170 * d;
      const MAX_RANGE = 520 * d;
      rocket = {
        x: muzzle.x,
        y: muzzle.y,
        vx: dir.x * speed,
        vy: dir.y * speed,
        traveled: 0,
        explodeAt: c.effects.rand(MIN_RANGE, MAX_RANGE),
        color: BURST_COLORS[Math.floor(c.effects.rand(0, BURST_COLORS.length))],
      };
      c.audio.rocketLaunch();
    },
    update(c, dt) {
      if (!rocket) return;
      const d = c.dpr;
      rocket.vy += 520 * d * dt; // gentle gravity → a natural arc
      const dx = rocket.vx * dt;
      const dy = rocket.vy * dt;
      rocket.x += dx;
      rocket.y += dy;
      rocket.traveled += Math.hypot(dx, dy);
      c.effects.addSparks(rocket.x, rocket.y, 1, [255, 190, 120]); // ember trail (cosmetic only)
      const pad = 40 * d;
      const off =
        rocket.x < -pad ||
        rocket.x > c.canvas.width + pad ||
        rocket.y < -pad ||
        rocket.y > c.worldHeight + pad;
      if (rocket.traveled >= rocket.explodeAt || off) explode(c);
    },
    render(c) {
      if (!rocket) return;
      const ctx = c.ctx;
      const d = c.dpr;
      const sp = Math.hypot(rocket.vx, rocket.vy) || 1;
      const tx = rocket.x - (rocket.vx / sp) * 14 * d;
      const ty = rocket.y - (rocket.vy / sp) * 14 * d;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(255,200,140,0.8)"; // tail
      ctx.lineWidth = 2.5 * d;
      ctx.beginPath();
      ctx.moveTo(rocket.x, rocket.y);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      const [r, g, b] = rocket.color;
      ctx.fillStyle = `rgba(${r},${g},${b},0.5)`; // colored halo
      ctx.beginPath();
      ctx.arc(rocket.x, rocket.y, 6 * d, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,245,225,0.95)"; // hot head
      ctx.beginPath();
      ctx.arc(rocket.x, rocket.y, 3 * d, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    },
    drawTool(c, x, y) {
      drawMortar(c.ctx, c.pointer, x, y, !rocket, c.dpr);
    },
  };
}

// ─── Firework mortar: muzzle AT the cursor, fuse glowing when reloaded ───────
function drawMortar(
  ctx: CanvasRenderingContext2D,
  aim: Aim,
  x: number,
  y: number,
  loaded: boolean,
  dpr = 1,
) {
  const d = dpr;
  ctx.save();
  spriteOrient(ctx, aim, x, y, 0, d); // local origin = the mortar muzzle, at the cursor
  ctx.fillStyle = METAL_DARK;
  ctx.fillRect(-26 * d, -6 * d, 26 * d, 12 * d); // tube — muzzle lip at the cursor
  ctx.fillStyle = METAL_MID;
  ctx.fillRect(-30 * d, -7 * d, 8 * d, 14 * d); // base cap at the grip
  ctx.restore();
  if (loaded) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = "rgba(255,180,90,0.85)";
    ctx.beginPath();
    ctx.arc(x, y, 3 * d, 0, TWO_PI);
    ctx.fill();
    ctx.restore();
  }
}
