import { clock, hms } from '../shared/format';
import { getLook } from '../shared/look';
import { isPhone, phone, type Sound } from '../shared/phone';
import { noteName } from './domain/page';
import { orp, wordAt, type Line, type W } from './domain/shape';
import { T } from '../text';

export type Voices = (v: number) => [name: string, tone: string];

/** Top of an element inside the page: line blocks (content-visibility) are offset parents too. */
export function topIn(el: HTMLElement, page: HTMLElement) {
  let y = 0;
  for (let e: HTMLElement | null = el; e && e !== page; e = e.offsetParent as HTMLElement | null) y += e.offsetTop;
  return y;
}

let shown: HTMLElement[] = [];
/** Has the block around `el` drawn, on screen or not. A block off screen has a guessed height, and a line deep in one
 * would measure as standing far past its end, over other lines: the page went there, so the block never came on and the
 * place stayed wrong. The last two stay, since the glide looks at the next line too. */
export function draw(el: HTMLElement) {
  const b = el.closest<HTMLElement>('.blk');
  if (!b || shown.includes(b)) return;
  b.style.contentVisibility = 'visible';
  shown.push(b);
  if (shown.length > 2) shown.shift()!.style.removeProperty('content-visibility');
}

/** Puts a line in its place again, frame by frame, until the page has stood still for a few (half a second at most): lines
 * that were off screen had guessed heights (`.blk` in app.css), and each one that turns real can bring on others. `put` says
 * whether there is still a line to put. */
export function settle(page: HTMLElement, put: () => boolean) {
  let was = NaN, same = 0;
  const step = (left: number) => {
    if (!put()) return;
    same = page.scrollTop === was ? same + 1 : 0;
    was = page.scrollTop;
    if (same < 4 && left) requestAnimationFrame(() => step(left - 1));
  };
  step(30);
}

const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** One word offers a note this many words after its number (about two sentences). */
const NOTE_STAYS = 40;

/**
 * Drives the reader while it plays: glow, bright set, follow and glide, player numbers, One word, pause on mouse.
 * Works on the DOM directly (a book has ~90k words; React re-rendering them per word would stutter), and only touches
 * the words that change, as the mock's paint() did for the whole page.
 */
export class Engine {
  words: W[] = [];
  lines: Line[] = [];
  sentStart: number[] = [];
  els: (HTMLElement | null)[] = [];
  /** a word drawn in two pieces (a drop cap and the rest) has the others here */
  more = new Map<number, HTMLElement[]>();
  lineEls: (HTMLElement | null)[] = [];
  cur = -1;
  sent = -1;
  curLine = -1;
  follow = true;
  lit: { k: number; at: number }[] = [];
  fadeRaf = 0;
  raf = 0;
  autoP = false;
  resumeAt = 0;
  graceUntil = 0;
  hold = false;
  /** the text must not move now (words being selected, or a mark changed): the glow goes on, following waits */
  private _still = false;
  get still() { return this._still; }
  set still(on: boolean) {
    // a smooth scroll already on its way would go on under the pointer: stop it where it is
    if (on && !this._still) this.page.scrollTo({ top: this.page.scrollTop, behavior: 'instant' });
    this._still = on;
  }
  sleepT: ReturnType<typeof setTimeout> | undefined;
  saveT = 0;
  private hushed = false;
  /** the phone's player writes the place down itself while it plays (PlaybackService.kt) */
  saves = true;
  duration = 0;
  readyTo = 0;
  /** word ranges whose timing the book text match guessed (start, end exclusive), marked on bind */
  guessed: [number, number][] = [];
  /** the numbers of the book's notes, in the order of the words they stand after: [word, which note, its number] */
  notes: [number, number, string][] = [];
  voices: Voices = () => ['', 'info'];
  onChapterNeeded: (t: number) => void = () => {};
  onSave: (t: number) => void = () => {};
  onPlaying: (on: boolean) => void = () => {};
  onLeave: (left: boolean) => void = () => {};
  /** the book has more than one voice (voices.css) */
  many = false;
  /** the printed page a word is on, and who to tell when the spoken word reaches another one */
  pageOf: (i: number) => string = () => '';
  onPage: (name: string) => void = () => {};
  /** tells the word reached, for the other edition beside the text */
  onWord: (i: number) => void = () => {};
  private pageNow = '';
  private off: (() => void)[] = [];

