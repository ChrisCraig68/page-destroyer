import {
  createDragCutter,
  METAL_DARK,
  METAL_MID,
  SAWDUST,
  type Tool,
} from "./common";

const TWO_PI = Math.PI * 2;
const reach = 64;

// ─── Chainsaw ─────────────────────────────────────────────────────────────────
export function createChainsaw(): Tool {
  let chain = 0;
  const drag = createDragCutter({
    reach,
    cutWidth: 15,
    ragged: true, // ragged kerf
    squashRadius: 11,
    onStep: (c, px, py, step) => {
      if (step % 2 === 0) c.effects.addSparks(px, py, 3, SAWDUST);
    },
  });
  return {
    id: "chainsaw",
    label: "🪚 Chainsaw",
    onDown: drag.onDown,
    onUp: drag.onUp,
    onMove: drag.onMove,
    reset() {
      drag.reset();
      chain = 0;
    },
    update(c, dt) {
      chain += dt * 40;
      if (c.pointer.down) c.audio.startLoop("chainsaw");
      else c.audio.stopLoop("chainsaw");
    },
    drawTool(c, x, y) {
      drawChainsaw(c.ctx, x, y, drag.getAngle(), chain, c.pointer.down, c.dpr);
    },
  };
}

// ─── Chainsaw: bar reaching out ahead, animated teeth, tip buried while cutting ─
// Oriented by the drag `angle` (not aim); `chain` animates the teeth.
function drawChainsaw(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  chain: number,
  down: boolean,
  dpr = 1,
) {
  const d = dpr;
  const barLen = 64 * d;
  const barH = 10 * d;
  const embed = down ? 20 * d : 0; // bury the tip in the kerf while cutting
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.translate(reach * d, 0); // grip near the cursor; bar reaches out ahead
  ctx.fillStyle = "#c9ccd2";
  ctx.fillRect(-barLen, -barH / 2, barLen - embed, barH);
  if (embed === 0) {
    ctx.beginPath();
    ctx.arc(0, 0, barH / 2, 0, TWO_PI);
    ctx.fill();
  }
  ctx.fillStyle = METAL_MID;
  const spacing = 8 * d;
  const off = (chain * spacing) % spacing;
  for (let bx = -barLen + off; bx < -embed; bx += spacing) {
    ctx.fillRect(bx, -barH / 2 - 2 * d, 3 * d, 2 * d);
    ctx.fillRect(bx, barH / 2, 3 * d, 2 * d);
  }
  if (embed > 0) {
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.beginPath();
    ctx.ellipse(-embed, 0, barH * 0.7, barH * 0.95, 0, 0, TWO_PI);
    ctx.fill();
  }
  ctx.fillStyle = "#e26a1a";
  ctx.fillRect(-barLen - 30 * d, -14 * d, 32 * d, 28 * d);
  ctx.fillStyle = METAL_DARK;
  ctx.fillRect(-barLen - 28 * d, 8 * d, 20 * d, 12 * d);
  ctx.restore();
}
