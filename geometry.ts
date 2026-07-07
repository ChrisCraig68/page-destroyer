// Pure geometry helpers shared across the engine, colony, and effects. No deps,
// no DOM — kept separate so both effects.ts and colony.ts can use it without
// importing each other (which would create a cycle).

/** Squared distance from point (px,py) to the segment (x0,y0)->(x1,y1). */
export function distToSegSq(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return (px - x0) ** 2 + (py - y0) ** 2;
  let t = ((px - x0) * dx + (py - y0) * dy) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = x0 + t * dx;
  const cy = y0 + t * dy;
  return (px - cx) ** 2 + (py - cy) ** 2;
}
