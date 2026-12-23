import { useEffect, useRef, useState, type RefObject } from 'react';

const giveBack = (to: Element | null) => {
  // focus already moved on (another popover, a click): leave it there
  if (document.activeElement && document.activeElement !== document.body) return;
  if (to instanceof HTMLElement && to.isConnected) to.focus({ preventScroll: true });
};

/**
 * A menu or popover gives the focus back to what opened it. Only for the keyboard: after a mouse click the focus stays
 * on the page, so Space still plays instead of pressing the opener again.
 */
export function useReturnFocus() {
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    // opened from a menu: its item is gone by now, and the menu gave the focus back first
    const from = opener?.isConnected ? opener : document.activeElement;
    const keyboard = from?.matches(':focus-visible') && from !== document.body;
    return () => { if (keyboard) giveBack(from); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

/** A dialog in .overlay: Tab stays inside (the screen behind is inert), Esc closes it, the opener gets the focus back. */
export function useModal(ref: RefObject<HTMLElement | null>, onClose: () => void) {
  const [opener] = useState(() => document.activeElement);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const behind = [...document.querySelectorAll<HTMLElement>('.app')];
    behind.forEach((x) => { x.inert = true; });
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      behind.forEach((x) => { x.inert = false; });
      giveBack(opener);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}
