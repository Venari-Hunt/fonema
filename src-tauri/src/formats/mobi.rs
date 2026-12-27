//! Kindle books: MOBI, and AZW3 (called KF8), which is a newer book in the same box. Written from the description of the format in
//! the MobileRead wiki (https://wiki.mobileread.com/wiki/MOBI, https://wiki.mobileread.com/wiki/KF8). A book with the shop's lock on
//! it is not opened. Numbers in these files are big end first.

use super::html::{Page, Pictures};
use super::Made;
use crate::xhtml::{parse_as, Kind};
use std::collections::{BTreeSet, HashMap};

const BAD: &str = "This Kindle file couldn’t be opened.";
const NONE: usize = u32::MAX as usize;

pub fn read(bytes: &[u8]) -> Result<Made, String> {
    if bytes.starts_with(b"\xeaDRMION\xee") {
        return Err(LOCKED.into());
    }
    if bytes.starts_with(b"CONT") {
        return Err("This is a KFX, Amazon’s newest kind of file, which Fonema can’t open. An AZW3 or an EPUB of the book works.".into());
    }
    let all = records(bytes).filter(|r| bytes.get(60..68) == Some(b"BOOKMOBI") && !r.is_empty()).ok_or(BAD)?;
    let old = Head::new(all[0]).ok_or(BAD)?;
    if old.locked {
        return Err(LOCKED.into());
    }
    // one file can hold the book twice, first for old Kindles; the newer one says more
    let at = old.number(121).filter(|&b| b != NONE && b > 0 && b < all.len());
    let (from, head) = match at.and_then(|b| Some((b, Head::new(all[b])?))).filter(|h| h.1.version == 8) {
        Some(h) => h,
        None => (0, old.clone()),
    };
    if head.locked {
        return Err(LOCKED.into());
    }
    // both share one list of pictures, which starts with those of the old one
    let mut files: Vec<&[u8]> = vec![];
    if from > 0 {
        files.extend(all.get(old.pictures..from).unwrap_or_default());
    }
    files.extend(all.get(from.saturating_add(head.pictures)..).unwrap_or_default());
    let b = Book { all: &all[from..], files, head };
    let text = b.text()?;
    let mut made = Made { title: b.head.word(503).unwrap_or_else(|| b.head.name.clone()), author: b.head.words(100).join(", "), lang: b.head.word(524).unwrap_or_default(), ..Default::default() };
    if let Some(cover) = b.head.number(201).and_then(|i| b.files.get(i)) {
        made.cover = made.picture(cover.to_vec()).unwrap_or_default();
    }
    if b.head.version == 8 { b.new_kind(&text, &mut made) } else { b.old_kind(&text, &mut made) }
    Ok(made)
}

const LOCKED: &str = "This Kindle book is copy-protected (DRM): only the shop’s own app can open it.";

fn u16_at(b: &[u8], i: usize) -> Option<usize> {
    Some(u16::from_be_bytes(b.get(i..i.checked_add(2)?)?.try_into().ok()?) as usize)
}

fn u32_at(b: &[u8], i: usize) -> Option<usize> {
    Some(u32::from_be_bytes(b.get(i..i.checked_add(4)?)?.try_into().ok()?) as usize)
}

/// The box: a list of records.
fn records(b: &[u8]) -> Option<Vec<&[u8]>> {
    let n = u16_at(b, 76)?;
    let starts: Vec<usize> = (0..n).map(|i| u32_at(b, 78 + 8 * i)).collect::<Option<_>>()?;
    Some((0..n).map(|i| b.get(starts[i]..starts.get(i + 1).copied().unwrap_or(b.len()).min(b.len())).unwrap_or_default()).collect())
}

/// What the first record says of the book.
#[derive(Clone, Default)]
struct Head {
    packed: usize,
    texts: usize,
    locked: bool,
    version: usize,
    utf8: bool,
    name: String,
    /// The first record that is a picture.
    pictures: usize,
    /// The first record of the dictionary the text is packed with, and how many there are.
    huff: (usize, usize),
    /// What each text record carries after its text.
    extra: usize,
    contents: usize,
    /// KF8: where its pieces are listed.
    flows: usize,
    pieces: usize,
    skeletons: usize,
    about: Vec<(usize, Vec<u8>)>,
}

