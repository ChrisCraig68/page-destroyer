// Pure DOM builders for the fly-out menus. They take elements/data + callbacks and
// return wired DOM with no engine state, so engine.ts owns lifecycle/render while the
// menu markup + the staggered open animation live here. Styling comes from the
// injected overlay CSS (see overlayStyles.ts).

import type { MenuItem } from "./engine";

/** A fly-out menu button ("emoji name" split into a round icon + a hover label).
 *  Shared by the tools menu and the switch menu so they look identical. */
export function createToolButton(
  icon: string,
  name: string,
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "dd-tool";
  btn.title = name;
  const labelEl = document.createElement("span");
  labelEl.className = "dd-tool-label";
  labelEl.textContent = name;
  const iconEl = document.createElement("span");
  iconEl.className = "dd-tool-icon";
  iconEl.textContent = icon;
  btn.append(labelEl, iconEl); // label first so it animates out beside the icon
  return btn;
}

/** Lay out a fly-out's children into the staggered two-column grid that springs out of
 *  the FAB (bottom-right) on open: items nearest the FAB lead, the cascade rising up
 *  two columns. */
export function layoutFlyout(flyout: HTMLElement) {
  const items = Array.from(flyout.children) as HTMLElement[];
  const cols = 2;
  const rows = Math.ceil(items.length / cols);
  const cell = 50; // px — matches the finale sandbox's rack
  flyout.style.gridTemplateColumns = `repeat(${cols}, ${cell}px)`;
  flyout.style.gridTemplateRows = `repeat(${rows}, ${cell}px)`;
  items.forEach((el, idx) => {
    const order = items.length - 1 - idx; // 0 = last item, nearest the FAB
    const col = cols - (order % cols); // right column (nearest the FAB) fills first
    const row = rows - Math.floor(order / cols); // …then climb up, row by row
    el.style.setProperty("--i", String(order));
    el.style.setProperty("--fly-x", `${Math.max(0, cols - col) * cell}px`);
    el.style.setProperty("--fly-y", `${row === rows ? 14 : cell + 14}px`);
    el.style.setProperty("--label-shift", `${(col - 1) * cell}px`);
    el.style.gridColumn = String(col);
    el.style.gridRow = String(row);
  });
}

/** Build the second, bottom-left fly-out for the host's menuItems (the demo's page
 *  switcher), in the same style as the tools menu, and append it to the overlay. The
 *  collapsed FAB shows the active item's icon (e.g. the current demo page). */
export function buildSwitchMenu(
  overlay: HTMLElement | null,
  items: MenuItem[],
) {
  if (!items.length || !overlay) return;

  const bar = document.createElement("div");
  bar.className = "dd-toolbar dd-toolbar-alt";

  const fab = document.createElement("button");
  fab.type = "button";
  fab.className = "dd-fab";
  fab.title = "Switch demo";
  const fabLabel = document.createElement("span");
  fabLabel.className = "dd-fab-label";
  fabLabel.textContent = "Switch demo";
  const fabIcon = document.createElement("span");
  fabIcon.className = "dd-fab-icon";
  fabIcon.textContent = (items.find((i) => i.active) ?? items[0]).icon; // reflect the current item
  fab.append(fabLabel, fabIcon);

  const flyout = document.createElement("div");
  flyout.className = "dd-flyout";
  for (const item of items) {
    const btn = createToolButton(item.icon, item.label);
    if (item.active) btn.classList.add("dd-active");
    btn.addEventListener("click", () => item.onClick());
    flyout.appendChild(btn);
  }

  fab.addEventListener("click", () => bar.classList.toggle("dd-open"));
  bar.append(flyout, fab);
  overlay.appendChild(bar);

  const children = Array.from(flyout.children) as HTMLElement[];
  children.forEach((el, i) =>
    el.style.setProperty("--i", String(children.length - 1 - i)),
  );
}
