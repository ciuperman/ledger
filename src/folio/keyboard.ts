export function keepVisible(target: HTMLElement) {
  const scroller = target.closest(".note-scroll");
  if (!(scroller instanceof HTMLElement)) return;
  const margin = 20;
  const el = target.getBoundingClientRect();
  const box = scroller.getBoundingClientRect();
  if (el.height > box.height - margin * 2) {
    scroller.scrollTop += el.top - box.top - margin;
    return;
  }
  if (el.bottom > box.bottom - margin) {
    scroller.scrollTop += el.bottom - (box.bottom - margin);
  } else if (el.top < box.top + margin) {
    scroller.scrollTop -= box.top + margin - el.top;
  }
}

export function visibleBottom() {
  const vv = window.visualViewport;
  return vv ? vv.offsetTop + vv.height : window.innerHeight;
}

export function installKeyboardFrame() {
  const root = document.documentElement;
  const vv = window.visualViewport;

  const apply = () => {
    const height = vv?.height ?? window.innerHeight;
    const offset = vv?.offsetTop ?? 0;
    const covered = Math.max(0, window.innerHeight - height - offset);
    root.style.setProperty("--app-height", `${Math.round(height)}px`);
    root.style.setProperty("--vv-offset", `${Math.round(offset)}px`);
    root.classList.toggle("keyboard-open", covered > 140);
  };

  const reveal = () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) keepVisible(active);
  };

  const onFrame = () => {
    apply();
    requestAnimationFrame(reveal);
    window.setTimeout(reveal, 60);
    window.setTimeout(reveal, 320);
  };

  const onFocus = (event: FocusEvent) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    requestAnimationFrame(() => keepVisible(target));
    window.setTimeout(() => keepVisible(target), 320);
  };

  apply();
  vv?.addEventListener("resize", onFrame);
  vv?.addEventListener("scroll", onFrame);
  window.addEventListener("focusin", onFocus);
  return () => {
    vv?.removeEventListener("resize", onFrame);
    vv?.removeEventListener("scroll", onFrame);
    window.removeEventListener("focusin", onFocus);
  };
}