impl Head {
    fn new(r: &[u8]) -> Option<Head> {
        if r.get(16..20)? != b"MOBI" {
            return None;
        }
        let len = u32_at(r, 20)?;
        // a field after the header's end is something else
        let field = |i: usize| if i + 4 <= len + 16 { u32_at(r, i) } else { None }.unwrap_or(NONE);
        let mut h = Head {
            packed: u16_at(r, 0)?,
            texts: u16_at(r, 8)?,
            locked: u16_at(r, 12)? != 0,
            utf8: field(28) == 65001,
            version: field(36),
            pictures: field(108),
            huff: (field(112), field(116)),
            extra: if field(240) == NONE { 0 } else { field(240) & 0xFFFF },
            contents: field(244),
            ..Default::default()
        };
        if h.version == 8 {
            (h.flows, h.pieces, h.skeletons) = (field(192), field(248), field(252));
        }
        h.name = u32_at(r, 84).zip(u32_at(r, 88)).and_then(|(at, n)| r.get(at..at.checked_add(n)?)).map(|b| h.decode(b)).unwrap_or_default();
        let e = r.get(16 + len..).unwrap_or_default();
        if field(128) & 0x40 != 0 && field(128) != NONE && e.starts_with(b"EXTH") {
            let mut at = 12;
            for _ in 0..u32_at(e, 8)? {
                let (Some(kind), Some(n)) = (u32_at(e, at), u32_at(e, at + 4)) else { break };
                let Some(v) = e.get(at + 8..at + n.max(8)) else { break };
                h.about.push((kind, v.to_vec()));
                at += n.max(8);
            }
        }
        Some(h)
    }

    fn decode(&self, b: &[u8]) -> String {
        if self.utf8 { String::from_utf8_lossy(b).into_owned() } else { encoding_rs::WINDOWS_1252.decode_without_bom_handling(b).0.into_owned() }
    }

    fn words(&self, kind: usize) -> Vec<String> {
        self.about.iter().filter(|a| a.0 == kind).map(|a| crate::xhtml::entities(self.decode(&a.1).trim())).filter(|t| !t.is_empty()).collect()
    }

    fn word(&self, kind: usize) -> Option<String> {
        self.words(kind).into_iter().next()
    }

    fn number(&self, kind: usize) -> Option<usize> {
        self.about.iter().find(|a| a.0 == kind).and_then(|a| u32_at(&a.1, 0))
    }
}

// ---------- the text ----------

/// The size of what stands at a record's end, written there backwards, seven bits a byte.
fn tail(b: &[u8]) -> usize {
    b[b.len().saturating_sub(4)..].iter().fold(0, |n, &c| if c & 0x80 != 0 { (c & 0x7F) as usize } else { n << 7 | c as usize })
}

fn without_tails(mut b: &[u8], extra: usize) -> &[u8] {
    for _ in 0..(extra >> 1).count_ones() {
        b = &b[..b.len().saturating_sub(tail(b))];
    }
    if extra & 1 != 0 {
        // the rest of a letter that the next record starts with
        let n = b.last().map_or(0, |c| (c & 3) as usize + 1);
        b = &b[..b.len().saturating_sub(n)];
    }
    b
}

/// PalmDOC: a letter, a few letters as they are, a space with a letter, or a stretch from up to 2,047 letters back.
fn palmdoc(b: &[u8], out: &mut Vec<u8>) {
    let from = out.len();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        i += 1;
        match c {
            1..=8 => {
                let end = (i + c as usize).min(b.len());
                out.extend(&b[i..end]);
                i = end;
            }
            0..=0x7F => out.push(c),
            0xC0.. => out.extend([b' ', c ^ 0x80]),
            _ => {
                let Some(&d) = b.get(i) else { return };
                i += 1;
                let pair = (c as usize) << 8 | d as usize;
                let (back, n) = (pair >> 3 & 0x7FF, (pair & 7) + 3);
                if back == 0 || back > out.len() - from {
                    continue;
                }
                for _ in 0..n {
                    out.push(out[out.len() - back]);
                }
            }
        }
    }
}

/// HUFF/CDIC: codes of different lengths, each for a phrase; most phrases are packed the same way.
struct Huff {
    /// By a code's first eight bits: its length, whether that is certain, and the highest code of that length.
    quick: Vec<(u32, bool, u64)>,
    /// By length: the lowest and the highest code, moved to the top of 32 bits.
    ends: Vec<(u64, u64)>,
    phrases: Vec<(Vec<u8>, bool)>,
}

impl Huff {
    fn new(records: &[&[u8]]) -> Option<Huff> {
        let (h, cdic) = records.split_first()?;
        if !h.starts_with(b"HUFF") {
            return None;
        }
        let top = |v: usize, len: u32| ((v as u64 + 1) << (32 - len)) - 1;
        let (a, b) = (u32_at(h, 8)?, u32_at(h, 12)?);
        let quick = (0..256).map(|i| u32_at(h, a + 4 * i).map(|v| ((v & 0x1F) as u32, v & 0x80 != 0, top(v >> 8, (v & 0x1F) as u32)))).collect::<Option<_>>()?;
        let mut ends = vec![(0, u64::MAX)];
        for len in 1..=32u32 {
            let at = b + 8 * (len as usize - 1);
            ends.push(((u32_at(h, at)? as u64) << (32 - len), top(u32_at(h, at + 4)?, len)));
        }
        let mut phrases = vec![];
        for r in cdic {
            if !r.starts_with(b"CDIC") {
                return None;
            }
            let (all, bits) = (u32_at(r, 8)?, u32_at(r, 12)?);
            for i in 0..(1usize << bits.min(16)).min(all.saturating_sub(phrases.len())) {
                let at = 16 + u16_at(r, 16 + 2 * i)?;
                let n = u16_at(r, at)?;
                phrases.push((r.get(at + 2..at + 2 + (n & 0x7FFF))?.to_vec(), n & 0x8000 != 0));
            }
        }
        Some(Huff { quick, ends, phrases })
    }

