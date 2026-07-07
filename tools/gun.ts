import {
  orientToAim as spriteOrient,
  tipPoint as spriteTip,
  type Aim,
} from "../kit/aim";
import {
  aimWithSpread,
  METAL_DARK,
  METAL_DEEP,
  METAL_MID,
  SPARK_FIRE,
  tipPoint,
  type Tool,
} from "./common";

const TWO_PI = Math.PI * 2;
const reach = 40;

// ─── Machine gun ────────────────────────────────────────────────────────────
interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dist: number;
  max: number;
}

export function createMachineGun(): Tool {
  let fireCd = 0;
  let recoil = 0;
  const bullets: Bullet[] = [];
  return {
    id: "gun",
    label: "🔫 Machine gun",
    // Clear in-flight bullets so a session can't fire stale rounds into the next one.
    reset() {
      bullets.length = 0;
      fireCd = 0;
      recoil = 0;
    },
    update(c, dt) {
      recoil = Math.max(0, recoil - dt * 6);
      // advance bullets — they travel before impacting
      for (let i = bullets.length - 1; i >= 0; i--) {
        const b = bullets[i];
        const px = b.x; // pre-move position, so we can sweep the whole travel segment
        const py = b.y;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.dist += Math.hypot(b.vx, b.vy) * dt;
        // Mow down any ants the bullet flew through this frame (it can jump ~80px/frame,
        // so test the segment, not just the endpoint, or it tunnels straight past them).
        c.colony.squashSegment(c, px, py, b.x, b.y, 11 * c.dpr);
        const off =
          b.x < -20 * c.dpr ||
          b.x > c.canvas.width + 20 * c.dpr ||
          b.y < -20 * c.dpr ||
          b.y > c.worldHeight + 20 * c.dpr;
        if (off || b.dist >= b.max) {
          // Spent round: it still pocks the wall where it lands (finale parity);
          // off-screen rounds just vanish.
          if (!off) c.effects.addHole(b.x, b.y, c.effects.rand(2.5, 4) * c.dpr);
          bullets.splice(i, 1);
        } else if (c.probeAt(b.x, b.y)) {
          // hit something destroyable
          c.effects.addSplat(
            b.x,
            b.y,
            c.effects.rand(3, 5) * c.dpr,
            [12, 12, 16],
            0.9,
            4,
            true,
          );
          c.effects.addHole(b.x, b.y, c.effects.rand(2.5, 4) * c.dpr);
          c.effects.addSparks(b.x, b.y, 6, SPARK_FIRE);
          c.fx.addRipple(b.x, b.y, 3.5 * c.dpr);
          c.destroyAt(b.x, b.y, "shoot");
          bullets.splice(i, 1);
        }
      }
      if (!c.pointer.down) {
        fireCd = 0;
        return;
      }
      fireCd -= dt;
      while (fireCd <= 0) {
        fireCd += 0.07;
        // Finale-sandbox ballistics: 900 px/s rounds that live 140–300 px, so at
        // 60fps a tracer is on screen ~9–20 frames (visibly a bullet), not the
        // 3–6-frame blur a faster round left on the old idle-throttled loop.
        const speed = 900 * c.dpr;
        const dir = aimWithSpread(c, 0.12); // fly toward where you're aiming, ± spread
        const muzzle = tipPoint(c, reach); // rounds leave the muzzle, out ahead of the grip
        bullets.push({
          x: muzzle.x,
          y: muzzle.y,
          vx: dir.x * speed,
          vy: dir.y * speed,
          dist: 0,
          max: c.effects.rand(140, 300) * c.dpr,
        });
        c.audio.gun();
        recoil = 1;
      }
    },
    render(c) {
      if (!bullets.length) return;
      const ctx = c.ctx;
      const d = c.dpr;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = "rgba(255,230,150,0.9)";
      ctx.lineWidth = 2.5 * d;
      ctx.lineCap = "round";
      for (const b of bullets) {
        const inv = (14 * d) / (Math.hypot(b.vx, b.vy) || 1); // short trailing tracer
        ctx.beginPath();
        ctx.moveTo(b.x, b.y);
        ctx.lineTo(b.x - b.vx * inv, b.y - b.vy * inv);
        ctx.stroke();
      }
      ctx.restore();
    },
    drawTool(c, x, y) {
      drawGun(c.ctx, c.pointer, x, y, recoil, c.dpr);
    },
  };
}

// ─── Machine gun: muzzle out ahead, grip at the cursor, recoil kicks back ────
function drawGun(
  ctx: CanvasRenderingContext2D,
  aim: Aim,
  x: number,
  y: number,
  recoil: number,
  dpr = 1,
) {
  const d = dpr;
  const kick = recoil * 5 * d;
  ctx.save();
  spriteOrient(ctx, aim, x, y, reach, d);
  ctx.translate(-kick, 0); // recoil kicks back along -aim
  ctx.fillStyle = METAL_DARK;
  ctx.fillRect(-34 * d, -5 * d, 30 * d, 12 * d); // barrel
  ctx.fillStyle = METAL_MID;
  ctx.fillRect(-46 * d, -8 * d, 16 * d, 20 * d); // body
  ctx.fillStyle = METAL_DEEP;
  ctx.fillRect(-40 * d, 10 * d, 8 * d, 16 * d); // grip
  ctx.fillStyle = METAL_MID;
  ctx.fillRect(-30 * d, 12 * d, 14 * d, 6 * d); // mag
  ctx.restore();
  if (recoil > 0.4) {
    const muzzle = spriteTip(x, y, aim, reach, d);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = `rgba(255,220,140,${recoil})`;
    ctx.beginPath();
    ctx.arc(muzzle.x, muzzle.y, (6 + recoil * 8) * d, 0, TWO_PI);
    ctx.fill();
    ctx.restore();
  }
}
