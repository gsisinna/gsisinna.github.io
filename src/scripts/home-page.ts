// Home page journey: robot arm hero (three.js UR5e scene, 2D canvas as fallback), chapter
// rail, and the scroll-lit experience timeline.
// Re-bound on every page load because the client-side router swaps pages without reloading.

import { mountRobotScene } from "./robot-arm";

let teardown: Array<() => void> = [];

function setupJourney() {
  const rail = document.querySelector<HTMLElement>("[data-journey]");
  const timeline = document.querySelector<HTMLElement>("[data-timeline]");
  if (!rail && !timeline) return;

  const links = rail ? Array.from(rail.querySelectorAll<HTMLAnchorElement>("[data-journey-link]")) : [];
  const fill = rail?.querySelector<HTMLElement>("[data-journey-fill]");
  const chapters = links
    .map((link) => ({ link, section: document.getElementById(link.hash.slice(1)) }))
    .filter((item): item is { link: HTMLAnchorElement; section: HTMLElement } => item.section !== null);
  const items = timeline ? Array.from(timeline.querySelectorAll<HTMLElement>(".timeline-item")) : [];
  let frame = 0;

  const update = () => {
    frame = 0;
    const doc = document.documentElement;
    const max = Math.max(1, doc.scrollHeight - window.innerHeight);
    const progress = Math.min(1, Math.max(0, window.scrollY / max));
    fill?.style.setProperty("transform", `scaleY(${progress})`);

    // Current chapter: the last section whose top passed 40% of the viewport.
    const probe = window.innerHeight * 0.4;
    let active = chapters[0];
    for (const chapter of chapters) {
      if (chapter.section.getBoundingClientRect().top <= probe) active = chapter;
    }
    if (progress > 0.995) active = chapters[chapters.length - 1];
    for (const chapter of chapters) {
      const isActive = chapter === active;
      chapter.link.classList.toggle("is-active", isActive);
      if (isActive) chapter.link.setAttribute("aria-current", "location");
      else chapter.link.removeAttribute("aria-current");
    }

    // Timeline rail fills up to the middle of the viewport; passed entries light up.
    if (timeline) {
      const rect = timeline.getBoundingClientRect();
      const middle = window.innerHeight * 0.55;
      const ratio = Math.min(1, Math.max(0, (middle - rect.top) / Math.max(1, rect.height)));
      timeline.style.setProperty("--timeline-progress", ratio.toFixed(3));
      for (const item of items) item.classList.toggle("is-passed", item.getBoundingClientRect().top < middle);
    }
  };

  const onScroll = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };

  update();
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll, { passive: true });
  teardown.push(() => {
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onScroll);
    if (frame) cancelAnimationFrame(frame);
  });
}

/** WebGL2 is what three.js needs; checked on a throwaway canvas. */
function supportsWebGL() {
  try {
    return Boolean(document.createElement("canvas").getContext("webgl2"));
  } catch {
    return false;
  }
}

/**
 * When WebGL2 is available, the hero goes straight to the three.js scene with the UR5e model:
 * the figure shows a quiet loading state until its first frame, so the 2D preview never flashes
 * in before it. The 2D canvas is only the fallback: no WebGL, save-data, a failed load, a load
 * slower than FALLBACK_AFTER_MS (the 3D scene still takes over when it arrives), or a lost
 * WebGL context.
 */
const FALLBACK_AFTER_MS = 5000;

function setupRobot(root: HTMLElement) {
  let stop2d: () => void = () => {};
  let destroy3d: (() => void) | null = null;
  let cancelled = false;
  let slowTimer = 0;

  const show2d = () => {
    window.clearTimeout(slowTimer);
    root.classList.remove("is-loading");
    stop2d();
    stop2d = mountRobotScene(root);
  };

  const fallBackTo2d = () => {
    destroy3d?.();
    destroy3d = null;
    root.classList.remove("is-3d");
    show2d();
  };

  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  if (saveData || !supportsWebGL()) {
    show2d();
    return () => {
      cancelled = true;
      stop2d();
    };
  }

  root.classList.add("is-loading");
  slowTimer = window.setTimeout(() => {
    if (!cancelled && !root.classList.contains("is-3d")) show2d();
  }, FALLBACK_AFTER_MS);

  const upgrade = async () => {
    const { mountRobotScene3D } = await import("./robot/scene3d");
    if (cancelled) return;
    const scene = mountRobotScene3D(root, { onLost: fallBackTo2d });
    destroy3d = scene.destroy;
    try {
      await scene.ready;
    } catch (error) {
      if (destroy3d === scene.destroy) destroy3d = null;
      scene.destroy();
      throw error;
    }
    if (cancelled || destroy3d !== scene.destroy) return;
    window.clearTimeout(slowTimer);
    stop2d();
    stop2d = () => {};
    root.classList.remove("is-loading");
    root.classList.add("is-3d");
  };

  upgrade().catch((error) => {
    console.warn("robot: staying on the 2D scene", error);
    if (!cancelled) show2d();
  });

  return () => {
    cancelled = true;
    window.clearTimeout(slowTimer);
    stop2d();
    destroy3d?.();
    root.classList.remove("is-3d", "is-loading");
  };
}

document.addEventListener("astro:page-load", () => {
  const scene = document.querySelector<HTMLElement>("[data-robot-scene]");
  if (scene) teardown.push(setupRobot(scene));
  setupJourney();
});

document.addEventListener("astro:before-swap", () => {
  for (const fn of teardown) fn();
  teardown = [];
});