    fn unpack(&mut self, b: &[u8], out: &mut Vec<u8>, deep: usize) {
        let bits = b.len() * 8;
        let mut at = 0;
        while at < bits && deep < 32 {
            // the next 32 bits, zeros after the end
            let code = (0..5).fold(0u64, |n, i| n << 8 | *b.get(at / 8 + i).unwrap_or(&0) as u64) >> (8 - at % 8) & 0xFFFF_FFFF;
            let (mut len, sure, mut top) = self.quick[(code >> 24) as usize];
            if !sure {
                while len < 32 && code < self.ends[len as usize].0 {
                    len += 1;
                }
                top = self.ends[len as usize].1;
            }
            at += len as usize;
            if len == 0 || at > bits {
                return;
            }
            let k = (top.wrapping_sub(code) >> (32 - len)) as usize;
            let Some((phrase, plain)) = self.phrases.get(k).cloned() else { return };
            if plain {
                out.extend(phrase);
                continue;
            }
            // unpacked once and kept
            self.phrases[k] = (vec![], true);
            let mut v = vec![];
            self.unpack(&phrase, &mut v, deep + 1);
            out.extend(&v);
            self.phrases[k] = (v, true);
        }
    }
}

// ---------- lists ----------

/// A number, seven bits a byte, the last one marked; and where the next one starts.
fn number(b: &[u8], at: &mut usize) -> usize {
    let mut n = 0usize;
    while let Some(&c) = b.get(*at) {
        *at += 1;
        n = n << 7 | (c & 0x7F) as usize;
        if c & 0x80 != 0 {
            break;
        }
    }
    n
}

/// One line of a list: its name and its values by what they are.
type Entry = (String, HashMap<u8, Vec<usize>>);

struct Book<'a> {
    all: &'a [&'a [u8]],
    files: Vec<&'a [u8]>,
    head: Head,
}

/// A link's target inside the book, or a line of its contents.
type Point = (usize, String, u8);

