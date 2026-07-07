// Live-DOM helpers for semantic destruction. The ants eat real words first
// (each wrapped in a <span class="dd-word">), then once a wrapper has nothing
// renderable left, it gets removed outright.

const SKIP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEXTAREA",
  "OPTION",
  "SELECT",
  "TITLE",
]);
const HTML_NS = "http://www.w3.org/1999/xhtml";
// Cap how many words we wrap so a huge page (the extension on a long feed) can't
// freeze the tab inserting tens of thousands of spans. Past this, text stays
// unwrapped — still destroyable as elements, just not chewed letter-by-letter.
export const MAX_WORDS = 5000;

/**
 * Wrap every word in the stage's text nodes in <span class="dd-word"> so the
 * ants can remove them one at a time. Whitespace is preserved as plain text
 * nodes. Idempotent-ish: already-wrapped words are skipped, so re-running after
 * the host lazy-loads content wraps only the new text. Returns the list of word
 * spans created THIS call, capped at `max` (rescans pass their remaining budget).
 */
export function prepareWords(
  stage: HTMLElement,
  max = MAX_WORDS,
): HTMLElement[] {
  const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || SKIP_TAGS.has(parent.tagName))
        return NodeFilter.FILTER_REJECT;
      // On a whole-page stage (the extension) the walker reaches text the demo
      // never had. Skip non-HTML namespaces (an SVG/MathML <text> can't hold an
      // HTML <span>) and contenteditable / raw-text controls — wrapping there
      // would corrupt form values, charts and rich-text editors on launch.
      if (parent.namespaceURI !== HTML_NS) return NodeFilter.FILTER_REJECT;
      if (parent.isContentEditable) return NodeFilter.FILTER_REJECT;
      if (parent.classList.contains("dd-word")) return NodeFilter.FILTER_REJECT;
      // Opt-out for host-updated text (live clocks/counters): wrapping would
      // detach the framework's text node, so its updates stop painting. Skipped
      // subtrees stay destroyable as whole elements — just not letter-chewable.
      if (parent.closest("[data-dd-dynamic]")) return NodeFilter.FILTER_REJECT;
      if (!node.nodeValue || !node.nodeValue.trim())
        return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const textNodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    textNodes.push(n as Text);
  }

  const words: HTMLElement[] = [];
  for (const textNode of textNodes) {
    if (words.length >= max) break;
    const parts = (textNode.nodeValue ?? "").split(/(\s+)/);
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      if (part === "") continue;
      if (/^\s+$/.test(part)) {
        frag.appendChild(document.createTextNode(part));
      } else {
        const span = document.createElement("span");
        span.className = "dd-word";
        span.textContent = part;
        frag.appendChild(span);
        words.push(span);
      }
    }
    textNode.parentNode?.replaceChild(frag, textNode);
  }
  return words;
}

/**
 * Lazily break a single word span into per-letter <span class="dd-letter">
 * children so the ants can chew it one character at a time. Done on demand (when
 * an ant actually starts eating a word) to avoid wrapping the whole page in
 * thousands of spans up front. Idempotent.
 */
export function splitWord(word: HTMLElement): HTMLElement[] {
  const existing = word.querySelectorAll<HTMLElement>(".dd-letter");
  if (existing.length) return Array.from(existing);
  const text = word.textContent ?? "";
  if (!text) return [];
  word.textContent = "";
  const letters: HTMLElement[] = [];
  for (const ch of Array.from(text)) {
    const span = document.createElement("span");
    span.className = "dd-letter";
    span.textContent = ch;
    word.appendChild(span);
    letters.push(span);
  }
  return letters;
}

/** Form fields whose visible text lives in .value/.placeholder, not text nodes. */
export function collectFields(stage: HTMLElement): HTMLElement[] {
  return Array.from(stage.querySelectorAll<HTMLElement>("input, textarea"));
}

export function isField(
  el: Element,
): el is HTMLInputElement | HTMLTextAreaElement {
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA";
}

/**
 * A wrapper is "consumed" once it holds no remaining word spans, no other
 * meaningful element children (images, inputs, buttons, nested boxes), and no
 * leftover text. The stage itself is never considered empty.
 */
export function isWrapperEmpty(el: Element, stage: Element): boolean {
  if (el === stage) return false;
  if (el.querySelector(".dd-word")) return false;
  for (const child of Array.from(el.children)) {
    if (!child.classList.contains("dd-word")) return false;
  }
  return (el.textContent ?? "").trim().length === 0;
}

/**
 * Climb from `from` up through its ancestors, removing each wrapper that has
 * become empty (per isWrapperEmpty) until a non-empty ancestor — or the stage —
 * is reached. `onCrumble(el)` runs for each element just before it's removed (it's
 * still connected, so its rect can be read to spawn shards). The stage is never
 * removed. Shared by the engine's tools and the termite colony so the
 * empty-ancestor cleanup behaves identically for both.
 */
export function crumbleEmptyAncestors(
  from: Element | null,
  stage: Element,
  onCrumble: (el: Element) => void,
): void {
  let anc: Element | null = from;
  while (anc && anc !== stage && isWrapperEmpty(anc, stage)) {
    const next: Element | null = anc.parentElement;
    onCrumble(anc);
    anc.remove();
    anc = next;
  }
}
