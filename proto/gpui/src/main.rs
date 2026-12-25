//! Fonema's reader page (the Lines layout: sentence lit, spoken word glowing, page gliding along) drawn by GPUI instead of a
//! web page, to compare the two (README.md). No audio: a clock stands in for it.
//!
//! fonema-gpui <book.json from export.mjs> [--at seconds] [--size 1280x800] [--bench seconds out.json]

mod usage;

use gpui::{
    App, BoxShadow, Context, FocusHandle, Font, FontWeight, Hsla, KeyDownEvent, Pixels, Render, ScrollEvent, SharedString,
    TextAlign, TextRun, UnderlineStyle, Window, WindowBounds, WindowOptions, canvas, div, fill, font, point, prelude::*, px, rgb,
    size,
};
use std::{cell::RefCell, rc::Rc, time::Instant};

#[derive(serde::Deserialize)]
struct File {
    title: String,
    words: Vec<(String, f32, f32, usize, u8)>,
    lines: Vec<(u16, u16, usize, usize, f32)>,
}

/// A row on the screen: a line of the book, or the rest of one that didn't fit the width.
struct Row {
    line: usize,
    from: usize,
    to: usize,
    first: bool,
}

const TEXT: f32 = 20.;
const ROW: f32 = 32.;
const GUTTER: f32 = 86.;
const STEP: f32 = 32.;
/// share of the text color a word far from the voice keeps, and how long a passed word glows on (the app's defaults)
const DIM: f32 = 0.6;
const TRAIL: f32 = 4.;
const NAME: u8 = 1;
const FLIPS: u8 = 2;

struct Colors {
    ground: Hsla,
    text: Hsla,
    muted: Hsla,
    accent: Hsla,
    flag: Hsla,
    rule: Hsla,
}

fn mix(a: Hsla, b: Hsla, t: f32) -> Hsla {
    let (a, b) = (a.to_rgb(), b.to_rgb());
    let f = |x: f32, y: f32| x + (y - x) * t;
    gpui::Rgba { r: f(a.r, b.r), g: f(a.g, b.g), b: f(a.b, b.b), a: f(a.a, b.a) }.into()
}

/// Takes the time between frames, and the time spent drawing each.
struct Bench {
    from: Instant,
    secs: f32,
    out: String,
    last: Option<Instant>,
    gaps: Vec<f32>,
    draws: Vec<f32>,
    cpu: Option<f64>,
}

struct Book {
    f: File,
    rows: Vec<Row>,
    /// first row of each line
    row_of: Vec<usize>,
    columns: usize,
    top: f32,
    follow: bool,
}

struct Reader {
    book: Rc<RefCell<Book>>,
    /// where the clock stood at `since`; it stands still while `since` is None
    at: f32,
    since: Option<Instant>,
    bench: Option<Rc<RefCell<Bench>>>,
    focus: FocusHandle,
}

impl Book {
    /// The last word that has started.
    fn word_at(&self, t: f32) -> Option<usize> {
        self.f.words.partition_point(|w| w.1 <= t).checked_sub(1)
    }

    /// Lines that don't fit the width go on in another row. The font has one width, so counting letters is enough.
    fn wrap(&mut self, columns: usize) {
        if columns == self.columns {
            return;
        }
        self.columns = columns;
        self.rows.clear();
        self.row_of.clear();
        for (l, &(_, ind, from, to, _)) in self.f.lines.iter().enumerate() {
            self.row_of.push(self.rows.len());
            let room = columns.saturating_sub(ind as usize * 3).max(12);
            let (mut start, mut n) = (from, 0);
            for i in from..to {
                let len = self.f.words[i].0.chars().count();
                if n > 0 && n + 1 + len > room {
                    self.rows.push(Row { line: l, from: start, to: i, first: start == from });
                    (start, n) = (i, 0);
                }
                n += len + usize::from(n > 0);
            }
            self.rows.push(Row { line: l, from: start, to, first: start == from });
        }
    }