impl Book<'_> {
    fn text(&self) -> Result<Vec<u8>, String> {
        let mut out = vec![];
        let mut huff = match self.head.packed {
            17480 => Some(self.all.get(self.head.huff.0..self.head.huff.0.saturating_add(self.head.huff.1)).and_then(Huff::new).ok_or(BAD)?),
            1 | 2 => None,
            _ => return Err(BAD.into()),
        };
        for r in self.all.iter().skip(1).take(self.head.texts) {
            let r = without_tails(r, self.head.extra);
            match &mut huff {
                Some(h) => h.unpack(r, &mut out, 0),
                None if self.head.packed == 2 => palmdoc(r, &mut out),
                None => out.extend(r),
            }
        }
        Ok(out)
    }

    /// Reads the list that starts at record `at`, and the names it calls by place.
    fn list(&self, at: usize) -> Option<(Vec<Entry>, HashMap<usize, String>)> {
        let first = self.all.get(at).filter(|r| r.starts_with(b"INDX"))?;
        let (count, names) = (u32_at(first, 24)?, u32_at(first, 52)?);
        let tagx = first.get(u32_at(first, 4)?..).filter(|t| t.starts_with(b"TAGX"))?;
        let marks = u32_at(tagx, 8)?;
        let tags: Vec<[u8; 4]> = tagx.get(12..u32_at(tagx, 4)?)?.chunks_exact(4).map(|t| [t[0], t[1], t[2], t[3]]).collect();
        let mut out = vec![];
        for r in self.all.get(at + 1..at.checked_add(1 + count)?)? {
            let (start, n) = (u32_at(r, 20)?, u32_at(r, 24)?);
            for i in 0..n {
                let mut p = u16_at(r, start + 4 + 2 * i)?;
                let len = *r.get(p)? as usize;
                let name = String::from_utf8_lossy(r.get(p + 1..p + 1 + len)?).into_owned();
                p += 1 + len;
                let mut ctl = p;
                p += marks;
                // which values the line has comes first, and then the values: how many of each, or how many bytes of them
                let mut has: Vec<(u8, u8, Option<usize>, usize)> = vec![];
                for &[tag, each, mask, end] in &tags {
                    if end == 1 {
                        ctl += 1;
                        continue;
                    }
                    let v = *r.get(ctl)? & mask;
                    if v == 0 {
                        continue;
                    }
                    if v == mask && mask.count_ones() > 1 {
                        has.push((tag, each, None, number(r, &mut p)));
                    } else {
                        has.push((tag, each, Some((v >> mask.trailing_zeros()) as usize), 0));
                    }
                }
                let mut values: HashMap<u8, Vec<usize>> = HashMap::new();
                for (tag, each, times, bytes) in has {
                    let into = values.entry(tag).or_default();
                    match times {
                        Some(n) => (0..n * each as usize).for_each(|_| into.push(number(r, &mut p))),
                        None => {
                            let end = p + bytes;
                            while p < end && p < r.len() {
                                into.push(number(r, &mut p));
                            }
                        }
                    }
                }
                out.push((name, values));
            }
        }
        let mut called = HashMap::new();
        for (k, r) in self.all.iter().skip(at + 1 + count).take(names).enumerate() {
            let mut p = 0;
            while p < r.len() && r[p] != 0 {
                let key = k * 0x10000 + p;
                let n = number(r, &mut p);
                let Some(t) = r.get(p..p + n) else { break };
                called.insert(key, self.head.decode(t));
                p += n;
            }
        }
        Some((out, called))
    }

    /// The contents as the book lists them: `place` finds where a line leads.
    fn contents(&self, place: impl Fn(&HashMap<u8, Vec<usize>>) -> Option<usize>) -> Vec<Point> {
        let Some((lines, names)) = Some(self.head.contents).filter(|&c| c != NONE).and_then(|c| self.list(c)) else { return vec![] };
        lines
            .iter()
            .filter_map(|(_, v)| Some((place(v)?, crate::xhtml::entities(names.get(v.get(&3)?.first()?)?).trim().to_string(), v.get(&4).and_then(|d| d.first()).map_or(1, |&d| d.min(5) as u8 + 1))))
            .filter(|p| !p.1.is_empty())
            .collect()
    }

    // ---------- MOBI ----------

    /// One page of old HTML, whose links lead to a byte of it.
    fn old_kind(&self, text: &[u8], made: &mut Made) {
        let mut contents = self.contents(|v| v.get(&1)?.first().copied());
        let (links, tree) = {
            let links = file_places(text);
            let mut all: BTreeSet<usize> = links.iter().copied().collect();
            all.extend(contents.iter().map(|c| c.0));
            (links, parse_as(&self.head.decode(&anchored(text, 0, &all)), Kind::Web))
        };
        if contents.is_empty() && !links.is_empty() {
            contents = listed(&tree);
        }
        let heads = contents.is_empty();
        made.heads = contents.into_iter().map(|(at, title, deep)| (deep, anchor(at), title)).collect();
        let mut from = Files { files: &self.files, base: 10 };
        let mut page = Page { made, from: &mut from, heads, out: String::new() };
        tree.find("body").unwrap_or(&tree).kids().iter().for_each(|k| page.put(k));
        // its links say where they lead in a way of their own
        let body = std::mem::take(&mut page.out);
        made.body = linked(&body, " filepos=\"", |v| v.trim().parse().ok());
    }

    // ---------- KF8 ----------

    /// Pages in pieces: each page is a frame (a "skeleton") and the pieces that go into it.
    fn new_kind(&self, text: &[u8], made: &mut Made) {
        let flows: Vec<&[u8]> = Some(self.head.flows).filter(|&f| f != NONE).and_then(|f| self.all.get(f)).filter(|r| r.starts_with(b"FDST")).map(|r| {
            (0..u32_at(r, 8).unwrap_or(0).min(r.len() / 8)).map_while(|i| text.get(u32_at(r, 12 + 8 * i)?..u32_at(r, 16 + 8 * i)?.min(text.len()))).collect()
        }).unwrap_or_default();
        let main = flows.first().copied().unwrap_or(text);
        // where each piece goes in the whole text, once every piece is in its place
        let pieces: Vec<(usize, usize)> = self.list(self.head.pieces).map(|l| l.0).unwrap_or_default().iter().filter_map(|(name, v)| Some((name.trim().parse().ok()?, *v.get(&6)?.get(1)?))).collect();
        let mut pages: Vec<(usize, Vec<u8>)> = vec![];
        let mut next = pieces.iter();
        for (_, v) in self.list(self.head.skeletons).map(|l| l.0).unwrap_or_default() {
            let (Some(&count), Some([start, len])) = (v.get(&1).and_then(|c| c.first()), v.get(&6).and_then(|p| p.get(..2))) else { continue };
            let mut at = start.saturating_add(*len);
            let Some(mut page) = main.get(*start..at).map(<[u8]>::to_vec) else { continue };
            for &(to, n) in next.by_ref().take(count) {
                let (Some(piece), to) = (main.get(at..at.saturating_add(n)), to.saturating_sub(*start).min(page.len())) else { continue };
                page.splice(to..to, piece.iter().copied());
                at += n;
            }
            pages.push((*start, page));
        }
        if pages.is_empty() {
            pages.push((0, main.to_vec()));
        }
        let to = |fid: usize, off: usize| Some(pieces.get(fid)?.0 + off);
        let contents = self.contents(|v| match v.get(&6).map(Vec::as_slice) {
            Some([fid, off, ..]) => to(*fid, *off),
            _ => v.get(&1)?.first().copied(),
        });
        let place = |v: &str| {
            let (fid, off) = v.trim_start_matches(':').split_once(":off:")?;
            to(base32(fid)?, base32(off)?)
        };
        let mut all: BTreeSet<usize> = contents.iter().map(|c| c.0).collect();
        for (_, p) in &pages {
            let p = String::from_utf8_lossy(p);
            all.extend(p.split("kindle:pos:fid:").skip(1).filter_map(|r| place(r.split(['"', '\'']).next()?)));
        }
        let heads = contents.is_empty();
        made.heads = contents.into_iter().map(|(at, title, deep)| (deep, anchor(at), title)).collect();
        let (mut body, mut css, mut used) = (String::new(), String::new(), vec![]);
        for (start, page) in &pages {
            let tree = parse_as(&self.head.decode(&anchored(page, *start, &all)), Kind::Page);
            let mut sheets = vec![];
            tree.all("link", &mut sheets);
            for k in sheets.iter().filter_map(|l| base32(l.attr("href")?.strip_prefix("kindle:flow:")?.split('?').next()?)) {
                if !used.contains(&k) {
                    used.push(k);
                    css.push_str(&flows.get(k).map(|f| self.head.decode(f)).unwrap_or_default());
                    css.push('\n');
                }
            }
            let mut from = Files { files: &self.files, base: 32 };
            let mut out = Page { made, from: &mut from, heads, out: String::new() };
            let inside = tree.find("body");
            inside.unwrap_or(&tree).kids().iter().for_each(|k| out.put(k));
            let class = inside.and_then(|b| b.attr("class")).map(|c| format!(" class=\"{}\"", super::esc(c))).unwrap_or_default();
            body.push_str(&format!("<div{class}>{}</div>", linked(&out.out, " href=\"kindle:pos:fid", place)));
        }
        made.css = self.fonts(&css, made);
        made.body = body;
    }

    /// The style sheet with the names its fonts and pictures have now.
    fn fonts(&self, css: &str, made: &mut Made) -> String {
        let mut out = String::with_capacity(css.len());
        let mut parts = css.split("kindle:embed:");
        out.push_str(parts.next().unwrap_or_default());
        for p in parts {
            let end = p.find([')', '"', '\'']).unwrap_or(p.len());
            let file = p[..end].split('?').next().and_then(base32).and_then(|k| self.files.get(k.checked_sub(1)?));
            let name = file.and_then(|f| if f.starts_with(b"FONT") { font(f) } else { Some(f.to_vec()) }).and_then(|f| made.picture(f));
            out.push_str(name.as_deref().unwrap_or("none"));
            out.push_str(&p[end..]);
        }
        out
    }
}