  constructor(public app: HTMLElement, public page: HTMLElement, public audio: Sound) {
    const on = <K extends keyof HTMLElementEventMap>(el: EventTarget, ev: K | string, f: (e: Event) => void, opt?: AddEventListenerOptions) => {
      el.addEventListener(ev, f, opt);
      this.off.push(() => el.removeEventListener(ev, f, opt));
    };
    const leave = () => { if (this.follow) { this.follow = false; this.onLeave(true); } };
    on(page, 'wheel', leave, { passive: true });
    // a finger that moves scrolls; one that only taps goes to a word
    on(page, 'touchmove', leave, { passive: true });
    on(page, 'keydown', (e) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes((e as KeyboardEvent).key)) leave(); });
    if (!isPhone) on(page, 'pointerdown', (e) => { if (e.target === page) leave(); });
    // the hidden edges stay up while the keyboard is on one of their controls, or the focus would be invisible
    const wake = () => {
      app.classList.add('awake');
      clearTimeout(this.sleepT);
      this.sleepT = setTimeout(() => (app.querySelector(':is(.rail, .bar, .player, .s-side) :focus-visible') ? wake() : (app.classList.remove('awake'), this.hush())), isPhone ? 4000 : 1500);
      this.hush();
    };
    if (isPhone) {
      // no mouse to move: a tap brings the edges back, and does nothing else that time; a notice stays in sight, so its buttons work
      let slept = false;
      on(app, 'pointerdown', (e) => { slept = !(e.target as Element).closest('.lib-toast') && this.asleep(); wake(); }, { capture: true });
      on(app, 'click', (e) => { if (slept) { slept = false; e.stopPropagation(); e.preventDefault(); } }, { capture: true });
    }
    on(app, 'pointermove', () => { wake(); this.mouseForWord(); });
    on(document, 'keydown', (e) => { if ((e as KeyboardEvent).key === 'Tab') wake(); });
    on(audio, 'play', () => { app.classList.add('playing'); this.hush(); this.onPlaying(true); this.loop(); });
    on(audio, 'pause', () => { app.classList.remove('playing'); this.hush(); this.onPlaying(false); this.onSave(audio.currentTime); });
    on(audio, 'seeked', () => this.paint(true));
    const recap = app.querySelector('.recap');
    if (recap) {
      on(recap, 'pointerenter', () => { this.hold = true; });
      on(recap, 'pointerleave', () => { this.hold = false; if (this.autoP) this.resumeAt = performance.now() + this.delay(); });
    }
  }

  /** only the text is on screen: the same as "Asleep" in app.css */
  private asleep() { const l = getLook(); return l.focus && l.chrome && this.app.matches('.playing:not(.awake):not(:has(.look:not([hidden])))'); }

  /** The phone's own bar at the top goes with the controls, and comes back with them. */
  hush(on = isPhone && this.asleep()) {
    if (on === this.hushed) return;
    this.hushed = on;
    phone.hush(on).catch(() => {});
  }

  destroy() {
    this.hush(false);
    // a pause by the mouse would count down and play on without a reader
    this.autoP = false;
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.fadeRaf);
    clearTimeout(this.sleepT);
    this.after?.port1.close();
    this.off.forEach((f) => f());
  }

  setData(words: W[], lines: Line[]) {
    this.words = words;
    this.lines = lines;
    this.sentStart = [];
    words.forEach((w, i) => { if (this.sentStart[w.s] === undefined) this.sentStart[w.s] = i; });
  }

  /** Collects the word and line elements React rendered (one chapter at a time) and repaints. */
  bind() {
    this.unlight(this.lit.length);
    this.els = new Array(this.words.length).fill(null);
    this.lineEls = new Array(this.lines.length).fill(null);
    this.more.clear();
    this.page.querySelectorAll<HTMLElement>('.w[data-i]').forEach((el) => {
      const i = +el.dataset.i!;
      if (!this.els[i]) this.els[i] = el; else this.more.set(i, [...(this.more.get(i) ?? []), el]);
    });
    this.page.querySelectorAll<HTMLElement>('.ln[data-l]').forEach((el) => { this.lineEls[+el.dataset.l!] = el; });
    // React keeps the word elements it can across a re-render, with the classes paint() gave them; forgetting cur and lit
    // without clearing them left those words glowing for good
    this.page.querySelectorAll<HTMLElement>('.w.cw, .w.cs, .w[style]').forEach((el) => { el.classList.remove('cw', 'cs'); el.style.removeProperty('--gl'); });
    this.page.querySelectorAll('.ln.cur').forEach((el) => el.classList.remove('cur'));
    this.page.querySelectorAll('.w.gs').forEach((el) => el.classList.remove('gs'));
    for (const [a, b] of this.guessed) for (let k = a; k < b; k++) this.cls(k, 'gs', true);
    this.cur = -1;
    this.sent = -1;
    this.curLine = -1;
    this.paint(true);
  }

  get t() { return this.audio.currentTime; }
  /** where the glow is: later than the audio by Glow timing, for headphones that play late (owner, 2026-12-22), and earlier by
   * what the phone takes to show it. Both are times by the clock, so at another speed they are more or less of the book. */
  get gt() { return this.audio.currentTime + ((this.audio.paused ? 0 : this.lead) - getLook().syncms) / 1000 * this.audio.playbackRate; }

  /** The phone: ms from lighting a word until it is seen, which is the work of that frame and about two more frames on their way
   * to the screen. Measured while it plays, as phones differ; a PC's screen is fast enough to do without. */
  private lead = 0;
  private frameAt = 0;
  private work = 0;
  private every = 0;
  private after = isPhone ? new MessageChannel() : null;
  private time(frame: number, begun: number, lit: boolean) {
    if (!this.after) return;
    const gap = frame - this.frameAt;
    this.frameAt = frame;
    if (gap > 0 && gap < 250) this.every += (gap - this.every) * (this.every ? 0.05 : 1);
    // most frames light nothing and cost nothing
    if (!lit) return;
    // told once the frame's own drawing is done
    this.after.port1.onmessage = () => {
      this.work += (performance.now() - begun - this.work) * (this.work ? 0.2 : 1);
      this.lead = Math.min(120, this.work + 2 * this.every);
    };
    this.after.port2.postMessage(0);
  }

  private loop = () => {
    cancelAnimationFrame(this.raf);
    const step = (frame: number) => {
      const begun = performance.now(), was = this.cur;
      this.paint(false);
      this.time(frame, begun, this.cur !== was);
      if (!this.audio.paused) {
        if (this.saves && performance.now() - this.saveT > 5000) { this.saveT = performance.now(); this.onSave(this.t); }
        this.raf = requestAnimationFrame(step);
      }
    };
    this.raf = requestAnimationFrame(step);
  };

  private cls(i: number, c: string, on: boolean) {
    this.els[i]?.classList.toggle(c, on);
    if (this.more.size) this.more.get(i)?.forEach((el) => el.classList.toggle(c, on));
  }

  private sentenceRange(s: number): [number, number] {
    const a = this.sentStart[s] ?? 0;
    let b = a;
    while (b < this.words.length && this.words[b].s === s) b++;
    return [a, b];
  }

  paint(jump: boolean) {
    const t = this.gt, words = this.words;
    const i = wordAt(words, t);
    if (i !== this.cur || jump) {
      const prev = this.cur;
      if (prev >= 0) this.cls(prev, 'cw', false);
      if (i >= 0) this.cls(i, 'cw', true);
      // spoken so far
      if (jump) {
        for (let k = 0; k < words.length; k++) if (this.els[k]) this.cls(k, 'sp', k <= i);
      } else if (i > prev) {
        for (let k = Math.max(0, prev + 1); k <= i; k++) this.cls(k, 'sp', true);
      } else {
        for (let k = i + 1; k <= prev; k++) this.cls(k, 'sp', false);
      }
      // current sentence
      const s = i >= 0 ? words[i].s : 0;
      if (s !== this.sent || jump) {
        if (this.sent >= 0) { const [a, b] = this.sentenceRange(this.sent); for (let k = a; k < b; k++) this.cls(k, 'cs', false); }
        const [a, b] = this.sentenceRange(s);
        for (let k = a; k < b; k++) this.cls(k, 'cs', true);
        this.sent = s;
      }
      // glow trail: words just passed fade over the trail (Fades); Current word only keeps none
      const fades = document.documentElement.dataset.v !== 'C';
      if (jump || !fades) this.unlight(this.lit.length);
      if (!jump && fades && i > prev && prev >= 0 && i - prev < 60) {
        const now = performance.now();
        for (let k = prev; k < i; k++) {
          if (!this.els[k]) continue;
          this.lit = this.lit.filter((x) => x.k !== k);
          this.lit.push({ k, at: now });
        }
        if (this.lit.length > 80) this.unlight(this.lit.length - 80);
        this.fade();
      }
      this.cur = i;
      const li = i >= 0 ? words[i].line : 0;
      if (li !== this.curLine || jump) {
        this.lineEls[this.curLine]?.classList.remove('cur');
        this.lineEls[li]?.classList.add('cur');
        this.curLine = li;
        if (!this.lineEl(li) && this.lines.length) this.onChapterNeeded(t);
        const v = this.lines[li]?.v ?? 0;
        const [vn, tone] = this.voices(v);
        const nv = this.app.querySelector('[data-voice]');
        if (nv) nv.textContent = vn;
        this.app.querySelector('.now-voice')?.setAttribute('data-vi', String(v));
        this.app.querySelector<HTMLElement>('.now-voice .vdot')?.style.setProperty('--tone', `var(--color-${tone})`);
        if (this.follow && !this.still && !this.glide()) this.center(li, jump);
        if (jump) this.settle(li);
      }
      this.showWord(i);
      this.onWord(i);
      const page = this.pageOf(i);
      if (page !== this.pageNow) { this.pageNow = page; this.onPage(page); }
    }
    if (this.follow && !this.still && this.glide()) this.glideTo(t);
    if (jump) this.shown = { pos: '', p: '' };
    this.player(this.t);
  }

  // The trail fades here, not in a CSS animation: WebView2 left finished --gl animations stuck at their start value, so
  // passed words kept glowing for good (owner, 2026-12-21).
  private unlight(n: number) {
    this.lit.splice(0, n).forEach(({ k }) => this.light(k, null));
  }

  private light(k: number, v: string | null) {
    for (const el of [this.els[k], ...(this.more.get(k) ?? [])]) if (v === null) el?.style.removeProperty('--gl'); else el?.style.setProperty('--gl', v);
  }

  private fadeAt = 0;
  private fade = () => {
    cancelAnimationFrame(this.fadeRaf);
    if (!this.lit.length) return;
    const trail = getLook().trail * 100, now = performance.now();
    // 30 steps a second is smooth for a fade of seconds; every frame (175 on a fast screen) restyled 80 words each time
    if (now - this.fadeAt < 33) { this.fadeRaf = requestAnimationFrame(this.fade); return; }
    this.fadeAt = now;
    let gone = 0;
    for (const { k, at } of this.lit) {
      const x = (now - at) / trail;
      if (x >= 1) { gone++; continue; }
      this.light(k, (0.85 * (1 - x) ** 3).toFixed(3));
    }
    // lit is in the order words were passed, so the finished ones are at the front
    if (gone) this.unlight(gone);
    if (this.lit.length) this.fadeRaf = requestAnimationFrame(this.fade);
  };

  glide() { const l = getLook(); return l.focus && l.glide; }

  /** Where a line stands: its own element, or on the Book page, which has the book's lines and not ours, its first word
   * (past a drop cap, which is taller than its line). */
  lineEl(li: number): HTMLElement | null {
    const L = this.lines[li];
    if (this.lineEls[li] || !L) return this.lineEls[li] ?? null;
    for (let k = L.from; k < L.to; k++) if (this.els[k]) return this.more.get(k)?.at(-1) ?? this.els[k];
    return null;
  }

  /** The last line that starts at or above y (inside the page), of those on the page. */
  lineAt(y: number): number {
    let lo = 0, hi = this.lines.length - 1, best = -1;
    while (lo < hi && !this.lineEl(lo)) lo++;
    while (hi > lo && !this.lineEl(hi)) hi--;
    if (!this.lineEl(lo)) return -1;
    best = lo;
    while (lo <= hi) {
      const m = (lo + hi) >> 1, el = this.lineEl(m), b = el?.closest<HTMLElement>('.blk');
      // a line of a block that isn't drawn can measure past its block's end (draw)
      if (el && Math.min(topIn(el, this.page), b ? topIn(b, this.page) + b.offsetHeight : Infinity) <= y) { best = m; lo = m + 1; } else hi = m - 1;
    }
    return best;
  }

  private lineCenter(li: number) {
    const el = this.lineEl(li);
    if (!el) return null;
    draw(el);
    return topIn(el, this.page) + el.offsetHeight / 2;
  }

  center(li: number, jump: boolean) {
    const c = this.lineCenter(li);
    if (c === null) return;
    this.page.scrollTo({ top: c - this.page.clientHeight / 2, behavior: jump ? 'auto' : 'smooth' });
  }

  /** After a jump the line is put back in the center until the page stands still. */
  private settle(li: number) {
    settle(this.page, () => {
      if (li !== this.curLine || !this.follow || this.still) return false;
      if (this.glide()) this.glideTo(this.gt); else this.center(li, true);
      return true;
    });
  }

  private glideTo(t: number) {
    const li = this.curLine;
    const ln = this.lines[li], nx = this.lines[li + 1];
    if (!ln) return;
    const t0 = ln.t0, t1 = nx ? nx.t0 : this.words[this.words.length - 1]?.e ?? t0 + 1;
    const f = Math.min(1, Math.max(0, (t - t0) / Math.max(0.01, t1 - t0)));
    const c0 = this.lineCenter(li);
    if (c0 === null) return;
    const c1 = nx ? this.lineCenter(li + 1) ?? c0 : c0;
    this.page.scrollTop = c0 + f * (c1 - c0) - this.page.clientHeight / 2;
  }

  // writes only what changed: rewriting the same clock and bar every frame cost a style and paint pass each time
  private shown = { pos: '', p: '' };
  /** the shown chapter's start, and whether the book has chapters (the side panel's readouts) */
  chapter: [number, boolean] = [0, false];
  private player(t: number) {
    const ps = clock(t);
    if (ps !== this.shown.pos) {
      this.shown.pos = ps;
      const pos = this.app.querySelector('[data-pos]');
      if (pos) pos.textContent = ps;
      const cpos = this.app.querySelector('[data-cpos]'), rest = this.app.querySelector('[data-rest]'), bp = this.app.querySelector('[data-bookpct]');
      if (cpos) cpos.textContent = clock(Math.max(0, t - this.chapter[0]));
      if (rest) rest.textContent = hms(Math.max(0, this.duration - t));
      if (bp) bp.textContent = (this.duration ? Math.floor((t / this.duration) * 100) : 0) + '%';
      const caught = this.app.querySelector<HTMLElement>('[data-caught]');
      if (caught) caught.hidden = !(this.readyTo < this.duration - 1 && t > this.readyTo - 2);
    }
    const p = (this.duration ? (t / this.duration) * 100 : 0).toFixed(2) + '%';
    if (p !== this.shown.p) {
      this.shown.p = p;
      const done = this.app.querySelector<HTMLElement>('[data-done]');
      if (done) done.style.width = p;
    }
  }

  backToNow() {
    this.follow = true;
    this.onLeave(false);
    this.paint(true);
  }

  seek(x: number) {
    this.audio.currentTime = Math.max(0, Math.min(this.duration || x, x));
    this.follow = true;
    this.onLeave(false);
    this.paint(true);
  }

  // One word (RSVP): the key letter stays in the center column; words before and after are cut so it never moves.
  showWord(i: number) {
    const pre = this.app.querySelector('.rsvp .pre'), piv = this.app.querySelector('.rsvp .piv'), post = this.app.querySelector('.rsvp .post');
    if (!pre || !piv || !post || !this.words.length) return;
    const j = Math.max(0, i), w = this.words[j].w, k = orp(w);
    const l = getLook();
    piv.textContent = w[k] || '';
    pre.innerHTML = '<span class="past">' + esc(this.words.slice(Math.max(0, j - l.pastn), j).map((x) => x.w).join(' ')) + '  </span><span>' + esc(w.slice(0, k)) + '</span>';
    post.innerHTML = '<span>' + esc(w.slice(k + 1)) + '</span><span class="next">  ' + esc(this.words.slice(j + 1, j + 1 + l.nextn).map((x) => x.w).join(' ')) + '</span>';
    const [vn, tone] = this.voices(this.words[j].v);
    const word = pre.parentElement!;
    word.classList.toggle('vc', this.many);
    word.classList.toggle('plain', tone === 'text');
    word.style.setProperty('--tone', `var(--color-${tone})`);
    const wv = this.app.querySelector('[data-wvoice]');
    if (wv) wv.textContent = vn;
    this.app.querySelector('.wvoice')?.setAttribute('data-vi', String(this.words[j].v));
    this.app.querySelector<HTMLElement>('.wvoice .vdot')?.style.setProperty('--tone', `var(--color-${tone})`);
    const said = this.app.querySelector<HTMLElement>('.said-word');
    if (said) said.hidden = !this.words[j].said;
    // no running text to hold a note's number: it waits beside the voice for the next words
    const fn = this.app.querySelector<HTMLElement>('.fn-word'), n = this.notes.findLast((x) => x[0] <= j);
    if (!fn) return;
    fn.hidden = !n || n[0] <= j - NOTE_STAYS;
    if (!n || fn.hidden || fn.dataset.n === String(n[1])) return;
    fn.dataset.n = String(n[1]);
    fn.dataset.label = noteName(n[2]);
    const name = fn.querySelector('span');
    if (name) name.textContent = T.read.note(noteName(n[2]));
  }

  /** The audio waits while a note is open. True when it was playing, or about to (the mouse had paused One word). */
  wait(): boolean {
    const on = !this.audio.paused || this.autoP;
    if (this.autoP) { this.autoP = false; const recap = this.app.querySelector<HTMLElement>('.recap'); if (recap) recap.hidden = true; }
    this.audio.pause();
    return on;
  }
  /** Plays on after a wait; the mouse that closed the note doesn't pause One word again at once. */
  goOn() { this.graceUntil = performance.now() + 1000; this.audio.play().catch(() => {}); }

  // Pause on mouse (owner, 2026-12-21): in One word, moving the mouse pauses and shows the last lines; with no movement
  // for "Resume after" seconds it hides them and plays on. Each movement restarts the count; "Stay paused" stops it.
  private delay() { return getLook().resume * 1000; }
  private wordMode() { const l = getLook(); return !isPhone && l.layout === 'word' && l.hoverpause && this.app.dataset.screen === 'listen'; }

  private mouseForWord() {
    if (!this.wordMode() || performance.now() < this.graceUntil) return;
    if (!this.audio.paused) {
      this.audio.pause();
      this.autoP = true;
      this.fillRecap();
      const recap = this.app.querySelector<HTMLElement>('.recap');
      if (recap) recap.hidden = false;
      requestAnimationFrame(this.count);
    }
    if (this.autoP) this.resumeAt = performance.now() + this.delay();
  }

  private fillRecap() {
    const box = this.app.querySelector('.recap-lines');
    if (!box) return;
    const li = this.curLine;
    const nodes: Node[] = [];
    for (let k = Math.max(0, li - 2); k <= li; k++) {
      const txt = this.lineEls[k]?.querySelector('.txt');
      if (!txt) continue;
      const copy = txt.cloneNode(true) as HTMLElement;
      // the copy stands outside its line, which holds the voice's color
      if (this.many && getLook().vtext) copy.style.setProperty('--color-text', getComputedStyle(txt).getPropertyValue('--color-text'));
      nodes.push(copy);
    }
    // the copy's note numbers would open nothing: the button beside the voice does
    nodes.forEach((x) => (x as HTMLElement).querySelectorAll('.fn').forEach((n) => n.remove()));
    box.replaceChildren(...nodes);
  }

  private count = () => {
    if (!this.autoP) return;
    if (this.hold) this.resumeAt = performance.now() + this.delay();
    const foot = this.app.querySelector('[data-foot]'), left = this.app.querySelector('[data-left]'), drain = this.app.querySelector<HTMLElement>('[data-drain]');
    if (foot) foot.textContent = this.hold ? T.read.held : T.read.again;
    const ms = this.resumeAt - performance.now();
    if (ms <= 0) {
      this.autoP = false;
      const recap = this.app.querySelector<HTMLElement>('.recap');
      if (recap) recap.hidden = true;
      this.audio.play();
      return;
    }
    if (left) left.textContent = this.hold ? '' : Math.ceil(ms / 1000) + ' s';
    if (drain) drain.style.transform = `scaleX(${ms / this.delay()})`;
    requestAnimationFrame(this.count);
  };

  stayPaused() {
    this.autoP = false;
    const left = this.app.querySelector('[data-left]'), drain = this.app.querySelector<HTMLElement>('[data-drain]');
    if (left) left.textContent = '–';
    if (drain) drain.style.transform = 'scaleX(0)';
  }

  togglePlay() {
    const resume = this.audio.paused || this.autoP;
    this.autoP = false;
    const recap = this.app.querySelector<HTMLElement>('.recap');
    if (recap) recap.hidden = true;
    this.graceUntil = performance.now() + 1000;
    if (resume) this.audio.play(); else this.audio.pause();
  }
}
