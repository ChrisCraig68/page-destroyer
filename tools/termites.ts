import type { Tool } from "./common";

// ─── Termites ─────────────────────────────────────────────────────────────────
export const termites: Tool = {
  id: "ants",
  label: "🐜 Termites",
  onDown(c, x, y) {
    c.colony.spawn(c, x, y, 1); // one termite per drop; the colony caps the total
  },
};