/// A picture by its number, as the book writes it: `recindex="00012"` or `kindle:embed:000C?mime=image/jpeg`.
struct Files<'a> {
    files: &'a [&'a [u8]],
    base: u32,
}

impl Pictures for Files<'_> {
    fn bytes(&mut self, src: &str) -> Option<Vec<u8>> {
        let n = if self.base == 32 { base32(src.strip_prefix("kindle:embed:")?.split('?').next()?)? } else { src.trim().parse().ok()? };
        self.files.get(n.checked_sub(1)?).map(|f| f.to_vec())
    }
}

/// Digits and letters up to V.
fn base32(s: &str) -> Option<usize> {
    usize::from_str_radix(s, 32).ok()
}

/// A font as the book keeps it: packed, and mixed with a key that stands before it.
fn font(r: &[u8]) -> Option<Vec<u8>> {
    let (flags, start, len, key) = (u32_at(r, 8)?, u32_at(r, 12)?, u32_at(r, 16)?, u32_at(r, 20)?);
    let mut v = r.get(start..)?.to_vec();
    if flags & 2 != 0 && len > 0 {
        let key = r.get(key..key.checked_add(len)?)?;
        v.iter_mut().take(1040).enumerate().for_each(|(i, b)| *b ^= key[i % len]);
    }
    if flags & 1 != 0 {
        use std::io::Read;
        let mut out = vec![];
        flate2::read::ZlibDecoder::new(&v[..]).take(50_000_000).read_to_end(&mut out).ok()?;
        v = out;
    }
    Some(v)
}

fn anchor(at: usize) -> String {
    format!("fonema-p{at}")
}

/// The bytes of a MOBI that its links lead to.
fn file_places(text: &[u8]) -> Vec<usize> {
    let mut out = vec![];
    let mut i = 0;
    while let Some(p) = text[i..].windows(8).position(|w| w == b"filepos=") {
        i += p + 8;
        let digits: String = text[i..].iter().skip_while(|c| matches!(c, b'"' | b'\'')).take_while(|c| c.is_ascii_digit()).map(|&c| c as char).collect();
        out.extend(digits.parse::<usize>().ok());
    }
    out
}

