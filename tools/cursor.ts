import type { Tool } from "./common";

// ─── Cursor: a no-op "browse" mode — use the live page instead of destroying it ──
// Pure marker tool: the engine special-cases this id to show the real OS cursor and
// stop capturing pointer events (so clicks/scroll reach the page), while effects,
// debris, and the termite colony keep running. No handlers = no destruction.
export const cursor: Tool = {
  id: "cursor",
  label: "🖱️ Cursor",
};
