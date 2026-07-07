import {
  orientToAim as spriteOrient,
  tipPoint as spriteTip,
  type Aim,
} from "../kit/aim";
import {
  METAL_DARK,
  METAL_DEEP,
  METAL_MID,
  tipPoint,
  type Tool,
} from "./common";

const TWO_PI = Math.PI * 2;
const reach = 40;

// ─── Laser: a continuous red beam that burns through everything in its path ────
// Destruction goes ENTIRELY through the deferred "burn" path (engine ignite →
// processBurning), never "smash". Igniting is zero-alloc and idempotent, and the
// real DOM removal (shatter + ancestor crumble) is spread over BURN_DURATION
// instead of a synchronous allocation spike. That — plus a fixed ignite-rate
// cooldown (we bound the destroyAt RATE, NOT the effect arrays) — is what keeps
// this from the OOM crashes that killed every earlier "smash"-based laser; it's
// the same discipline that made the firework safe. A burn-front sweeps along the
// beam; ~40% of ticks also ignite one neighbour just off the line so fire creeps
// outward. Re-igniting an already-burning element is a no-op, so the burning set
// self-bounds to the handful of elements the beam crosses (flamethrower-sized).
export function createLaser(): Tool {
  const IGNITE_HZ = 22; // ignitions/sec — frame-rate-independent (drill-parity)
  const SWEEP_SPEED = 1400; // CSS px/sec the burn-front travels along the beam
  let burnCd = 0;
  let sweep = 0;
  let pulse = 0; // free-running clock for the breathing sci-fi glow (advances even while idle)
  return {
    id: "laser",
    label: "🔆 Laser",
    reset() {
      burnCd = 0;
      sweep = 0;
      pulse = 0;
    },
    update(c, dt) {
      pulse += dt; // keep the emitter alive-looking whether or not we're firing
      if (!c.pointer.down) {
        c.audio.stopLoop("laser");
        burnCd = 0;
        sweep = 0;
        return;
      }
      c.audio.startLoop("laser");
      const d = c.dpr;
      const tip = tipPoint(c, reach); // beam leaves the emitter, ahead of the grip
      const ax = c.pointer.aimX;
      const ay = c.pointer.aimY;
      const L = Math.hypot(c.canvas.width, c.canvas.height); // viewport diagonal reach
      // Advance the burn-front along the beam, frame-rate-independent.
      sweep += SWEEP_SPEED * d * dt;
      if (sweep > L) sweep -= L;
      // Throttle ignitions to a fixed rate, with a hard per-frame cap so a dt
      // spike can't carve a burst (the failure mode that OOM-crashed the old laser).
      burnCd -= dt;
      let carved = 0;
      while (burnCd <= 0 && carved < 3) {
        burnCd += 1 / IGNITE_HZ;
        carved++;
        const px = tip.x + ax * sweep;
        const py = tip.y + ay * sweep;
        c.destroyAt(px, py, "burn"); // ignite only — removal is deferred + serialized
        c.colony.squashAt(c, px, py, 14 * d, [40, 20, 20]);
        c.effects.addSparks(px, py, 2, [255, 120, 110]);
        if (Math.random() < 0.5) {
          c.effects.addSplat(
            px,
            py,
            c.effects.rand(8, 14) * d,
            [30, 14, 12],
            0.16,
            4,
          );
        }
        if (Math.random() < 0.3) c.effects.addFire(px, py, 1);
        // Light spread: occasionally set one neighbour just off the beam alight too.
        if (Math.random() < 0.4) {
          const off =
            c.effects.rand(10, 26) * d * (Math.random() < 0.5 ? -1 : 1);
          c.destroyAt(px - ay * off, py + ax * off, "burn");
        }
      }
    },
    render(c) {
      if (!c.pointer.down) return; // no residual additive beam after release / tool switch
      const ctx = c.ctx;
      const d = c.dpr;
      const tip = tipPoint(c, reach);
      const L = Math.hypot(c.canvas.width, c.canvas.height);
      const ex = tip.x + c.pointer.aimX * L;
      const ey = tip.y + c.pointer.aimY * L;
      ctx.save();
      ctx.globalCompositeOperation = "lighter"; // additive so the layers glow
      ctx.lineCap = "round";
      const flick = c.effects.rand(0.85, 1.15);
      // wide soft glow → mid red → thin white-hot core
      const layers: Array<[number, string]> = [
        [16 * d * flick, "rgba(255,40,40,0.18)"],
        [7 * d * flick, "rgba(255,60,60,0.5)"],
        [2.5 * d, "rgba(255,235,235,0.95)"],
      ];
      for (const [w, color] of layers) {
        ctx.strokeStyle = color;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      }
      // glowing emitter lens
      ctx.fillStyle = "rgba(255,80,80,0.8)";
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 5 * d * flick, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    },
    drawTool(c, x, y) {
      drawLaserGun(c.ctx, c.pointer, x, y, pulse, c.dpr);
    },
  };
}