/// Where a mark for `at` goes: into the element that starts there, so it isn't left behind in the paragraph before.
fn into_tag(text: &[u8], at: usize) -> usize {
    let name: Vec<u8> = text[at..].iter().skip(1).take_while(|c| c.is_ascii_alphanumeric()).map(u8::to_ascii_lowercase).collect();
    if text.get(at) != Some(&b'<') || name.is_empty() || [&b"table"[..], b"tbody", b"thead", b"tr", b"ul", b"ol", b"dl"].contains(&&name[..]) {
        return at;
    }
    // the page's own head comes before anything that is drawn
    let from = if [&b"html"[..], b"head"].contains(&&name[..]) { text[at..].windows(5).position(|w| w.eq_ignore_ascii_case(b"<body")).map_or(at, |i| at + i) } else { at };
    text[from..].iter().position(|&c| c == b'>').map_or(at, |i| from + i + 1)
}

/// The text with a named mark at each place (counted from `start`).
fn anchored(text: &[u8], start: usize, places: &BTreeSet<usize>) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len() + places.len() * 32);
    let mut from = 0;
    for &p in places.range(start..=start + text.len()) {
        let mut at = p - start;
        let open = text[..at].iter().rposition(|&c| c == b'<');
        let shut = text[..at].iter().rposition(|&c| c == b'>');
        if let Some(o) = open.filter(|o| shut.is_none_or(|s| s < *o)) {
            at = o;
        }
        // not inside a letter of two bytes or more
        while at > 0 && text.get(at).is_some_and(|c| c & 0xC0 == 0x80) {
            at -= 1;
        }
        let at = into_tag(text, at).max(from);
        out.extend(&text[from..at]);
        out.extend(format!("<a id=\"{}\"></a>", anchor(p)).bytes());
        from = at;
    }
    out.extend(&text[from..]);
    out
}

/// Links written as `key` and a place, as ones to the marks `anchored` left.
fn linked(html: &str, key: &str, place: impl Fn(&str) -> Option<usize>) -> String {
    let mut parts = html.split(key);
    let mut out = parts.next().unwrap_or_default().to_string();
    for p in parts {
        let (v, rest) = p.split_once('"').unwrap_or((p, ""));
        if let Some(at) = place(v) {
            out.push_str(&format!(" href=\"#{}\"", anchor(at)));
        }
        out.push_str(rest);
    }
    out
}

