// Home page journey: robot arm hero (2D canvas, upgraded to the three.js UR5e scene), chapter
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
 * The hero starts with the 2D canvas, which paints immediately. Once the page is idle, the
 * three.js scene with the UR5e model loads; it replaces the 2D one after its first frame,
 * and hands back to it if the WebGL context is ever lost.
 */
function setupRobot(root: HTMLElement) {
  let stop2d = mountRobotScene(root);
  let destroy3d: (() => void) | null = null;
  let cancelled = false;

  const fallBackTo2d = () => {
    destroy3d?.();
    destroy3d = null;
    root.classList.remove("is-3d");
    stop2d = mountRobotScene(root);
  };

  const upgrade = async () => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (cancelled || saveData || !supportsWebGL()) return;
    const { mountRobotScene3D } = await import("./robot/scene3d");
    if (cancelled) return;
    const scene = mountRobotScene3D(root, {
      modelUrl: `${import.meta.env.BASE_URL.replace(/\/$/, "")}/models/ur5e-2f85.glb`,
      onLost: fallBackTo2d
    });
    destroy3d = scene.destroy;
    try {
      await scene.ready;
    } catch (error) {
      console.warn("robot: staying on the 2D scene", error);
      scene.destroy();
      destroy3d = null;
      return;
    }
    if (cancelled || destroy3d !== scene.destroy) return;
    stop2d();
    stop2d = () => {};
    root.classList.add("is-3d");
  };

  const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 200));
  idle(() => void upgrade().catch((error) => console.warn("robot: 3D scene unavailable", error)));

  return () => {
    cancelled = true;
    stop2d();
    destroy3d?.();
    root.classList.remove("is-3d");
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
