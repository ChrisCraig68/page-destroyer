// Silent stub of the game's synthesized AudioManager. The blog's demos are
// deliberately soundless — the finale sandbox's weapons have no audio, and the
// XP/DevTube frames run the SAME weapons, so the engine matches. Keeping the
// class + its call-site API means the vendored tools stay verbatim; the
// original Web-Audio synth lives in the desktop-destroyer repo
// (core/src/audio.ts) if sound ever comes back.

type LoopName =
  | "flame"
  | "chainsaw"
  | "spray"
  | "drill"
  | "laser"
  | "vacuum"
  | "electric";

export class AudioManager {
  resume() {}

  setMuted(muted: boolean) {
    void muted;
  }

  // ── one-shots ──
  hammer() {}
  gun() {}
  squash() {}
  slash() {}
  rocketLaunch() {}
  boom() {}
  rattle() {}
  zap() {}

  // ── loops ──
  startLoop(name: LoopName) {
    void name;
  }

  stopLoop(name: LoopName) {
    void name;
  }

  stopAll() {}

  dispose() {}
}
