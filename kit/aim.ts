// Framework-neutral aim math, shared by the engine's tools (tools/common.ts
// delegates its ToolContext-based helpers to these) and the vanilla arsenal
// (generated from this kit). `dpr` scales the reach into backing pixels; the
// arsenal passes 1, so every `* dpr` collapses to a no-op and the output matches
// its original hand-ported code exactly. No engine imports — keep it inlinable.

export interface Aim {
  aimX: number;
  aimY: number;
}

/** Orient the canvas so a sprite drawn from its grip (local origin) points toward
 * the aim direction, then slide forward by `reach` so the grip sits at (x, y) and
 * the sprite reaches out ahead of it. The caller owns ctx.save()/restore().
 * Aiming left mirrors vertically (scale Y) rather than flipping X, so it stays upright. */
export function orientToAim(
  ctx: CanvasRenderingContext2D,
  aim: Aim,
  x: number,
  y: number,
  reach = 0,
  dpr = 1,
) {
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(aim.aimY, aim.aimX));
  if (aim.aimX < 0) ctx.scale(1, -1);
  if (reach) ctx.translate(reach * dpr, 0);
}

/** The tool's working tip: `reach` CSS px out from the grip at (x, y) along the
 * aim direction. This is where a held tool actually bites. */
export function tipPoint(
  x: number,
  y: number,
  aim: Aim,
  reach: number,
  dpr = 1,
): { x: number; y: number } {
  return { x: x + aim.aimX * reach * dpr, y: y + aim.aimY * reach * dpr };
}

/** The aim unit vector rotated by a random ± spread, for projectile tools. `rand`
 * is injected so the engine and the arsenal can each supply their own PRNG. */
export function aimWithSpread(
  aim: Aim,
  spread: number,
  rand: (a: number, b: number) => number,
): { x: number; y: number } {
  const s = rand(-spread, spread);
  const cs = Math.cos(s);
  const sn = Math.sin(s);
  return { x: aim.aimX * cs - aim.aimY * sn, y: aim.aimX * sn + aim.aimY * cs };
}
