/**
 * Attaches delegated mouse click-and-drag horizontal scrolling to every element
 * marked with `.m3-hscroll`, while preserving normal native touch swipes and
 * normal button/link clicks when movement is below 5px.
 */
export function installHorizontalDragScroll(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let activeEl: HTMLElement | null = null;
  let startX = 0;
  let startScrollLeft = 0;
  let moved = false;
  let suppressNextClickUntil = 0;

  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (!target || target.closest('input, textarea, select')) return;

    const scroller = target.closest('.m3-hscroll') as HTMLElement | null;
    if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 2) return;

    activeEl = scroller;
    startX = e.clientX;
    startScrollLeft = scroller.scrollLeft;
    moved = false;
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!activeEl) return;
    const dx = e.clientX - startX;
    if (!moved && Math.abs(dx) > 5) {
      moved = true;
      activeEl.classList.add('is-dragging-hscroll');
    }
    if (moved) {
      e.preventDefault();
      activeEl.scrollLeft = startScrollLeft - dx;
    }
  };

  const finish = () => {
    if (!activeEl) return;
    activeEl.classList.remove('is-dragging-hscroll');
    if (moved) {
      suppressNextClickUntil = performance.now() + 80;
    }
    activeEl = null;
    moved = false;
  };

  const onClickCapture = (e: MouseEvent) => {
    if (performance.now() <= suppressNextClickUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  document.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', finish);
  window.addEventListener('blur', finish);
  document.addEventListener('click', onClickCapture, true);

  return () => {
    document.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', finish);
    window.removeEventListener('blur', finish);
    document.removeEventListener('click', onClickCapture, true);
  };
}
