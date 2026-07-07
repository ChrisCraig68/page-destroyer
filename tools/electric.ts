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
  type ToolContext,
} from "./common";

const TWO_PI = Math.PI * 2;
const reach = 44;

// ─── Electric: arcs a bolt OUT from the muzzle to the first thing it hits ───────
// Like the gun/laser, the zap travels along the aim before it strikes: each frame it
// marches from the muzzle and electrifies the FIRST content it reaches (up to
// MAX_REACH), so the lightning lances across a gap to the text instead of only zapping
// point-blank. The strike goes through destroyAt("shock") → engine ignite, which is
// a TEMPORARY crackle (the finale sandbox's taser): the struck element tints cyan and
// rides arcs along its GLYPH OUTLINE (tickShock) until the bolt moves on, then it's
// restored untouched — shock never destroys. The fixed ignite-rate cooldown + hard
// per-frame cap bound the destroyAt RATE (zero-alloc + idempotent per strike).
export function createElectric(): Tool {
  const IGNITE_HZ = 10; // shocks/sec — frame-rate-independent
  const STEP = 20; // ray-march stride (CSS px) when seeking the first hit
  const MAX_REACH = 360; // how far the bolt travels looking for content (CSS px)
  let zapCd = 0;
  let pulse = 0; // free-running clock for the breathing coil glow (advances even while idle)
  let firstOfPress = true;
  // The current delivery bolt: muzzle (mx,my) → where it lands (x,y). `hit` is false
  // when it reached full length without touching content. Null while not firing.
  let arc: {
    mx: number;
    my: number;
    x: number;
    y: number;
    hit: boolean;
  } | null = null;

  // March from the muzzle along the aim and return the first point that hits content
  // (hit:true), else the full-reach endpoint (hit:false). All in canvas/doc space.
  const seek = (c: ToolContext) => {
    const d = c.dpr;
    const m = tipPoint(c, reach); // muzzle = the emitter prongs
    const ax = c.pointer.aimX;
    const ay = c.pointer.aimY;
    for (let dist = STEP * d; dist <= MAX_REACH * d; dist += STEP * d) {
      const x = m.x + ax * dist;
      const y = m.y + ay * dist;
      if (c.probeAt(x, y)) return { mx: m.x, my: m.y, x, y, hit: true };
    }
    return {
      mx: m.x,
      my: m.y,
      x: m.x + ax * MAX_REACH * d,
      y: m.y + ay * MAX_REACH * d,
      hit: false,
    };
  };

  // A jagged bolt between two points: builds the PATH only (perpendicular jitter
  // bounded so a long bolt still reads as tight lightning), so render() can stroke the
  // same jitter in layers (halo + glow + core) without rebuilding it.
  const bolt = (
    c: ToolContext,
    ax: number,
    ay: number,
    bx: number,
    by: number,
  ) => {
    const ctx = c.ctx;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const amp = Math.min(0.22 * len, 16 * c.dpr); // bounded so a long bolt doesn't flail
    const segs = Math.max(3, Math.round(len / (10 * c.dpr)));
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      const off = c.effects.rand(-1, 1) * amp;
      ctx.lineTo(ax + dx * t + nx * off, ay + dy * t + ny * off);
    }
    ctx.lineTo(bx, by);
  };

  return {
    id: "electric",
    label: "⚡ Electric",
    reset() {
      zapCd = 0;
      pulse = 0;
      firstOfPress = true;
      arc = null;
    },
    update(c, dt) {
      pulse += dt; // keep the emitter alive-looking whether or not we're firing
      if (!c.pointer.down) {
        c.audio.stopLoop("electric");
        zapCd = 0;
        firstOfPress = true;
        arc = null;
        return;
      }
      c.audio.startLoop("electric");
      const d = c.dpr;
      arc = seek(c); // where the bolt lands THIS frame (render strokes it live)
      // Throttle shocks to a fixed rate, with a hard per-frame cap so a dt spike can't
      // electrify a burst (the failure mode that OOM-crashed the old smash-based laser).
      zapCd -= dt;
      let carved = 0;
      while (zapCd <= 0 && carved < 3) {
        zapCd += 1 / IGNITE_HZ;
        carved++;
        c.effects.addArc(arc.mx, arc.my, arc.x, arc.y); // delivery bolt, left as a fading arc
        if (firstOfPress) {
          c.audio.zap();
          firstOfPress = false;
        }
        if (!arc.hit) continue; // bolt lanced into empty space — nothing to electrify
        c.destroyAt(arc.x, arc.y, "shock"); // electrify only — removal deferred + serialized
        c.colony.squashAt(c, arc.x, arc.y, 14 * d, [40, 60, 90]);
        c.effects.addSparks(arc.x, arc.y, 3, [125, 249, 255]);
        // Light spread: occasionally arc to a neighbour just off the contact point.
        if (Math.random() < 0.4) {
          const off =
            c.effects.rand(10, 24) * d * (Math.random() < 0.5 ? -1 : 1);
          c.destroyAt(
            arc.x - c.pointer.aimY * off,
            arc.y + c.pointer.aimX * off,
            "shock",
          );
        }
      }
    },
    render(c) {
      if (!c.pointer.down || !arc) return; // no residual beam after release / tool switch
      const ctx = c.ctx;
      const d = c.dpr;
      ctx.save();
      ctx.globalCompositeOperation = "lighter"; // additive so the bolts glow
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      // a couple of flickering bolts lancing from the muzzle to where it lands — each
      // path stroked in layers (halo + glow + core) instead of ctx.shadowBlur, which
      // blurs its whole bounds per call every frame the beam is live
      const n = 2 + ((Math.random() * 2) | 0);
      for (let i = 0; i < n; i++) {
        bolt(c, arc.mx, arc.my, arc.x, arc.y);
        ctx.strokeStyle = "rgba(120,225,255,0.16)";
        ctx.lineWidth = 6 * d;
        ctx.stroke();
        ctx.strokeStyle = "rgba(120,225,255,0.4)";
        ctx.lineWidth = 2.4 * d;
        ctx.stroke();
        ctx.strokeStyle = "rgba(225,252,255,0.9)";
        ctx.lineWidth = d;
        ctx.stroke();
      }
      // crackling glow where the bolt lands (only when it actually struck something)
      if (arc.hit) {
        ctx.fillStyle = "rgba(140,235,255,0.8)";
        ctx.beginPath();
        ctx.arc(arc.x, arc.y, 4 * d, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    },
    drawTool(c, x, y) {
      drawTaser(c.ctx, c.pointer, x, y, pulse, c.effects.rand, c.dpr);
    },
  };
}

// ─── Taser: emitter prongs at the tip, pistol body trailing to the grip ──────
// `pulse` drives the breathing coil glow; `rand` jitters the prong spark.
function drawTaser(
  ctx: CanvasRenderingContext2D,
  aim: Aim,
  x: number,
  y: number,
  pulse: number,
  rand: (a: number, b: number) => number,
  dpr = 1,
) {
  const d = dpr;
  const glow = 0.6 + 0.4 * Math.sin(pulse * 6); // 0.2…1 breathing energy pulse
  ctx.save();
  spriteOrient(ctx, aim, x, y, reach, d); // local origin = the emitter prongs (tip); body trails to the grip
  ctx.fillStyle = METAL_DEEP;
  ctx.fillRect(-40 * d, 6 * d, 9 * d, 18 * d);
  ctx.fillStyle = METAL_DARK;
  ctx.fillRect(-44 * d, -9 * d, 22 * d, 17 * d);
  ctx.fillStyle = METAL_MID;
  ctx.fillRect(-24 * d, -3 * d, 24 * d, 6 * d);
  ctx.fillStyle = `rgba(90,210,255,${0.45 + 0.35 * glow})`;
  ctx.fillRect(-42 * d, -13 * d, 14 * d, 5 * d);
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = `rgba(120,230,255,${0.22 * glow})`;
  ctx.fillRect(-45 * d, -16 * d, 19 * d, 10 * d);
  ctx.globalCompositeOperation = "source-over";
  ctx.strokeStyle = METAL_MID;
  ctx.lineWidth = 2 * d;
  ctx.beginPath();
  ctx.moveTo(-6 * d, -5 * d);
  ctx.lineTo(2 * d, -5 * d);
  ctx.moveTo(-6 * d, 5 * d);
  ctx.lineTo(2 * d, 5 * d);
  ctx.stroke();
  ctx.globalCompositeOperation = "lighter";
  ctx.strokeStyle = `rgba(150,240,255,${0.6 + 0.4 * glow})`;
  ctx.lineWidth = 1.4 * d;
  ctx.beginPath();
  ctx.moveTo(2 * d, -5 * d);
  ctx.lineTo(2 * d + rand(-2, 2) * d, 0);
  ctx.lineTo(2 * d, 5 * d);
  ctx.stroke();
  ctx.restore();
  const tip = spriteTip(x, y, aim, reach, d);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = `rgba(120,230,255,${0.35 + 0.3 * glow})`;
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, (3.5 + 2 * glow) * d, 0, TWO_PI);
  ctx.fill();
  ctx.restore();
}