/// The contents of a MOBI that only has them as a page: the links of the one its guide calls "toc".
fn listed(tree: &crate::xhtml::Node) -> Vec<Point> {
    use crate::xhtml::Node;
    let mut refs = vec![];
    tree.all("reference", &mut refs);
    let Some(id) = refs.iter().find(|r| r.attr("type").is_some_and(|t| t.eq_ignore_ascii_case("toc"))).and_then(|r| r.attr("filepos")?.trim().parse().ok()).map(anchor) else { return vec![] };
    /// Whether the page was entered and left again.
    fn walk(n: &Node, id: &str, inside: &mut Option<bool>, out: &mut Vec<Point>) {
        if *inside == Some(false) {
            return;
        }
        if n.attr("id") == Some(id) {
            *inside = Some(true);
        } else if n.tag() == "pagebreak" && *inside == Some(true) && !out.is_empty() {
            *inside = Some(false);
        }
        if let (Some(true), Some(at)) = (*inside, n.attr("filepos").filter(|_| n.tag() == "a").and_then(|p| p.trim().parse().ok())) {
            let title = n.text().split_whitespace().collect::<Vec<_>>().join(" ");
            if !title.is_empty() {
                out.push((at, title, 1));
            }
        }
        n.kids().iter().for_each(|k| walk(k, id, inside, out));
    }
    let mut out = vec![];
    walk(tree, &id, &mut None, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::super::tests::text_of;
    use super::*;

    /// A box of these records.
    fn pdb(records: &[Vec<u8>]) -> Vec<u8> {
        let mut b = vec![0u8; 60];
        b.extend(b"BOOKMOBI\0\0\0\0\0\0\0\0");
        b.extend((records.len() as u16).to_be_bytes());
        let mut at = 78 + 8 * records.len();
        for r in records {
            b.extend((at as u32).to_be_bytes());
            b.extend([0; 4]);
            at += r.len();
        }
        records.iter().for_each(|r| b.extend(r));
        b
    }

    fn head(set: &[(usize, u32)], texts: u16, packed: u16, exth: &[(u32, &[u8])]) -> Vec<u8> {
        let mut r = vec![0u8; 264];
        r[0..2].copy_from_slice(&packed.to_be_bytes());
        r[8..10].copy_from_slice(&texts.to_be_bytes());
        r[16..20].copy_from_slice(b"MOBI");
        for i in [108usize, 112, 116, 192, 240, 244, 248, 252] {
            r[i..i + 4].fill(0xFF);
        }
        for &(i, v) in [(20, 248), (28, 65001), (36, 6), (128, 0x40)].iter().chain(set) {
            r[i..i + 4].copy_from_slice(&v.to_be_bytes());
        }
        r.extend(b"EXTH\0\0\0\0");
        r.extend((exth.len() as u32).to_be_bytes());
        for (k, v) in exth {
            r.extend(k.to_be_bytes());
            r.extend((v.len() as u32 + 8).to_be_bytes());
            r.extend(*v);
        }
        r
    }

    #[test]
    fn an_old_book_with_a_note_and_a_page_of_contents() {
        let page = |toc: usize, one: usize, note: usize, back: usize| {
            format!(
                "<html><head><guide><reference type=\"toc\" filepos={toc:010}></guide></head><body><p>Contents</p><p><a filepos={one:010}>One</a><mbp:pagebreak/><h2>One</h2><p>Call me<sup><a filepos={note:010}>1</a></sup> Ísh<img recindex=\"00001\">.<p><a filepos={back:010}>1</a> A whaler."
            )
        };
        let p = page(0, 0, 0, 0);
        let at = |s: &str| p.find(s).unwrap();
        let text = page(at("<p>Contents"), at("<h2>"), at("<p><a filepos=0000000000>1</a> A"), at("<sup>"));
        let dot = super::super::unbase64(super::super::tests::DOT);
        let (a, b) = text.as_bytes().split_at(text.find('Í').unwrap() + 1);
        // the letter cut in two: the first record has its other half and says so
        let first = [a, &b[..1], &[1]].concat();
        let m = read(&pdb(&[head(&[(108, 3), (240, 1)], 2, 1, &[(100, b"Ann"), (503, b"My &amp; book"), (201, &[0, 0, 0, 0])]), first, [b, &[0]].concat(), dot])).unwrap();
        assert_eq!((m.title.as_str(), m.author.as_str(), m.cover.as_str()), ("My & book", "Ann", "i0.gif"));
        let t = text_of(&m);
        assert_eq!(t.words.join(" "), "Contents One One Call me Ísh. A whaler.");
        assert_eq!(t.marks, vec![(2, "One".to_string())]);
        assert_eq!((t.refs.len(), t.notes), (1, vec![(6, 8)]));
    }

    #[test]
    fn a_lock_is_said_and_not_picked() {
        let mut h = head(&[], 1, 1, &[]);
        h[13] = 2;
        assert!(read(&pdb(&[h, b"xx".to_vec()])).err().unwrap().contains("copy-protected"));
        assert!(read(b"\xeaDRMION\xee").err().unwrap().contains("copy-protected"));
        assert!(read(b"CONT\x02\0").err().unwrap().contains("KFX"));
        assert_eq!(read(b"TPZ0").err().unwrap(), BAD);
    }

    #[test]
    fn a_book_packed_with_a_dictionary() {
        // two codes: "0" is phrase 1, "1" is phrase 0, which is itself packed: "00" and then "x" by a longer way
        let mut huff = b"HUFF\0\0\0\x18\0\0\0\x18\0\0\x04\x18".to_vec();
        huff.resize(24, 0);
        // one bit is enough to know: the highest code of one bit is 1
        (0..256).for_each(|_| huff.extend((1u32 << 8 | 0x80 | 1).to_be_bytes()));
        (0..32).for_each(|_| huff.extend([0; 8]));
        let mut cdic = b"CDIC\0\0\0\x10\0\0\0\x02\0\0\0\x01".to_vec();
        // where each phrase stands, counted from here: phrase 0 is packed ("11", six bits too many), phrase 1 is "ab"
        cdic.extend([0, 4, 0, 7, 0, 1, 0xC0, 0x80, 2, b'a', b'b']);
        let mut h = Huff::new(&[&huff, &cdic]).unwrap();
        assert_eq!(h.phrases, vec![(vec![0xC0], false), (b"ab".to_vec(), true)]);
        let mut out = vec![];
        // code 1 is the highest and so the first phrase, code 0 the second
        h.unpack(&[0b0000_0000], &mut out, 0);
        assert_eq!(out, b"abababababababab");
        assert!(Huff::new(&[b"HUFF"]).is_none() && Huff::new(&[]).is_none());
        // a phrase made of itself ends
        h.unpack(&[0xFF], &mut vec![], 0);
    }

    #[test]
    fn a_font_is_unpacked_and_unmixed() {
        use std::io::Write;
        let plain = [&[0u8, 1, 0, 0][..], &[7; 2000]].concat();
        let mut z = flate2::write::ZlibEncoder::new(vec![], flate2::Compression::fast());
        z.write_all(&plain).unwrap();
        let mut v = z.finish().unwrap();
        v.iter_mut().take(1040).enumerate().for_each(|(i, b)| *b ^= [3, 5, 9][i % 3]);
        let mut r = b"FONT".to_vec();
        [2004u32, 3, 27, 3, 24].iter().for_each(|n| r.extend(n.to_be_bytes()));
        r.extend([3, 5, 9]);
        r.extend(v);
        assert_eq!(font(&r).unwrap(), plain);
        let b = Book { all: &[], files: vec![b"no", &r], head: Head::default() };
        let mut m = Made::default();
        assert_eq!(b.fonts("a { src: url(kindle:embed:0002?mime=application/x-font-ttf) } b { src: url(kindle:embed:0009) }", &mut m), "a { src: url(i0.ttf) } b { src: url(none) }");
    }

    /// KF8: a frame with two pieces in it, a link by piece and place, a style sheet, and the contents.
    #[test]
    fn a_new_book_in_pieces() {
        let frame = "<html><head><link rel=\"stylesheet\" href=\"kindle:flow:0001?mime=text/css\"/></head><body class=\"b\"></body></html>";
        let one = "<h1 aid=\"1\">One</h1><p>Call me<sup><a href=\"kindle:pos:fid:0001:off:0000000000\">1</a></sup> so.</p>";
        let two = "<p><a href=\"kindle:pos:fid:0000:off:000000000U\">1</a> A whaler.</p>";
        assert_eq!(one.find("<sup>"), Some(30));
        let css = "p { color: red }";
        let text = [frame, one, two, css].concat();
        let main = text.len() - css.len();
        let into = frame.find("</body>").unwrap();
        // a number, seven bits a byte
        let v = |n: usize| if n < 128 { vec![n as u8 | 0x80] } else { vec![(n >> 7) as u8, (n & 0x7F) as u8 | 0x80] };
        let list = |tags: &[u8], lines: &[(String, u8, Vec<usize>)], names: &[u8]| {
            let mut first = b"INDX".to_vec();
            first.resize(192, 0);
            first[4..8].copy_from_slice(&192u32.to_be_bytes());
            first[24..28].copy_from_slice(&1u32.to_be_bytes());
            first[52..56].copy_from_slice(&u32::from(!names.is_empty()).to_be_bytes());
            first.extend(b"TAGX");
            first.extend((12 + tags.len() as u32).to_be_bytes());
            first.extend(1u32.to_be_bytes());
            first.extend(tags);
            let mut r = b"INDX".to_vec();
            r.resize(192, 0);
            let mut at = vec![];
            for (name, has, values) in lines {
                at.push(r.len() as u16);
                r.push(name.len() as u8);
                r.extend(name.bytes());
                r.push(*has);
                values.iter().for_each(|&n| r.extend(v(n)));
            }
            let start = r.len() as u32;
            r[20..24].copy_from_slice(&start.to_be_bytes());
            r[24..28].copy_from_slice(&(lines.len() as u32).to_be_bytes());
            r.extend(b"IDXT");
            at.iter().for_each(|a| r.extend(a.to_be_bytes()));
            vec![first, r]
        };
        let mut all = vec![head(&[(36, 8), (192, 2), (248, 3), (252, 5), (244, 7), (108, 10)], 1, 1, &[(503, b"New")]), text.into_bytes()];
        let mut fdst = b"FDST\0\0\0\x0c\0\0\0\x02".to_vec();
        [0, main, main, main + css.len()].iter().for_each(|&n| fdst.extend((n as u32).to_be_bytes()));
        all.push(fdst);
        all.extend(list(&[6, 2, 1, 0, 0, 0, 0, 1], &[(format!("{into:010}"), 1, vec![0, one.len()]), (format!("{:010}", into + one.len()), 1, vec![one.len(), two.len()])], b""));
        all.extend(list(&[1, 1, 1, 0, 6, 2, 2, 0, 0, 0, 0, 1], &[("SKEL0".into(), 3, vec![2, 0, frame.len()])], b""));
        all.extend(list(&[3, 1, 1, 0, 6, 2, 2, 0, 0, 0, 0, 1], &[("0".into(), 3, vec![0, 0, 0])], b"x"));
        all.push([&v(9)[..], b"First One"].concat());
        let m = read(&pdb(&all)).unwrap();
        assert_eq!((m.title.as_str(), m.css.trim()), ("New", css));
        assert!(m.body.starts_with("<div class=\"b\"><h1 aid=\"1\">"), "{}", m.body);
        let t = text_of(&m);
        assert_eq!((t.words.join(" "), t.marks.clone()), ("One Call me so. A whaler.".to_string(), vec![(0, "First One".to_string())]));
        assert_eq!((t.refs.len(), t.notes), (1, vec![(4, 6)]));
    }

    #[test]
    fn packed_text() {
        let mut out = vec![];
        // "abc", then three letters from three back, a space with a letter, and two letters as they are
        palmdoc(&[b'a', b'b', b'c', 0x80, 0x18, b'x' ^ 0x80, 2, 0xC3, 0xA9], &mut out);
        assert_eq!(String::from_utf8(out).unwrap(), "abcabc xé");
        assert_eq!(without_tails(b"text\x81ab\x83", 0b10), b"text\x81");
        assert_eq!(without_tails(b"textab\x01", 0b1), b"texta");
    }
}