    fn row_of_word(&self, i: usize) -> usize {
        self.rows.partition_point(|r| r.from <= i).saturating_sub(1)
    }

    /// Where the page wants to be: the row being read in the middle, moving on to the next one as it is read.
    fn wanted(&self, t: f32, height: f32) -> f32 {
        let i = self.word_at(t).unwrap_or(0);
        let r = self.row_of_word(i);
        let start = self.f.words[self.rows[r].from].1;
        let end = self.rows.get(r + 1).map_or(start + 1., |n| self.f.words[n.from].1);
        let done = ((t - start) / (end - start).max(0.01)).clamp(0., 1.);
        (r as f32 + done + 0.5) * ROW - height / 2.
    }
}

impl Reader {
    fn t(&self) -> f32 {
        self.at + self.since.map_or(0., |s| s.elapsed().as_secs_f32())
    }

    fn seek(&mut self, t: f32) {
        self.at = t.max(0.);
        if self.since.is_some() {
            self.since = Some(Instant::now());
        }
        self.book.borrow_mut().follow = true;
    }

    fn key(&mut self, e: &KeyDownEvent, _: &mut Window, cx: &mut Context<Self>) {
        match e.keystroke.key.as_str() {
            "space" => {
                let t = self.t();
                self.since = if self.since.is_some() { None } else { Some(Instant::now()) };
                self.at = t;
            }
            "left" => self.seek(self.t() - 15.),
            "right" => self.seek(self.t() + 15.),
            "escape" => cx.quit(),
            _ => return,
        }
        cx.notify();
    }

    fn wheel(&mut self, e: &ScrollEvent, _: &mut Window, cx: &mut Context<Self>) {
        let mut b = self.book.borrow_mut();
        b.follow = false;
        b.top -= f32::from(e.delta.pixel_delta(px(ROW * 3.)).y);
        drop(b);
        cx.notify();
    }
}

impl Render for Reader {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if self.since.is_some() {
            window.request_animation_frame();
        }
        if let Some(b) = &self.bench {
            if b.borrow_mut().frame(&self.book.borrow()) {
                cx.quit();
            }
        }
        let (t, book, bench) = (self.t(), self.book.clone(), self.bench.clone());
        div()
            .size_full()
            .bg(rgb(0x000000))
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key))
            .on_scroll(cx.listener(Self::wheel))
            .child(
                canvas(
                    |_, _, _| (),
                    move |bounds, _, window, cx| {
                        let from = Instant::now();
                        page(&mut book.borrow_mut(), t, bounds, window, cx);
                        if let Some(b) = &bench {
                            b.borrow_mut().draws.push(from.elapsed().as_secs_f32() * 1000.);
                        }
                    },
                )
                .size_full(),
            )
    }
}

