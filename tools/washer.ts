import { type Aim } from "../kit/aim";
import { METAL_DARK, type Tool } from "./common";

const TWO_PI = Math.PI * 2;

// ─── Washer: restore — wipe away holes and decals ─────────────────────────────
export function createWasher(): Tool {
  return {
    id: "washer",
    label: "🧽 Washer",
    update(c) {
      if (!c.pointer.down) {
        c.audio.stopLoop("spray");
        return;
      }
      c.audio.startLoop("spray");
      const r = 32 * c.dpr;
      c.effects.clearAt(c.pointer.x, c.pointer.y, r);
      if (Math.random() < 0.6) {
        c.effects.addSparks(
          c.pointer.x + c.effects.rand(-r * 0.6, r * 0.6),
          c.pointer.y + c.effects.rand(-r * 0.6, r * 0.6),
          2,
          [210, 235, 255],
        );
      }
    },
    drawTool(c, x, y) {
      drawWasher(c.ctx, c.pointer, x, y, c.dpr);
    },
  };
}

// ─── Washer: restore — the spray bottle that wipes damage away ───────────────
function drawWasher(
  ctx: CanvasRenderingContext2D,
  aim: Aim,
  x: number,
  y: number,
  dpr = 1,
) {
  const d = dpr;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(aim.aimX < 0 ? -1 : 1, 1); // face the aim side (stay upright)
  ctx.fillStyle = "#2f6fed";
  ctx.fillRect(-2 * d, -10 * d, 16 * d, 22 * d); // bottle
  ctx.fillStyle = "#1f4fb0";
  ctx.fillRect(-2 * d, -10 * d, 16 * d, 6 * d); // label
  ctx.fillStyle = METAL_DARK;
  ctx.fillRect(-10 * d, -16 * d, 12 * d, 8 * d); // trigger head
  ctx.fillRect(-12 * d, -14 * d, 4 * d, 10 * d); // nozzle
  ctx.restore();
  ctx.save();
  ctx.fillStyle = "rgba(180,220,255,0.5)";
  ctx.beginPath();
  ctx.arc(x, y, 6 * d, 0, TWO_PI);
  ctx.fill();
  ctx.restore();
}
