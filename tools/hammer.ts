import { tipPoint as spriteTip, type Aim } from "../kit/aim";
import { SPARK_FIRE, tipPoint, type Tool } from "./common";

const TWO_PI = Math.PI * 2;
const reach = 46;

// ─── Hammer ───────────────────────────────────────────────────────────────────
export const hammer: Tool = {
  id: "hammer",
  label: "🔨 Hammer",
  onDown(c) {
    const tip = tipPoint(c, reach); // the head strikes ahead of the grip
    const d = c.dpr;
    // A hammer smash isn't a clean circle: punch a main crater, then knock a few
    // smaller chips out around it at random angles so the erased silhouette is
    // lumpy and different on every strike.
    const r = c.effects.rand(24, 40) * d;
    c.effects.addHole(tip.x, tip.y, r);
    const chips = 2 + Math.floor(Math.random() * 3); // 2–4 satellite chips
    for (let i = 0; i < chips; i++) {
      const a = c.effects.rand(0, Math.PI * 2);
      const dist = c.effects.rand(0.35, 0.7) * r; // overlap the main crater, stay within its reach
      c.effects.addHole(
        tip.x + Math.cos(a) * dist,
        tip.y + Math.sin(a) * dist,
        c.effects.rand(0.3, 0.5) * r,
      );
    }
    // Two crack webs from slightly offset origins read as a shatter, not a tidy starburst.
    c.effects.addCrack(tip.x, tip.y, r * 1.9);
    c.effects.addCrack(
      tip.x + c.effects.rand(-0.4, 0.4) * r,
      tip.y + c.effects.rand(-0.4, 0.4) * r,
      r * 1.2,
    );
    // The element under the hit is shattered into its own tiles by destroyAt below;
    // these are just a few extra impact crumbs (not a full burst of element copies).
    c.effects.addShards(c.source, tip.x, tip.y, r, 4);
    c.effects.addSparks(tip.x, tip.y, 10, SPARK_FIRE);
    c.colony.squashAt(c, tip.x, tip.y, r * 1.4);
    c.destroyAt(tip.x, tip.y, "smash");
    c.fx.addRipple(tip.x, tip.y, 9 * d); // sharp jolt + brief shake through the live page
    c.audio.hammer();
  },
  drawTool(c, x, y, swing) {
    drawHammer(c.ctx, c.pointer, x, y, swing, c.dpr);
  },
};

// ─── Hammer: pivots about the grip — raised at rest, strikes through aim ─────
function drawHammer(
  ctx: CanvasRenderingContext2D,
  aim: Aim,
  x: number,
  y: number,
  swing: number,
  dpr = 1,
) {
  const d = dpr;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(aim.aimY, aim.aimX));
  if (aim.aimX < 0) ctx.scale(1, -1);
  ctx.rotate(-0.5 + swing * 0.9); // pivot about the grip: raised at rest, strikes down through aim level
  ctx.fillStyle = "#8a5a2b";
  ctx.fillRect(0, -3 * d, (reach - 9) * d, 6 * d);
  ctx.fillStyle = "#6f4622";
  ctx.fillRect(0, -3 * d, (reach - 9) * d, 2 * d);
  const hx = reach * d;
  ctx.fillStyle = "#cfd5dc";
  ctx.fillRect(hx - 9 * d, -11 * d, 18 * d, 22 * d);
  ctx.fillStyle = "#aab2bb";
  ctx.fillRect(hx, -11 * d, 5 * d, 22 * d);
  ctx.fillStyle = "#8c949d";
  ctx.fillRect(hx - 9 * d, -11 * d, 4 * d, 22 * d);
  ctx.strokeStyle = "rgba(0,0,0,0.45)";
  ctx.lineWidth = d;
  ctx.strokeRect(hx - 9 * d, -11 * d, 18 * d, 22 * d);
  ctx.restore();
  const tip = spriteTip(x, y, aim, reach, d);
  ctx.save();
  ctx.fillStyle = "rgba(255,80,80,0.85)";
  ctx.beginPath();
  ctx.arc(tip.x, tip.y, 2 * d, 0, TWO_PI);
  ctx.fill();
  ctx.restore();
}
