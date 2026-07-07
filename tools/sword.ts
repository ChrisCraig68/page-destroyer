import { createDragCutter, type Tool } from "./common";

const TWO_PI = Math.PI * 2;
const reach = 60;

// The bright motion arc trailing the blade fades over this long (seconds).
const TRAIL_LIFE = 0.2;

// ─── Sword: steel blade that slices where its tip is ──────────────────────────
export function createSword(): Tool {
  let slashCd = 0;
  // Recent blade-TIP positions (doc-space backing px) for the swoosh arc — a fading
  // motion-blur ribbon that sells the slash as a fast cut through the page.
  const trail: { x: number; y: number; age: number }[] = [];
  const drag = createDragCutter({
    reach,
    cutWidth: 5,
    ragged: false, // clean slice
    squashRadius: 9,
    // No sparks (no onStep): a clean steel slice shouldn't scatter little glowing
    // dots — it just sings on each cut.
    onCut: (c) => {
      if (slashCd <= 0) {
        c.audio.slash();
        slashCd = 0.16;
      }
    },
  });
  // The blade tip = the cut point: REACH ahead of the cursor along the drag angle.
  const pushTip = (c: { dpr: number }, x: number, y: number, angle: number) => {
    trail.push({
      x: x + Math.cos(angle) * reach * c.dpr,
      y: y + Math.sin(angle) * reach * c.dpr,
      age: 0,
    });
    if (trail.length > 48) trail.shift();
  };
  return {
    id: "sword",
    label: "🗡️ Sword",
    onUp: drag.onUp,
    onMove(c, x, y, down) {
      drag.onMove(c, x, y, down);
      if (down) pushTip(c, x, y, drag.getAngle()); // angle is current after the cut step
    },
    reset() {
      drag.reset();
      slashCd = 0;
      trail.length = 0;
    },
    onDown(c, x, y) {
      drag.onDown(c, x, y);
      pushTip(c, x, y, drag.getAngle());
      c.audio.slash();
      slashCd = 0.16;
    },
    update(_c, dt) {
      slashCd = Math.max(0, slashCd - dt);
      for (let i = trail.length - 1; i >= 0; i--) {
        trail[i].age += dt;
        if (trail[i].age >= TRAIL_LIFE) trail.splice(i, 1);
      }
    },
    // The swoosh: a tapered ribbon through the blade's recent tip path, brightest and
    // widest at the leading edge and fading back — a cool steel haze (reads on light
    // pages) under a bright white gleam (reads on dark pages).
    render(c) {
      if (trail.length < 2) return;
      const ctx = c.ctx;
      const d = c.dpr;
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (let i = 1; i < trail.length; i++) {
        const p0 = trail[i - 1];
        const p1 = trail[i];
        const a = 1 - p1.age / TRAIL_LIFE; // 1 = freshest, 0 = about to vanish
        if (a <= 0) continue;
        ctx.strokeStyle = `rgba(120,150,190,${0.16 * a})`;
        ctx.lineWidth = (11 * a + 2) * d;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
        ctx.strokeStyle = `rgba(245,250,255,${0.65 * a})`;
        ctx.lineWidth = (3 * a + 0.6) * d;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
      ctx.restore();
    },
    drawTool(c, x, y, swing) {
      drawSword(c.ctx, x, y, drag.getAngle(), swing, c.pointer.down, c.dpr);
    },
  };
}

// ─── Sword: steel blade slicing at its tip, tiny wrist flourish on swing ─────
// Oriented by the drag `angle`; `swing` adds a wrist flourish, `down` sinks the tip.
function drawSword(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  swing: number,
  down: boolean,
  dpr = 1,
) {
  const d = dpr;
  const a = angle + Math.sin(swing * Math.PI) * 0.15; // tiny wrist flourish on swing
  const blade = 60 * d;
  const halfW = 4 * d;
  const guardH = 15 * d;
  const grip = 18 * d;
  const tipX = down ? -10 * d : 0; // tip sinks into the slice while cutting
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  ctx.translate(reach * d, 0); // grip near the cursor; blade reaches out ahead
  ctx.beginPath();
  ctx.moveTo(tipX, 0);
  ctx.lineTo(-blade, -halfW);
  ctx.lineTo(-blade, halfW);
  ctx.closePath();
  ctx.fillStyle = "#d9dde3";
  ctx.fill();
  ctx.strokeStyle = "rgba(110,120,135,0.9)";
  ctx.lineWidth = Math.max(1, d);
  ctx.beginPath();
  ctx.moveTo(tipX, 0);
  ctx.lineTo(-blade, 0);
  ctx.stroke(); // fuller
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.beginPath();
  ctx.moveTo(tipX, 0);
  ctx.lineTo(-blade, -halfW);
  ctx.stroke(); // edge highlight
  if (down) {
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.beginPath();
    ctx.ellipse(tipX, 0, 4 * d, 6 * d, 0, 0, TWO_PI);
    ctx.fill();
  }
  ctx.fillStyle = "#caa23a";
  ctx.fillRect(-blade - 2 * d, -guardH, 4 * d, guardH * 2);
  ctx.fillStyle = "#5a3a22";
  ctx.fillRect(-blade - 2 * d - grip, -3 * d, grip, 6 * d);
  ctx.fillStyle = "#caa23a";
  ctx.beginPath();
  ctx.arc(-blade - 2 * d - grip, 0, 4 * d, 0, TWO_PI);
  ctx.fill();
  ctx.restore();
}
