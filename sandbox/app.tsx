// @ts-nocheck
// Sandbox entry boundary — inlined verbatim into the XP / DevTube Sandpacks via
// `?raw` (its ./scene, ./media and ./lib/destroyer imports only resolve inside
// the sandbox, so it is not type-checked in the app tree). It is the same mount
// recipe as components/destroyer-stage.tsx, minus the TanStack router, plus two
// sandbox-only jobs:
//   1. @tailwindcss/browser JITs the scene's Tailwind classes at runtime (no
//      build step — the arbitrary-value classes just work).
//   2. every /img and /video reference is rewritten to a base64 data URI from
//      media.ts, because a Sandpack preview is cross-origin and HTML-in-Canvas
//      privacy-blanks cross-origin media (a same-origin data: URI draws fine).
import { useEffect, useRef, useState, type ReactNode } from "react";
import "@tailwindcss/browser";
import { PageDestroyer } from "./lib/destroyer/engine";
import Scene from "./scene";
import { media } from "./media";

function assetPath(src: string | null): string | null {
  if (!src || src.startsWith("data:")) return null;
  try {
    return new URL(src, "http://sandbox.local").pathname;
  } catch {
    return src.startsWith("/") ? src : null;
  }
}

// Swap the scene's same-origin asset refs for their inlined data URIs so they
// render (and shatter) inside the canvas. <img>/<video> src attributes are
// rewritten directly; Tailwind `bg-[url(/img/…)]` lands via a class, so we read
// the computed background and override it with an inline data URI.
function rewriteAssets(root: HTMLElement) {
  root.querySelectorAll("img").forEach((img) => {
    const p = assetPath(img.getAttribute("src"));
    if (p && media[p]) img.src = media[p];
  });
  root.querySelectorAll("video").forEach((v) => {
    const p = assetPath(v.getAttribute("src"));
    if (p && media[p]) {
      v.src = media[p];
      v.load();
    }
  });
  root.querySelectorAll("*").forEach((el) => {
    if (el.style.backgroundImage.includes("data:")) return;
    const bg = getComputedStyle(el).backgroundImage;
    const m = bg && bg.match(/\/(?:img|video)\/[^"')]+/);
    if (m && media[m[0]]) el.style.backgroundImage = `url("${media[m[0]]}")`;
  });
}

export default function App() {
  const stageRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<PageDestroyer | null>(null);
  const [active, setActive] = useState(false);
  const [frozen, setFrozen] = useState<ReactNode>(null);
  const [runKey, setRunKey] = useState(0);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    let unmounting = false;
    // Tailwind's JIT is async; rewrite assets now (img/video are immediate) and
    // again next frame (once the bg-[url()] classes have been generated).
    rewriteAssets(stage);
    requestAnimationFrame(() => rewriteAssets(stage));
    setFrozen(<Scene />);
    const engine = new PageDestroyer({
      stageEl: stage,
      debrisPile: true,
      // The sandbox mounts React on #root, not <body>: the canvas must stay
      // inside that container or the moved stage leaves React's event
      // delegation and every scene onClick/onChange dies (see engine host doc).
      host: document.getElementById("root") ?? undefined,
      onExit: () => {
        setActive(false);
        if (!unmounting) setRunKey((k) => k + 1);
      },
    });
    engineRef.current = engine;
    engine.start();
    setActive(engine.isRunning());
    return () => {
      unmounting = true;
      engineRef.current = null;
      engine.stop();
    };
  }, [runKey]);

  // Live/appended content (DevTube's arriving comments + infinite feed) must be
  // both re-inlined and handed to the engine so it becomes destroyable.
  useEffect(() => {
    const stage = stageRef.current;
    if (!active || !stage) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isHostContent = (n: Node) =>
      n instanceof Element &&
      !n.classList.contains("dd-word") &&
      !n.classList.contains("dd-letter");
    const observer = new MutationObserver((records) => {
      if (!records.some((r) => Array.from(r.addedNodes).some(isHostContent)))
        return;
      rewriteAssets(stage);
      clearTimeout(timer);
      timer = setTimeout(() => engineRef.current?.rescan(), 350);
    });
    observer.observe(stage, { childList: true, subtree: true });
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [active]);

  return (
    <div key={runKey} ref={stageRef}>
      {active ? frozen : <Scene />}
    </div>
  );
}
