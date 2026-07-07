import { orientToAim as spriteOrient, type Aim } from "../kit/aim";
import { METAL_DARK, METAL_MID, type Tool } from "./common";

const TWO_PI = Math.PI * 2;

// ─── Vacuum: hoover up the page — sucks nearby content & debris into the nozzle ──
// Held to run. Destruction goes through a rate-throttled "smash" (drill-class: a
// fixed cooldown + a hard per-frame cap, so we bound the destroyAt RATE — not just
// the effect arrays — which is the discipline that keeps a point-destroyer from the
// synchronous shard-allocation spikes that OOM-crashed earlier sweeping tools). Each
// tick tears the content at the nozzle into shards; effects.vacuum() then drags every
// nearby shard — those, plus any debris other tools left lying around — into the mouth
// and deletes it on contact, so the page is sucked clean with nothing left behind.
export function createVacuum(): Tool {
  const SUCK_HZ = 16; // destroy ticks/sec at the nozzle (frame-rate-independent)
  let cd = 0;
  let swirl = 0; // animates the intake streaks
  return {
    id: "vacuum",
    label: "🧹 Vacuum",
    reset() {
      cd = 0;
      swirl = 0;
    },
    update(c, dt) {
      swirl += dt;
      if (!c.pointer.down) {
        c.audio.stopLoop("vacuum");
        cd = 0;
        return;
      }
      c.audio.startLoop("vacuum");
      const d = c.dpr;
      const mx = c.pointer.x; // the intake mouth sits AT the cursor
      const my = c.pointer.y;
      // Drag in nearby debris every frame (cheap; no allocation) and eat what reaches
      // the mouth. Reach (radius/eat) is dpr-scaled so it's a fixed on-screen distance,
      // but the pull STRENGTH is raw (not *d) to match the un-dpr-scaled GRAVITY (and raw
      // shard velocities) in effects.update — so peak pull (4200) always beats gravity
      // (1700) and lifts debris up into the mouth at every dpr (incl. the 0.5 floor). It
      // still fades to zero at the rim, so only what's close gets taken. Wide reach +
      // strong pull = a hungry hoover that drags debris in from well across the page.
      c.effects.vacuum(mx, my, 300 * d, 4200, 26 * d, dt);
      // Tear the content at the mouth into shards — rate-throttled, hard-capped per
      // frame so a dt spike can't carve a burst. vacuum() above then pulls the pieces in.
      cd -= dt;
      let carved = 0;
      while (cd <= 0 && carved < 3) {
        cd += 1 / SUCK_HZ;
        carved++;
        c.colony.squashAt(c, mx, my, 16 * d);
        c.destroyAt(mx, my, "smash");
      }
    },
    render(c) {
      if (!c.pointer.down) return; // intake streaks only while sucking
      const ctx = c.ctx;
      const d = c.dpr;
      const mx = c.pointer.x; // streaks converge on the mouth, AT the cursor
      const my = c.pointer.y;
      const R = 230 * d;
      ctx.save();
      ctx.strokeStyle = "rgba(190,205,225,0.6)";
      ctx.lineWidth = Math.max(1, d);
      // A ring of short dashes converging on the mouth, each travelling rim → mouth.
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const t0 = (swirl * 0.5 + i / 7) % 1; // 0 (rim) → 1 (mouth)
        const r1 = R * (1 - t0);
        const r0 = Math.min(R, r1 + 20 * d);
        ctx.globalAlpha = 0.15 + 0.5 * t0; // brighter as it nears the mouth
        ctx.beginPath();
        ctx.moveTo(mx + Math.cos(a) * r0, my + Math.sin(a) * r0);
        ctx.lineTo(mx + Math.cos(a) * r1, my + Math.sin(a) * r1);
        ctx.stroke();
      }
      ctx.restore();
    },
    drawTool(c, x, y) {
      drawVacuum(c.ctx, c.pointer, x, y, c.dpr);
    },
  };
}

// ─── Vacuum: flared nozzle with its intake mouth AT the cursor ───────────────
function drawVacuum(
  ctx: CanvasRenderingContext2D,
  aim: Aim,
  x: number,
  y: number,
  dpr = 1,
) {
  const d = dpr;
  ctx.save();
  spriteOrient(ctx, aim, x, y, 0, d); // local origin = the intake mouth, AT the cursor
  ctx.fillStyle = METAL_MID;
  ctx.beginPath();
  ctx.moveTo(0, -11 * d); // wide mouth lip — at the cursor
  ctx.lineTo(0, 11 * d);
  ctx.lineTo(-16 * d, 5 * d); // narrows to the neck
  ctx.lineTo(-16 * d, -5 * d);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = METAL_DARK;
  ctx.fillRect(-34 * d, -5 * d, 18 * d, 10 * d); // hose neck
  ctx.fillStyle = METAL_MID;
  ctx.fillRect(-44 * d, -8 * d, 12 * d, 16 * d); // motor body at the grip
  ctx.restore();
  const ang = Math.atan2(aim.aimY, aim.aimX);
  ctx.save();
  ctx.fillStyle = "rgba(18,22,28,0.4)";
  ctx.beginPath();
  ctx.ellipse(x, y, 4 * d, 10 * d, ang, 0, TWO_PI);
  ctx.fill();
  ctx.restore();
}
