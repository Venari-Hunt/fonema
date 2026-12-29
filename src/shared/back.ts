/**
 * The phone's Back: closes what stands on top, the same way Esc does on the PC, and says whether there was anything.
 */
const ON_TOP = '.bug-btn[aria-expanded="true"], .menu.floating, .overlay, .fn-pop, .look, .s-sleep-pop, .mk-bar, .mk-panel, [data-phone] .rail, .ph-find';

export function closeTop(doc: Document = document): boolean {
  // the browser closes a <dialog> only on a key someone really pressed
  const dialog = [...doc.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
  if (dialog) { dialog.close(); return true; }
  if (!doc.querySelector(ON_TOP)) return false;
  (doc.activeElement ?? doc.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return true;
}
