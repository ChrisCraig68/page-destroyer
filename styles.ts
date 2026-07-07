// The engine's overlay / menu / canvas styles, injected once as a <style> tag.
// Ported from the desktop-destroyer game (core/src/overlayStyles.ts), trimmed to
// the single HTML-in-Canvas render path this engine keeps: no GL canvas, no
// overlay-mode (transparent effects layer) rules, no snapshot chip.

const STYLE_ID = "dd-styles";
const OVERLAY_CSS = `
/* Design tokens, scoped to both injected trees (the overlay and the
   unsupported-browser gate) so every descendant inherits them. The accent is
   the site pink — the same active colour the finale sandbox's rack uses. */
:where(.dd-overlay, .dd-fallback) {
  --dd-accent: #f5a0ae;
  --dd-spring: cubic-bezier(0.34,1.3,0.64,1);
}
.dd-overlay { position: fixed; inset: 0; z-index: 2147483647; overflow: auto; pointer-events: none; }
/* Viewport-pinned, position: fixed, and a DIRECT CHILD OF <body> — deliberately NOT
   inside .dd-overlay. An experimental paint-contained layoutsubtree canvas nested inside
   the fixed, overflow:auto overlay never gets its subtree painted (the HTML-in-Canvas
   containment breaks in that scroll-container context), so the whole page renders blank
   (white) while the live DOM stays laid out and destroyable. The engine appends the canvas
   to <body> instead and uses z-index for stacking: 2147483646 here, one below the overlay
   (2147483647), so the page is covered but the overlay's toolbar stays on top. Scrolling is
   unaffected — it's redrawing the visible band each frame (off = overlay.scrollTop * dpr),
   not the browser moving the canvas; the overlay's spacer still carries the scroll range. */
.dd-canvas { display: block; position: fixed; top: 0; left: 0; width: 100%; height: 100vh;
  z-index: 2147483646; overflow: hidden; pointer-events: auto; cursor: none; touch-action: none; }
/* The stage inside the canvas is live DOM, so dragging a tool across it would
   select page text. Suppress selection on the whole rendered subtree while playing. */
.dd-canvas, .dd-canvas * { user-select: none !important; -webkit-user-select: none !important; }
/* Browse mode (the 🖱️ Cursor tool): show the real cursor and re-enable selection so
   the live page is usable; the pointer handlers no-op so events reach the page. */
.dd-canvas.dd-browse { cursor: auto; touch-action: auto; }
.dd-canvas.dd-browse, .dd-canvas.dd-browse * { user-select: auto !important; -webkit-user-select: auto !important; }
.dd-spacer { width: 1px; flex: none; pointer-events: none; }
.dd-canvas > * { width: 100% !important; max-width: none !important; margin: 0 !important; box-sizing: border-box; }
/* The toolbar box is tall (it reserves space for the collapsed items), so it only
   captures the larger cursor area while the fly-out is open. Sizing/animation
   mirrors the finale sandbox's rack exactly (see the post's styles.css). */
.dd-toolbar { position: fixed; right: 16px; bottom: 16px; z-index: 1; pointer-events: none;
  display: flex; flex-direction: column; align-items: flex-end; gap: 10px;
  font-family: ui-sans-serif, system-ui, sans-serif; }
.dd-toolbar.dd-open { pointer-events: auto; cursor: pointer; }

/* Floating CTA — toggles the fly-out, shows the active tool, labels itself on hover. */
.dd-fab { position: relative; width: 52px; height: 52px; border-radius: 20px; pointer-events: auto;
  background: #ffffff; border: 1px solid rgba(0,0,0,0.14); color: #0f0f0f;
  font-size: 24px; line-height: 1; cursor: pointer; display: grid; place-items: center;
  box-shadow: 0 8px 30px rgba(0,0,0,0.5);
  transition: transform .42s var(--dd-spring), box-shadow .25s ease; }
.dd-fab:hover { transform: scale(1.08); }
.dd-fab:active { transform: scale(0.92); }
.dd-toolbar.dd-open .dd-fab { box-shadow: 0 8px 30px rgba(0,0,0,0.5), 0 0 0 2px var(--dd-accent); }
.dd-fab-icon { display: block; }
/* The CTA's own label — only while the menu is collapsed (open = tools speak for themselves). */
.dd-fab-label { position: absolute; top: 50%; right: calc(100% + 12px);
  transform: translateY(-50%) translateX(10px); opacity: 0; pointer-events: none; white-space: nowrap;
  padding: 6px 10px; border-radius: 8px; font-size: 12px; font-weight: 600;
  color: #e8ecf3; background: rgba(10,12,18,0.86); border: 1px solid rgba(255,255,255,0.18);
  transition: opacity .2s ease, transform .35s var(--dd-spring); }
.dd-toolbar:not(.dd-open) .dd-fab:hover .dd-fab-label { opacity: 1; transform: translateY(-50%) translateX(0); }

/* The fly-out reserves layout space but never blocks the canvas; only the actual
   tool buttons (when open) opt back into pointer events. Item spacing lives in the
   buttons' vertical padding (not a flex gap) so the hover hit-areas are contiguous
   — moving between items is a clean handoff with no dead gap to flicker through. */
.dd-flyout { display: grid; grid-template-rows: repeat(2, 50px); grid-template-columns: repeat(1, 50px);
  grid-auto-flow: column; justify-items: end; align-items: end; gap: 0; padding: 14px 0 2px 14px;
  pointer-events: auto; }
.dd-toolbar:not(.dd-open) .dd-flyout { pointer-events: none; }

/* Each item springs out of the FAB on open (staggered by --i) and snaps back on close. */
.dd-tool { position: relative; display: flex; align-items: center; justify-content: flex-end;
  background: none; border: none; padding: 4px 0; cursor: pointer; font: inherit;
  transform-origin: bottom right; opacity: 0; transform: translate(var(--fly-x, 0), var(--fly-y, 14px)) scale(0.58);
  pointer-events: none; transition: opacity .12s ease-in, transform .18s ease-in; transition-delay: calc(var(--i, 0) * 24ms); }
.dd-toolbar.dd-open .dd-tool { opacity: 1; transform: translateY(0) scale(1); pointer-events: auto;
  transition: opacity .16s ease, transform .3s var(--dd-spring);
  transition-delay: calc(var(--i, 0) * 18ms); }
.dd-tool-icon { flex: none; width: 42px; height: 42px; margin-right: 4px; border-radius: 50%;
  background: #ffffff; border: 1px solid rgba(0,0,0,0.14); color: #0f0f0f;
  font-size: 19px; line-height: 1; display: grid; place-items: center;
  box-shadow: 0 4px 16px rgba(0,0,0,0.28);
  transition: transform .15s ease, background .15s ease, border-color .15s ease,
    border-radius .28s var(--dd-spring) calc(var(--i, 0) * 18ms); }
.dd-toolbar.dd-open .dd-tool-icon { border-radius: 16px; }
.dd-tool:hover .dd-tool-icon { transform: scale(1.1); }
.dd-tool:active .dd-tool-icon { transform: scale(0.92); }
.dd-tool.dd-active .dd-tool-icon { background: var(--dd-accent); border-color: var(--dd-accent); }
/* Label floats to the left of the icon (absolute → no reflow, never a hover target),
   so revealing it can't shift layout or steal the hover from the icon it belongs to. */
.dd-tool-label { position: absolute; top: 50%; right: calc(100% + 8px + var(--label-shift, 0px));
  transform: translateY(-50%) translateX(8px); opacity: 0; pointer-events: none; white-space: nowrap;
  padding: 6px 10px; border-radius: 8px; font-size: 12px; font-weight: 600;
  color: #e8ecf3; background: rgba(10,12,18,0.86); border: 1px solid rgba(255,255,255,0.18);
  transition: opacity .16s ease, transform .24s var(--dd-spring); }
.dd-tool:hover .dd-tool-label { opacity: 1; transform: translateY(-50%) translateX(0); }
/* A SECOND menu (host menuItems, e.g. the demo page switcher): same style as the tools
   menu but anchored bottom-LEFT, with the FAB + item labels sliding out to the RIGHT. */
.dd-toolbar-alt { right: auto; left: 20px; align-items: flex-start; }
/* Mirror the tools menu's centering: the tools icon right-aligns to the FAB and its 4px
   margin centers the 48px icon on the 56px FAB. Here we left-align to the FAB instead
   (justify-items: start + no left padding), so the icon's margin-left: 4px centers it too. */
.dd-toolbar-alt .dd-flyout { align-items: flex-start; justify-items: start; padding-left: 0; }
.dd-toolbar-alt .dd-tool { justify-content: flex-start; transform-origin: bottom left; }
.dd-toolbar-alt .dd-tool-icon { margin-right: 0; margin-left: 4px; }
.dd-toolbar-alt .dd-tool-label { right: auto; left: calc(100% + 8px); transform: translateY(-50%) translateX(-8px); }
.dd-toolbar-alt .dd-tool:hover .dd-tool-label { transform: translateY(-50%) translateX(0); }
.dd-toolbar-alt .dd-fab-label { right: auto; left: calc(100% + 14px); transform: translateY(-50%) translateX(-10px); }
.dd-toolbar-alt:not(.dd-open) .dd-fab:hover .dd-fab-label { transform: translateY(-50%) translateX(0); }
@media (prefers-reduced-motion: reduce) {
  .dd-overlay *, .dd-overlay *::before, .dd-overlay *::after {
    transition-duration: 0.01ms !important; transition-delay: 0s !important; }
}
/* Full-screen message box: the "HTML-in-Canvas isn't enabled" gate. Dismissing
   it leaves the plain, playable-nowhere page behind. */
.dd-fallback { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center;
  background: rgba(6,8,12,0.94); color: #e8ecf3; font-family: ui-sans-serif, system-ui, sans-serif;
  padding: 24px; text-align: center; pointer-events: auto; }
.dd-fallback .dd-box { max-width: 520px; line-height: 1.6; }
.dd-fallback h2 { margin: 0 0 12px; }
.dd-fallback code { background: #11151f; padding: 2px 6px; border-radius: 6px; font-size: 13px;
  user-select: all; -webkit-user-select: all; }
.dd-fallback button { margin-top: 20px; background: var(--dd-accent); color: #06101f; border: none;
  border-radius: 10px; padding: 10px 18px; font: inherit; font-weight: 700; cursor: pointer; }
`;

/** Inject the engine's overlay stylesheet once (id-guarded). */
export function injectOverlayStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = OVERLAY_CSS;
  document.head.appendChild(style);
}