fn page(book: &mut Book, t: f32, bounds: gpui::Bounds<Pixels>, window: &mut Window, cx: &mut App) {
    let c = Colors {
        ground: rgb(0x000000).into(),
        text: rgb(0xf1efea).into(),
        muted: rgb(0xa8a59e).into(),
        accent: rgb(0xffc933).into(),
        flag: rgb(0xff3b3b).into(),
        rule: rgb(0x8ab4ff).into(),
    };
    let mono = font("Cascadia Mono");
    let bold = Font { weight: FontWeight::SEMIBOLD, ..mono.clone() };
    let text = window.text_system().clone();
    let run = |len: usize, font: &Font, color: Hsla| TextRun { len, font: font.clone(), color, background_color: None, underline: None, strikethrough: None };
    let letter = f32::from(text.shape_line("0".into(), px(TEXT), &[run(1, &mono, c.text)], None).width());
    let (width, height) = (f32::from(bounds.size.width), f32::from(bounds.size.height));
    let left = ((width - 780.) / 2.).max(48.) + GUTTER;
    book.wrap(((width - left - 48.) / letter) as usize);
    if book.follow {
        book.top = book.wanted(t, height);
    }
    let last = book.rows.len() as f32 * ROW - height / 2.;
    book.top = book.top.clamp(-height / 2., last);

    let cur = book.word_at(t);
    let sentence = cur.map(|i| book.f.words[i].3);
    let first = (book.top / ROW).floor().max(0.) as usize;
    let shown = first..(first + (height / ROW) as usize + 2).min(book.rows.len());
    // the lines away from the voice fade out, as the app's focus band does
    let near = |y: f32| {
        let d = ((y - height / 2.).abs() - 96.).max(0.) / (height / 2. - 96.).max(1.);
        (1. - d).clamp(0., 1.)
    };
    for r in shown {
        let row = &book.rows[r];
        let (_, ind, .., t0) = book.f.lines[row.line];
        let y = r as f32 * ROW - book.top;
        let fade = near(y + ROW / 2.);
        let x = left + ind as f32 * STEP;
        let at = |dx: f32| point(bounds.origin.x + px(dx), bounds.origin.y + px(y));

        let mut line = String::new();
        let mut runs = Vec::with_capacity((row.to - row.from) * 2);
        let mut glows = Vec::new();
        for i in row.from..row.to {
            let (word, _, end, s, kind) = &book.f.words[i];
            if i > row.from {
                line.push(' ');
                runs.push(run(1, &mono, c.text));
            }
            let base = if kind & FLIPS != 0 { c.flag } else { c.text };
            let lit = sentence == Some(*s);
            let color = if cur == Some(i) { c.accent } else { mix(c.ground, base, if lit { 1. } else { DIM }) };
            let since = (t - end).max(0.) / TRAIL;
            let glow = if cur == Some(i) { 1. } else if cur.is_some_and(|k| i < k) && since < 1. { 0.85 * (1. - since).powi(3) } else { 0. };
            if glow > 0.01 {
                glows.push((line.chars().count(), word.chars().count(), glow));
            }
            line.push_str(word);
            runs.push(TextRun {
                underline: (kind & FLIPS != 0).then(|| UnderlineStyle { thickness: px(3.), color: Some(mix(c.ground, color, fade)), wavy: false }),
                ..run(word.len(), if *kind & (NAME | FLIPS) != 0 { &bold } else { &mono }, mix(c.ground, color, fade))
            });
        }
        // a blurred box stands in for the letters' own glow: GPUI has no text shadow
        for (from, n, glow) in glows {
            let b = gpui::Bounds::new(at(x + from as f32 * letter) + point(px(0.), px(9.)), size(px(n as f32 * letter), px(14.)));
            window.paint_drop_shadows(b, px(6.).into(), &[BoxShadow { color: c.accent.opacity(0.55 * glow * fade), offset: point(px(0.), px(0.)), blur_radius: px(9.), spread_radius: px(1.), inset: false }]);
        }
        let shaped = text.shape_line(SharedString::from(line), px(TEXT), &runs, None);
        let _ = shaped.paint(at(x), px(ROW), TextAlign::Left, None, window, cx);

        window.paint_quad(fill(gpui::Bounds::new(at(left - 12.), size(px(1.), px(ROW))), c.rule.opacity(0.5 * fade)));
        if row.first {
            let on = cur.is_some_and(|i| book.row_of[row.line] <= r && book.f.words[i].3 == book.f.words[row.from].3 && i >= row.from && i < book.f.lines[row.line].3);
            let stamp = format!("{}:{:02}", t0 as u32 / 60, t0 as u32 % 60);
            let n = stamp.len();
            let g = text.shape_line(stamp.into(), px(11.), &[run(n, &mono, mix(c.ground, if on { c.accent } else { c.muted }, fade))], None);
            let w = f32::from(g.width());
            let _ = g.paint(at(left - 28. - w), px(ROW), TextAlign::Left, None, window, cx);
        }
    }
}

