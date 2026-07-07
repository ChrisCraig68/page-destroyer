// Ambient typings for the slice of the experimental WICG "HTML in Canvas" API
// the destroyer engine uses (Chromium-only, behind
// chrome://flags/#canvas-draw-element as of 2026). Not in the standard TS DOM
// lib yet. The demos' own lib/html-in-canvas.ts keeps its narrow, non-global
// helper types; this global augmentation only serves lib/destroyer/*.
export {};

declare global {
  interface CanvasRenderingContext2D {
    /**
     * Draws a live, still-interactive DOM element (must be a direct child of a
     * <canvas layoutsubtree>) into the canvas and returns a transform that
     * aligns the element's hit-test box with the drawn pixels.
     */
    drawElementImage(
      element: Element,
      dx: number,
      dy: number,
      dWidth?: number,
      dHeight?: number,
    ): DOMMatrix;
  }

  interface HTMLCanvasElement {
    /** Requests a paint; fires the `onpaint` handler on the next frame. The
     *  event only fires when the canvas subtree is actually dirty. */
    requestPaint(): void;
    onpaint: ((this: HTMLCanvasElement, ev: Event) => unknown) | null;
  }
}