// ─── Laser blaster: sci-fi pistol, breathing red glow, emitter at the tip ────
// `pulse` is a free-running clock (seconds) driving the breathing glow.
function drawLaserGun(
  ctx: CanvasRenderingContext2D,
  aim: Aim,
  x: number,
  y: number,
  pulse: number,
  dpr = 1,
) {
  const d = dpr;
  const glow = 0.6 + 0.4 * Math.sin(pulse * 6); // 0.2…1 breathing energy pulse
  ctx.save();
  spriteOrient(ctx, aim, x, y, reach, d); // local origin = the muzzle (beam tip); body trails to the grip
  ctx.fillStyle = METAL_DEEP;
  ctx.fillRect(-42 * d, 6 * d, 9 * d, 19 * d); // pistol grip
  ctx.fillStyle = METAL_DARK;
  ctx.fillRect(-46 * d, -9 * d, 22 * d, 17 * d); // receiver
  ctx.fillStyle = METAL_MID;
  ctx.fillRect(-26 * d, -4 * d, 26 * d, 8 * d); // barrel + shroud out to the muzzle
  ctx.fillStyle = METAL_DEEP; // cooling vents slotted across the shroud
  for (let i = 0; i < 3; i++)
    ctx.fillRect((-20 + i * 6) * d, -4 * d, 2 * d, 8 * d);
  ctx.fillStyle = `rgba(255,70,70,${0.45 + 0.35 * glow})`;
  ctx.fillRect(-44 * d, -13 * d, 14 * d, 5 * d);
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = `rgba(255,90,90,${0.22 * glow})`;
  ctx.fillRect(-47 * d, -16 * d, 19 * d, 10 * d);
  ctx.strokeStyle = `rgba(255,120,110,${0.85 * glow})`;
  ctx.lineWidth = 2 * d;
  ctx.beginPath();
  ctx.moveTo(-8 * d, -6 * d);
  ctx.lineTo(-8 * d, 6 * d);
  ctx.stroke();
  ctx.fillStyle = `rgba(120,230,255,${0.7 * glow})`;
  ctx.beginPath();
  ctx.arc(-34 * d, 0, 2 * d, 0, TWO_PI);
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#3a0a0a";
  ctx.beginPath();
  ctx.arc(0, 0, 5 * d, 0, TWO_PI);
  ctx.fill();
  ctx.fillStyle = "#ff5a5a";
  ctx.beginPath();
  ctx.arc(0, 0, 3 * d, 0, TWO_PI);
  ctx.fill();
  ctx.restore();
  const tip = spriteTip(x, y, aim, reach, d);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = `rgba(255,90,80,${0.35 + 0.3 * glow})`;
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, (3.5 + 2 * glow) * d, 0, TWO_PI);
  ctx.fill();
  ctx.restore();
}