impl Bench {
    /// Notes a frame; true once the time is up and the numbers are written.
    fn frame(&mut self, book: &Book) -> bool {
        // the first two seconds load fonts and shaders
        if self.from.elapsed().as_secs_f32() < 2. {
            self.draws.clear();
            return false;
        }
        let cpu = *self.cpu.get_or_insert_with(usage::cpu_seconds);
        let now = Instant::now();
        if let Some(l) = self.last.replace(now) {
            self.gaps.push((now - l).as_secs_f32() * 1000.);
        }
        if self.from.elapsed().as_secs_f32() < 2. + self.secs {
            return false;
        }
        let stats = |v: &mut Vec<f32>| {
            v.sort_by(f32::total_cmp);
            let at = |q: f32| v.get(((v.len() as f32 - 1.) * q) as usize).copied().unwrap_or(0.);
            serde_json::json!({ "n": v.len(), "median": at(0.5), "p95": at(0.95), "p99": at(0.99), "worst": at(1.) })
        };
        let over = self.gaps.iter().filter(|g| **g > 1000. / 30.).count();
        let out = serde_json::json!({
            "app": "gpui", "words": book.f.words.len(), "rows": book.rows.len(), "seconds": self.secs,
            "frameMs": stats(&mut self.gaps), "drawMs": stats(&mut self.draws), "over33ms": over,
            "cpuPercentOfOneCore": (usage::cpu_seconds() - cpu) / self.secs as f64 * 100., "privateMB": usage::private_mb(),
        });
        if let Err(e) = std::fs::write(&self.out, out.to_string()) {
            eprintln!("{}: {e}", self.out);
        }
        println!("{out}");
        true
    }
}

fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let after = |name: &str, k: usize| args.iter().position(|a| a == name).and_then(|i| args.get(i + k)).cloned();
    let Some(path) = args.first().filter(|a| !a.starts_with("--")) else {
        anyhow::bail!("fonema-gpui <book.json from export.mjs> [--at seconds] [--size 1280x800] [--bench seconds out.json]");
    };
    let f: File = serde_json::from_slice(&std::fs::read(path)?)?;
    anyhow::ensure!(!f.words.is_empty(), "no words in {path}");
    let at = after("--at", 1).and_then(|x| x.parse().ok()).unwrap_or(0.);
    let (w, h) = after("--size", 1).and_then(|s| s.split_once('x').and_then(|(w, h)| Some((w.parse().ok()?, h.parse().ok()?)))).unwrap_or((1280., 800.));
    let bench = after("--bench", 1).and_then(|x| x.parse().ok()).zip(after("--bench", 2));

    gpui_platform::application().run(move |cx: &mut App| {
        let title = SharedString::from(format!("{} · Fonema on GPUI", f.title));
        let bounds = gpui::Bounds::centered(None, size(px(w), px(h)), cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            titlebar: Some(gpui::TitlebarOptions { title: Some(title), ..Default::default() }),
            // the measuring goes on when another window has the focus
            inactive_frame_interval: None,
            ..Default::default()
        };
        let opened = cx.open_window(options, move |window, cx| {
            let view = cx.new(|cx| Reader {
                book: Rc::new(RefCell::new(Book { f, rows: vec![], row_of: vec![], columns: 0, top: 0., follow: true })),
                at,
                since: Some(Instant::now()),
                bench: bench.map(|(secs, out)| Rc::new(RefCell::new(Bench { from: Instant::now(), secs, out, last: None, gaps: vec![], draws: vec![], cpu: None }))),
                focus: cx.focus_handle(),
            });
            let focus = view.read(cx).focus.clone();
            window.focus(&focus, cx);
            view
        });
        cx.spawn(async move |cx| {
            if let Err(e) = opened.await {
                eprintln!("no window: {e:#}");
                cx.update(|cx| cx.quit());
            }
        })
        .detach();
        cx.on_window_closed(|cx, _| if cx.windows().is_empty() { cx.quit() }).detach();
        cx.activate(true);
    });
    Ok(())
}
