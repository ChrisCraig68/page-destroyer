import { orientToAim as spriteOrient, type Aim } from "../kit/aim";
import { METAL_DARK, METAL_MID, tipPoint, type Tool } from "./common";

const reach = 56;

// ─── Drill: bore round holes at a point while held ────────────────────────────
export function createDrill(): Tool {
  let spin = 0;
  let boreCd = 0;
  return {
    id: "drill",
    label: "🪛 Drill",
    reset() {
      spin = 0;
      boreCd = 0;
    },
    update(c, dt) {
      spin += dt * 30;
      if (!c.pointer.down) {
        c.audio.stopLoop("drill");
        boreCd = 0;
        return;
      }
      c.audio.startLoop("drill");
      const tip = tipPoint(c, reach); // the bit bores out ahead of the grip
      const x = tip.x;
      const y = tip.y;
      boreCd -= dt;
      while (boreCd <= 0) {
        boreCd += 0.05;
        c.effects.addHole(
          x + c.effects.rand(-3, 3) * c.dpr,
          y + c.effects.rand(-3, 3) * c.dpr,
          c.effects.rand(4, 7) * c.dpr,
        );
        c.effects.addShards(c.source, x, y, 6 * c.dpr, 1, 5, 11); // swarf of real content
        c.effects.addSparks(x, y, 3, [205, 205, 215]); // metal shavings
        c.colony.squashAt(c, x, y, 10 * c.dpr);
        c.destroyAt(x, y, "smash");
      }
    },
    drawTool(c, x, y) {
      drawDrill(c.ctx, c.pointer, x, y, spin, c.dpr);
    },
  };
}

// ─── Drill: bit boring out ahead, spinning helical flutes ────────────────────
function drawDrill(
  ctx: CanvasRenderingContext2D,
  aim: Aim,
  x: number,
  y: number,
  spin: number,
  dpr = 1,
) {
  const d = dpr;
  ctx.save();
  spriteOrient(ctx, aim, x, y, reach, d);
  ctx.fillStyle = "#b8bcc4";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-26 * d, -4 * d);
  ctx.lineTo(-26 * d, 4 * d);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(95,99,105,0.85)";
  ctx.lineWidth = Math.max(1, d);
  const phase = Math.sin(spin) * 2 * d;
  for (let i = 1; i <= 4; i++) {
    const bx = -i * 6 * d;
    ctx.beginPath();
    ctx.moveTo(bx, -4 * d + phase);
    ctx.lineTo(bx - 3 * d, 4 * d - phase);
    ctx.stroke();
  }
  ctx.fillStyle = METAL_MID;
  ctx.fillRect(-40 * d, -9 * d, 16 * d, 18 * d);
  ctx.fillStyle = "#e0b020";
  ctx.fillRect(-66 * d, -11 * d, 28 * d, 22 * d);
  ctx.fillStyle = METAL_DARK;
  ctx.fillRect(-58 * d, 11 * d, 10 * d, 18 * d);
  ctx.restore();
}
