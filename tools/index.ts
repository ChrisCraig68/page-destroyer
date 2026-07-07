// Barrel for the tool kit: assembles every tool into the ordered list the engine
// renders, and re-exports the shared Tool/ToolContext contract the engine and colony
// depend on. createTools() stays the single entry point so consumers still import only
// "desktop-destroyer" (the zero-dependency drop-in core).

export type { Tool, ToolContext } from "./common";
import type { Tool } from "./common";
import { hammer } from "./hammer";
import { createMachineGun } from "./gun";
import { createFlamethrower } from "./flamethrower";
import { createChainsaw } from "./chainsaw";
import { createSword } from "./sword";
import { createDrill } from "./drill";
import { createFirework } from "./firework";
import { createLaser } from "./laser";
import { createElectric } from "./electric";
import { createVacuum } from "./vacuum";
import { createWasher } from "./washer";
import { createSpray } from "./spray";
import { termites } from "./termites";
import { cursor } from "./cursor";

export function createTools(): Tool[] {
  return [
    hammer,
    createMachineGun(),
    createFlamethrower(),
    createChainsaw(),
    createSword(),
    createDrill(),
    createFirework(),
    createLaser(),
    createElectric(),
    createVacuum(),
    createWasher(),
    createSpray(),
    termites,
    cursor,
  ];
}
