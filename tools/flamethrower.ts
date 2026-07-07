import { orientToAim as spriteOrient, type Aim } from "../kit/aim";
import { METAL_DARK, METAL_MID, type Tool } from "./common";

const TWO_PI = Math.PI * 2;

// How often (per second) the flame ignites elements, independent of frame rate.
// The flames are *drawn* every frame, but igniting on every frame set far too much
// of the page alight — this rate is what keeps only a few things catching at a time.
const IGNITE_HZ = 12;

// ─── Flamethrower ─────────────────────────────────────────────────────────────
export function createFlamethrower(): Tool {
  let burnCd = 0;
  return {
    id: "flame",
    label: "🔥 Flamethrower",
    reset() {
      burnCd = 0;
    },
    update(c, dt) {
      if (!c.pointer.down) {
        c.audio.stopLoop("flame");
        burnCd = 0;
        return;
      }
      c.audio.startLoop("flame");
      const x = c.pointer.x; // the nozzle sits AT the cursor; flames spray out ahead along aim
      const y = c.pointer.y;
      // ── Visible flames: tongue, smoke and scorch, every frame ── addFlameJet
      // seeds particles along the whole ~95px stream (they drift and swell past
      // the ignite line, keeping the finale jet's visible over-reach) so it
      // reads as one continuous flame, not dots launched from the nozzle.
      c.effects.addFlameJet(x, y, c.pointer.aimX, c.pointer.aimY, 95 * c.dpr);
      // The stream shimmers the air: publish this frame's heat-haze along the aim
      // (haze is rebuilt every frame, so re-publish while firing).
      {
        const L = 95 * c.dpr;
        const pad = 22 * c.dpr;
        const ex = x + c.pointer.aimX * L;
        const ey = y + c.pointer.aimY * L;
        c.fx.addHaze(
          Math.min(x, ex) - pad,
          Math.min(y, ey) - pad * 2.2, // hot air rises — extend the region upward
          Math.abs(ex - x) + pad * 2,
          Math.abs(ey - y) + pad * 3,
          0.85,
        );
      }
      if (Math.random() < 0.4)
        c.effects.addSmoke(x - c.pointer.aimX * 8 * c.dpr, y - 6 * c.dpr, 1);
      if (Math.random() < 0.5) {
        c.effects.addSplat(
          x + c.effects.rand(-10, 10) * c.dpr,
          y + c.effects.rand(-10, 10) * c.dpr,
          c.effects.rand(10, 18) * c.dpr,
          [28, 16, 8],
          0.18,
          5,
        );
      }
      // ── Ignition (throttled + narrowed) ──
      // Igniting the whole fanned cone every frame torched everything the flames
      // overlapped. Ignite at a fixed low rate instead, and only at the nozzle and
      // mid-tongue (plus the odd neighbour), so fire eats a trail rather than setting
      // the entire cone alight. destroyAt("burn") is idempotent and its DOM removal is
      // deferred, so the few crossed elements self-bound — the discipline the laser uses.
      burnCd -= dt;
      if (burnCd > 0) return;
      burnCd += 1 / IGNITE_HZ;
      const d = c.dpr;
      const ax = c.pointer.aimX;
      const ay = c.pointer.aimY;
      const reach = 95 * d; // how far ahead the flame licks (matches the finale sandbox)
      // Ignite along the tongue: near the nozzle, mid-way, and at the tip — the
      // finale sandbox's three sample points, so the fire catches over the whole
      // visible stream instead of only point-blank.
      for (const t of [0.25, 0.6, 1]) {
        const px = x + ax * reach * t;
        const py = y + ay * reach * t;
        c.colony.squashAt(c, px, py, 16 * d, [40, 30, 20]);
        c.destroyAt(px, py, "burn");
      }
      // Occasionally let the fire creep one element off the centre line, so it can
      // still spread a little without engulfing the whole cone.
      if (Math.random() < 0.5) {
        const nx = -ay; // unit perpendicular to the aim
        const ny = ax;
        const off = c.effects.rand(14, 28) * d * (Math.random() < 0.5 ? 1 : -1);
        c.destroyAt(
          x + ax * 60 * d + nx * off,
          y + ay * 60 * d + ny * off,
          "burn",
        );
      }
    },
    drawTool(c, x, y) {
      drawFlamethrower(c.ctx, c.pointer, x, y, c.dpr);
    },
  };
}

// ─── Flamethrower: nozzle AT the cursor, body trailing back ──────────────────
function drawFlamethrower(
  ctx: CanvasRenderingContext2D,
  aim: Aim,
  x: number,
  y: number,
  dpr = 1,
) {
  const d = dpr;
  ctx.save();
  spriteOrient(ctx, aim, x, y, 0, d); // local origin = the nozzle, AT the cursor; the body trails back
  ctx.fillStyle = METAL_MID;
  ctx.fillRect(-26 * d, -4 * d, 26 * d, 8 * d); // wand barrel — front lip at the cursor
  ctx.fillStyle = METAL_DARK;
  ctx.fillRect(-40 * d, -7 * d, 16 * d, 16 * d); // fuel tank back at the grip
  ctx.fillStyle = "#7a1f12";
  ctx.beginPath();
  ctx.arc(-40 * d, 0, 5 * d, 0, TWO_PI); // pilot light at the tank
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = "rgba(255,180,80,0.5)";
  ctx.beginPath();
  ctx.arc(x, y, 4 * d, 0, TWO_PI);
  ctx.fill();
  ctx.restore();
}
