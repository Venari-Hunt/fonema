/**
 * Ridged wheel (`.roller`): a cylinder seen from the side, rolled sideways to step a value. The design system's roller.js
 * (Global Management design-system, ported from Noctívago's sleep timer), as a module. Drag it sideways (coasts on
 * release), mouse side-wheel or Shift+wheel, arrow keys, or the −/+ `.roll-btn`s.
 * Markup: <div class="roller" tabindex="0" role="slider" aria-label="…"><canvas></canvas></div>
 */
const WHEEL_PX = 10; // finger distance per step
const RIDGE_PX = 12; // ridge spacing at the wheel's center

function wheelDirection({ deltaX = 0, deltaY = 0, shiftKey = false }: WheelEvent) {
  const d = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : shiftKey ? deltaY : 0;
  return Math.sign(d);
}

function draw(el: HTMLElement, shift: number) {
  const canvas = el.querySelector('canvas');
  if (!canvas) return;
  const ratio = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w) return;
  if (canvas.width !== Math.round(w * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  const g = canvas.getContext('2d')!;
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, w, h);
  g.fillStyle = getComputedStyle(el).getPropertyValue('--color-text').trim() || '#fff';
  const radius = w / 2;
  const gap = RIDGE_PX / radius;
  const offset = (((shift / radius) % gap) + gap) % gap;
  for (let a = offset - Math.ceil(Math.PI / 2 / gap) * gap; a < Math.PI / 2; a += gap) {
    if (a <= -Math.PI / 2) continue;
    const facing = Math.cos(a);
    const width = Math.max(0.5, 2 * facing);
    g.globalAlpha = 0.04 + 0.4 * facing ** 2;
    g.fillRect(radius + radius * Math.sin(a) - width / 2, 8, width, h - 16);
  }
}

/** onTick(up) steps the value; return false at an end. Returns the nudge (for −/+ buttons) and a cleanup. */
export function installRoller(el: HTMLElement, onTick: (up: boolean) => boolean) {
  let last: number | null = null, spare = 0, shift = 0, speed = 0, spin = 0;
  const turn = (px: number) => {
    spare += px;
    let blocked = false;
    while (Math.abs(spare) >= WHEEL_PX) {
      const up = spare > 0;
      spare -= up ? WHEEL_PX : -WHEEL_PX;
      if (!onTick(up)) blocked = true;
    }
    if (blocked) { spare = 0; speed = 0; } else { shift += px; draw(el, shift); }
  };
  const nudge = (up: boolean) => {
    if (onTick(up)) shift += up ? RIDGE_PX : -RIDGE_PX;
    draw(el, shift);
  };
  const drop = () => { last = null; speed = 0; spare = 0; cancelAnimationFrame(spin); el.classList.remove('held'); };
  const coast = () => {
    speed *= 0.94;
    if (Math.abs(speed) < 0.5) return;
    turn(speed);
    spin = requestAnimationFrame(coast);
  };
  const down = (e: PointerEvent) => { cancelAnimationFrame(spin); speed = 0; el.setPointerCapture(e.pointerId); el.classList.add('held'); last = e.clientX; };
  const move = (e: PointerEvent) => {
    if (last === null) return;
    if (e.buttons === 0) { drop(); return; }
    speed = e.clientX - last;
    last = e.clientX;
    turn(speed);
  };
  const up = () => {
    if (last === null) return;
    last = null;
    el.classList.remove('held');
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) spin = requestAnimationFrame(coast);
  };
  const lost = () => { if (last !== null) drop(); };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    nudge(e.key === 'ArrowRight');
  };
  const wheel = (e: WheelEvent) => {
    const dir = wheelDirection(e);
    if (dir === 0) return;
    e.preventDefault();
    nudge(dir > 0);
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', drop);
  el.addEventListener('lostpointercapture', lost);
  el.addEventListener('keydown', key);
  el.addEventListener('wheel', wheel, { passive: false });
  addEventListener('blur', drop);
  const ro = new ResizeObserver(() => draw(el, shift));
  ro.observe(el);
  draw(el, shift);
  return {
    nudge,
    destroy() {
      cancelAnimationFrame(spin);
      ro.disconnect();
      removeEventListener('blur', drop);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', drop);
      el.removeEventListener('lostpointercapture', lost);
      el.removeEventListener('keydown', key);
      el.removeEventListener('wheel', wheel);
    },
  };
}
