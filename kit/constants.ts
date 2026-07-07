// Shared weapon/effect palette — the cross-weapon colour + math constants the
// engine's weapon modules use (lib/destroyer/tools/*, via tools/common.ts).
// Framework-neutral and dependency-free; nothing here imports from the engine.

export type RGB = [number, number, number];

export const TAU = Math.PI * 2;

export const SPARK_FIRE: RGB = [255, 210, 120];
export const SAWDUST: RGB = [200, 170, 120];

// Neutral gunmetal palette. The old greys were blue-tinted and dark, so the
// sprites vanished against dark-mode pages — these are lifted to mid-tone and
// hue-neutral so they read on both light and dark backgrounds.
export const METAL_MID = "#5e6268";
export const METAL_DARK = "#494d52";
export const METAL_DEEP = "#34373b";
