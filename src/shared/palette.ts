/** Color math for the Custom page (owner, 2026-12-22: presets as defaults, "the option to fully customize the appearance"). */

const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** WCAG relative luminance of a #rrggbb color. */
export const luminance = (hex: string) => {
  const [r, g, b] = parts(hex).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** WCAG contrast ratio, 1 to 21. */
export const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/** A light page takes the design system's light theme (shadows, alerts, state colors). */
export const isLight = (hex: string) => luminance(hex) > 0.35;

/** Text on the accent (the play key): whichever of black or white reads better. */
export const onColor = (hex: string) => (contrast(hex, '#000000') >= contrast(hex, '#ffffff') ? '#000000' : '#ffffff');

const to2 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');

/** A computed CSS color ("rgb(…)", "rgba(…)" or "color(srgb …)", what color-mix computes to) as #rrggbb. */
export const toHex = (css: string) => {
  const srgb = css.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/);
  if (srgb) return '#' + srgb.slice(1, 4).map((v) => to2(+v)).join('');
  const rgb = css.match(/rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/);
  if (rgb) return '#' + rgb.slice(1, 4).map((v) => to2(+v / 255)).join('');
  return /^#[0-9a-f]{6}$/i.test(css) ? css.toLowerCase() : '#000000';
};

/** One of the app's tones as the page shows it now, or a picked #hex as it is: a color picker takes only hex. */
export function hexOf(color: string) {
  if (color.startsWith('#')) return color.toLowerCase();
  const probe = document.createElement('span');
  probe.style.color = `var(--color-${color})`;
  document.body.appendChild(probe);
  const hex = toHex(getComputedStyle(probe).color);
  probe.remove();
  return hex;
}

/** The colors the page shows right now, read through a probe so var() and color-mix() come back resolved. */
export function currentColors() {
  const probe = document.createElement('span');
  document.body.appendChild(probe);
  const read = (v: string) => { probe.style.color = `var(${v})`; return toHex(getComputedStyle(probe).color); };
  const c = { cPage: read('--color-void'), cPanel: read('--color-raised'), cText: read('--color-text'), cMuted: read('--color-text-muted'), cAccent: read('--color-accent-ink') };
  probe.remove();
  return c;
}
