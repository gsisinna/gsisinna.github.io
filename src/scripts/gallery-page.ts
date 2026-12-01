// Lightbox for /gallery/. Re-bound on every page load because the client-side router
// swaps pages without reloading scripts.
function initGallery() {
  const dialog = document.querySelector<HTMLDialogElement>("[data-lightbox]");
  const triggers = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-gallery-open]"));
  if (!dialog || triggers.length === 0) return;

  const img = dialog.querySelector<HTMLImageElement>("[data-lightbox-img]")!;
  const caption = dialog.querySelector<HTMLElement>("[data-lightbox-caption]")!;
  const count = dialog.querySelector<HTMLElement>("[data-lightbox-count]")!;
  const stage = dialog.querySelector<HTMLElement>("[data-lightbox-stage]")!;
  const prevBtn = dialog.querySelector<HTMLButtonElement>("[data-lightbox-prev]")!;
  const nextBtn = dialog.querySelector<HTMLButtonElement>("[data-lightbox-next]")!;
  const closeBtn = dialog.querySelector<HTMLButtonElement>("[data-lightbox-close]")!;

  const total = triggers.length;
  const single = total < 2;
  prevBtn.hidden = single;
  nextBtn.hidden = single;

  let current = 0;
  let lastTrigger: HTMLButtonElement | null = null;
  const preloaded = new Set<string>();

  const preload = (index: number) => {
    const src = triggers[(index + total) % total].dataset.full;
    if (!src || preloaded.has(src)) return;
    preloaded.add(src);
    new Image().src = src;
  };

  const show = (index: number) => {
    current = (index + total) % total;
    const trigger = triggers[current];
    const thumb = trigger.querySelector("img");
    const figcaption = trigger.closest("figure")?.querySelector("figcaption");

    img.classList.add("is-loading");
    img.onload = () => img.classList.remove("is-loading");
    img.width = Number(trigger.dataset.fullWidth) || 0;
    img.height = Number(trigger.dataset.fullHeight) || 0;
    img.alt = thumb?.alt ?? "";
    img.src = trigger.dataset.full ?? thumb?.src ?? "";
    if (img.complete) img.classList.remove("is-loading");

    caption.innerHTML = figcaption ? figcaption.innerHTML : "";
    count.textContent = `${String(current + 1).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;

    preload(current + 1);
    preload(current - 1);
  };

  const open = (index: number, trigger: HTMLButtonElement) => {
    lastTrigger = trigger;
    show(index);
    dialog.showModal();
    document.documentElement.style.overflow = "hidden";
    closeBtn.focus();
  };

  const onClose = () => {
    document.documentElement.style.overflow = "";
    lastTrigger?.focus();
  };

  const onTriggerClick = (event: Event) => {
    const trigger = event.currentTarget as HTMLButtonElement;
    open(Number(trigger.dataset.galleryOpen), trigger);
  };

  const onKey = (event: KeyboardEvent) => {
    if (single) return;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      show(current + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      show(current - 1);
    }
  };

  // Clicking the dark area around the photo closes the viewer.
  const onDialogClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement;
    if (target === dialog || target === stage) dialog.close();
  };

  // Swipe left/right on touch screens.
  let touchX = 0;
  let touchY = 0;
  const onTouchStart = (event: TouchEvent) => {
    touchX = event.touches[0].clientX;
    touchY = event.touches[0].clientY;
  };
  const onTouchEnd = (event: TouchEvent) => {
    if (single) return;
    const dx = event.changedTouches[0].clientX - touchX;
    const dy = event.changedTouches[0].clientY - touchY;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) show(current + (dx < 0 ? 1 : -1));
  };

  const prev = () => show(current - 1);
  const next = () => show(current + 1);
  const close = () => dialog.close();

  triggers.forEach((trigger) => trigger.addEventListener("click", onTriggerClick));
  prevBtn.addEventListener("click", prev);
  nextBtn.addEventListener("click", next);
  closeBtn.addEventListener("click", close);
  dialog.addEventListener("keydown", onKey);
  dialog.addEventListener("click", onDialogClick);
  dialog.addEventListener("close", onClose);
  stage.addEventListener("touchstart", onTouchStart, { passive: true });
  stage.addEventListener("touchend", onTouchEnd);

  document.addEventListener(
    "astro:before-swap",
    () => {
      if (dialog.open) dialog.close();
      document.documentElement.style.overflow = "";
    },
    { once: true }
  );
}

document.addEventListener("astro:page-load", initGallery);
