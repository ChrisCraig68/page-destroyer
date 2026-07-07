# page-destroyer

The HTML-in-Canvas **page destroyer** engine. Mount `PageDestroyer` on any DOM
element and it wraps that element in a `<canvas layoutsubtree>`, redraws it live
every paint, and hands you a rack of weapons — hammer, machine gun, drill,
chainsaw, sword, flamethrower, laser, firework, taser, vacuum, washer, spray,
plus a termite colony — that shatter, burn, cut, electrify and hoover up the
**real** page while it stays fully interactive.

Framework-neutral TypeScript, zero runtime dependencies.

## Use

```ts
import { PageDestroyer } from "./engine";

new PageDestroyer({
  stageEl: document.getElementById("stage")!,
  debrisPile: true,
}).start();
```

Everything inside `stageEl` stays real, clickable DOM — wrecked or not. Needs
Chromium's experimental HTML-in-Canvas API
(`chrome://flags/#canvas-draw-element`).

## Adding a weapon

Each weapon is one self-contained module in [`tools/`](./tools) — its id, label,
reach, sprite (`drawTool`) and behaviour. Add a file there and one line in
[`tools/index.ts`](./tools/index.ts) and it appears in the rack everywhere the
engine runs. Cross-weapon helpers (aim math, palette) live in [`kit/`](./kit).

## Where it runs

Extracted from [chris-craig.dev](https://github.com/ChrisCraig68/chris-craig.dev),
where it powers the demos in the "HTML in a Canvas" post and is consumed as a git
submodule at `lib/destroyer/`.
