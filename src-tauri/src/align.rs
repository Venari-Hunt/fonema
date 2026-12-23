//! Book text alignment: the book's own words (spelling, names, punctuation) with the
//! transcript's timing and speakers. Unique three-word runs found in both texts anchor the
//! match; the stretches between anchors are matched word by word (longest common
//! subsequence); book words the transcript missed share the time around them.

use crate::library::{Chapter, Word};
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

/// What the match found, for the library badge.
pub struct Matched {
    pub words: Vec<Word>,
    /// Share of the book's words in the spoken stretch that the transcript heard (0 to 1).
    pub share: f64,
    /// The book's own chapters, timed where their first words are heard.
    pub chapters: Vec<Chapter>,
    /// Word ranges (start, end exclusive) the transcript did not hear, timed by sharing the time around them: where the
    /// glow can drift (docs/sync-fix.md, step 2).
    pub guessed: Vec<(usize, usize)>,
    /// Words a paragraph of the book starts at; empty when the file doesn't tell (a PDF).
    pub paras: Vec<usize>,
}

/// Everything a book file gives besides its words (owner, 2026-12-21: "getting the data out of the epub").
#[derive(Default)]
pub struct BookText {
    pub words: Vec<String>,
    /// First word of each paragraph, heading or list item, in order.
    pub paras: Vec<usize>,
    /// Table of contents: (index of the entry's first word, title), in reading order.
    pub marks: Vec<(usize, String)>,
    pub title: String,
    pub author: String,
    /// Cover image bytes and the file extension to save them with.
    pub cover: Option<(Vec<u8>, String)>,
}

// ---------- reading the book ----------

/// The book's words, and from an EPUB its title, author, cover and table of contents.
pub fn book_text(path: &Path) -> Result<BookText, String> {
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if ext == "epub" {
        return epub_book(path);
    }
    let mut book = BookText::default();
    let text = match ext.as_str() {
        "txt" => {
            let bytes = std::fs::read(path).map_err(|e| format!("Couldn’t read the book text: {e}"))?;
            // plain-text books mark italics as _word_
            let text = decode_text(&bytes).replace('_', "").replace("\r\n", "\n");
            push_tokens(&mut book, &text.replace("\n\n", PARA));
            return Ok(book);
        }
        "pdf" => pdf_text(path)?,
        _ => return Err("This book text format isn’t supported.".into()),
    };
    book.words = tokens(&text);
    Ok(book)
}

/// UTF-8 (with or without BOM), else Windows-1252 as most old TXT books are.
fn decode_text(bytes: &[u8]) -> String {
    let b = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(b) {
        Ok(s) => s.to_string(),
        Err(_) => b.iter().map(|&c| c as char).collect(),
    }
}

/// Splits on whitespace; a token with no letters or digits (a dash, a lone quote) joins the word before.
fn tokens(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in text.split_whitespace() {
        if norm(t).is_empty() {
            if let Some(last) = out.last_mut() {
                last.push_str(t);
                continue;
            }
        }
        out.push(t.to_string());
    }
    out
}

fn pdf_text(path: &Path) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("Couldn’t read the PDF: {e}"))?;
    // the PDF reader panics on some broken files: treat that as "no text"
    let text = std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem(&bytes))
        .map_err(|_| "This PDF couldn’t be read; the transcript is kept.".to_string())?
        .map_err(|_| "This PDF couldn’t be read; the transcript is kept.".to_string())?;
    if text.split_whitespace().count() < 50 {
        return Err("This PDF has no text to read (it may be scanned pages); the transcript is kept.".into());
    }
    Ok(pdf_clean(&text))
}

/// Page text joined back into running text: words split at a line end are rejoined,
/// and lines that are only a page number are dropped.
fn pdf_clean(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for line in text.lines() {
        let l = line.trim();
        if l.is_empty() || l.chars().all(|c| c.is_ascii_digit()) {
            out.push('\n');
            continue;
        }
        if out.ends_with('-') && l.starts_with(|c: char| c.is_lowercase()) {
            out.pop();
        } else {
            out.push('\n');
        }
        out.push_str(l);
    }
    out
}

fn epub_book(path: &Path) -> Result<BookText, String> {
    let f = std::fs::File::open(path).map_err(|e| format!("Couldn’t open the EPUB: {e}"))?;
    let mut zip = zip::ZipArchive::new(f).map_err(|_| "This EPUB couldn’t be opened.".to_string())?;
    let mut bytes = |name: &str| -> Option<Vec<u8>> {
        let mut v = Vec::new();
        zip.by_name(name).ok()?.read_to_end(&mut v).ok()?;
        Some(v)
    };
    let mut read = |name: &str| bytes(name).map(|v| String::from_utf8_lossy(&v).into_owned());
    let container = read("META-INF/container.xml").ok_or("This EPUB has no container.")?;
    let opf_path = attr_of(&container, "rootfile", "full-path").ok_or("This EPUB has no package file.")?;
    let opf = read(&opf_path).ok_or("This EPUB’s package file is missing.")?;
    let base = dir_of(&opf_path);
    // manifest: id -> (full path, properties)
    let mut items: HashMap<String, (String, String)> = HashMap::new();
    for tag in tags(&opf, "item") {
        if let (Some(id), Some(href)) = (attr(tag, "id"), attr(tag, "href")) {
            items.insert(id, (resolve(&base, &href), attr(tag, "properties").unwrap_or_default()));
        }
    }
    let mut book = BookText { title: inner(&opf, "dc:title"), author: inner(&opf, "dc:creator"), ..Default::default() };
    // the words, page by page, remembering where each page starts
    let mut pages: Vec<(String, usize, String)> = vec![];
    for tag in tags(&opf, "itemref") {
        let Some((full, _)) = attr(tag, "idref").and_then(|id| items.get(&id).cloned()) else { continue };
        let Some(page) = read(&full) else { continue };
        let start = book.words.len();
        push_tokens(&mut book, &html_text(&page));
        pages.push((full, start, page));
    }
    if book.words.is_empty() {
        return Err("No text was found in this EPUB.".into());
    }
    // table of contents: EPUB 3 nav, else the EPUB 2 NCX
    let nav = items.values().find(|(_, props)| props.split_whitespace().any(|x| x == "nav")).map(|(f, _)| f.clone());
    let ncx = attr_of(&opf, "spine", "toc").and_then(|id| items.get(&id).map(|(f, _)| f.clone()));
    let entries: Vec<(String, String)> = match (nav.and_then(|f| read(&f).map(|t| (f, t))), ncx.and_then(|f| read(&f).map(|t| (f, t)))) {
        (Some((f, t)), _) => toc_links(&t).into_iter().map(|(href, title)| (resolve(&dir_of(&f), &href), title)).collect(),
        (None, Some((f, t))) => ncx_points(&t).into_iter().map(|(href, title)| (resolve(&dir_of(&f), &href), title)).collect(),
        _ => vec![],
    };
    for (target, title) in entries {
        let (file, frag) = target.split_once('#').map(|(a, b)| (a.to_string(), Some(b.to_string()))).unwrap_or((target.clone(), None));
        let Some((_, start, page)) = pages.iter().find(|p| p.0 == file) else { continue };
        let at = match frag.and_then(|id| page.find(&format!("id=\"{id}\"")).or_else(|| page.find(&format!("id='{id}'")))) {
            Some(pos) => start + tokens(&html_text(&page[..page[..pos].rfind('<').unwrap_or(pos)])).len(),
            None => *start,
        };
        let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
        if !title.is_empty() {
            book.marks.push((at, title));
        }
    }
    book.marks.sort_by_key(|m| m.0);
    // cover: the item marked cover-image (EPUB 3), else the one the "cover" meta names (EPUB 2)
    let cover = items.values().find(|(_, props)| props.split_whitespace().any(|x| x == "cover-image")).map(|(f, _)| f.clone()).or_else(|| {
        tags(&opf, "meta").into_iter().find(|t| attr(t, "name").as_deref() == Some("cover")).and_then(|t| attr(t, "content")).and_then(|id| items.get(&id).map(|(f, _)| f.clone()))
    });
    if let Some(f) = cover {
        let ext = f.rsplit('.').next().unwrap_or("jpg").to_lowercase();
        if ["jpg", "jpeg", "png", "webp", "gif"].contains(&ext.as_str()) {
            book.cover = bytes(&f).map(|v| (v, ext));
        }
    }
    Ok(book)
}

/// Between two paragraphs in a book's text (Unicode's paragraph separator, which also counts as a space).
const PARA: &str = "\u{2029}";

/// Adds a page's tokens and where its paragraphs start. One without a single word ("* * *") is an ornament: left out.
fn push_tokens(book: &mut BookText, text: &str) {
    for para in text.split(PARA) {
        let mut t = tokens(para);
        if norm(&t.concat()).is_empty() {
            continue;
        }
        // a paragraph that opens on a lone mark (a dash, a quote) gives it to its first word
        if t.len() > 1 && norm(&t[0]).is_empty() {
            let mark = t.remove(0);
            t[0].insert_str(0, &mark);
        }
        book.paras.push(book.words.len());
        book.words.append(&mut t);
    }
}

fn dir_of(path: &str) -> String {
    path.rfind('/').map(|i| path[..=i].to_string()).unwrap_or_default()
}

/// A link's target as a path inside the EPUB: relative to its file's folder, "../" folded, "%20" decoded.
fn resolve(dir: &str, href: &str) -> String {
    let href = href.replace("%20", " ");
    let mut parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    for p in href.split('/') {
        match p {
            ".." => { parts.pop(); }
            "." | "" => {}
            _ => parts.push(p),
        }
    }
    parts.join("/")
}

/// Text inside the first <name ...>…</name>, entities decoded.
fn inner(s: &str, name: &str) -> String {
    let Some(i) = s.find(&format!("<{name}")) else { return String::new() };
    let Some(open) = s[i..].find('>') else { return String::new() };
    let from = i + open + 1;
    let Some(len) = s[from..].find(&format!("</{name}>")) else { return String::new() };
    entities(s[from..from + len].trim()).trim().to_string()
}

/// (href, text) of each link in the nav's table of contents.
fn toc_links(nav: &str) -> Vec<(String, String)> {
    let lower = nav.to_lowercase();
    let toc = lower.find("toc").and_then(|i| lower[..i].rfind("<nav")).unwrap_or(0);
    let end = lower[toc..].find("</nav>").map(|e| toc + e).unwrap_or(nav.len());
    let part = &nav[toc..end];
    let mut out = vec![];
    let mut rest = part;
    while let Some(i) = rest.find("<a") {
        let after = &rest[i..];
        let Some(gt) = after.find('>') else { break };
        let href = attr(&after[2..gt], "href");
        let close = after.find("</a>").unwrap_or(after.len());
        if let Some(h) = href {
            out.push((h, html_text(&format!("<body>{}</body>", &after[gt + 1..close.max(gt + 1)])).trim().to_string()));
        }
        rest = &after[close.min(after.len())..];
        if rest.len() == after.len() { break; }
    }
    out
}

/// (src, label) of each navPoint of an NCX, in document order.
fn ncx_points(ncx: &str) -> Vec<(String, String)> {
    let mut out = vec![];
    let mut rest = ncx;
    while let Some(i) = rest.find("<navPoint") {
        rest = &rest[i + 9..];
        let label = inner(rest, "text");
        let src = attr_of(rest, "content", "src");
        if let Some(src) = src {
            out.push((src, label));
        }
    }
    out
}

/// Every `<name ...>` tag's inside, in order.
fn tags<'a>(s: &'a str, name: &str) -> Vec<&'a str> {
    let open = format!("<{name}");
    let mut out = Vec::new();
    let mut rest = s;
    while let Some(i) = rest.find(&open) {
        let after = &rest[i + open.len()..];
        if after.starts_with(|c: char| c.is_whitespace() || c == '/' || c == '>') {
            let end = after.find('>').unwrap_or(after.len());
            out.push(&after[..end]);
            rest = &after[end..];
        } else {
            rest = after;
        }
    }
    out
}

fn attr(tag: &str, name: &str) -> Option<String> {
    for q in ['"', '\''] {
        let key = format!("{name}={q}");
        let mut from = 0;
        while let Some(i) = tag[from..].find(&key) {
            let at = from + i;
            if at == 0 || tag[..at].ends_with(|c: char| c.is_whitespace()) {
                let v = &tag[at + key.len()..];
                return v.find(q).map(|e| v[..e].to_string());
            }
            from = at + key.len();
        }
    }
    None
}

fn attr_of(s: &str, tag: &str, name: &str) -> Option<String> {
    tags(s, tag).into_iter().find_map(|t| attr(t, name))
}

/// Visible text of an XHTML page: head, scripts and styles dropped, tags removed, entities decoded.
/// Tags inside a line of text leave no trace, or a drop cap (`<span>P</span>aul`) would split its word in two; the rest
/// (p, div, h1, li…) end a paragraph.
fn html_text(page: &str) -> String {
    const INLINE: [&str; 27] = ["a", "abbr", "b", "bdi", "bdo", "big", "cite", "code", "data", "del", "dfn", "em", "font", "i", "ins", "kbd", "mark", "q", "s", "samp", "small", "span", "strong", "tt", "u", "var", "wbr"];
    const SPACE: [&str; 6] = ["br", "img", "sub", "sup", "td", "th"];
    let lower = page.to_lowercase();
    let body = lower.find("<body").map(|i| &page[i..]).unwrap_or(page);
    let mut out = String::with_capacity(body.len());
    let mut skip_until: Option<&str> = None;
    let mut i = 0;
    let b = body.as_bytes();
    while i < b.len() {
        if let Some(end) = skip_until {
            match body[i..].to_lowercase().find(end) {
                Some(j) => {
                    i += j + end.len();
                    skip_until = None;
                    continue;
                }
                None => break,
            }
        }
        if b[i] == b'<' {
            let end = body[i..].find('>').map(|j| i + j + 1).unwrap_or(b.len());
            let tag = body[i..end].to_lowercase();
            if tag.starts_with("<script") {
                skip_until = Some("</script>");
            } else if tag.starts_with("<style") {
                skip_until = Some("</style>");
            }
            let name: String = tag.trim_start_matches(['<', '/']).chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
            if SPACE.contains(&name.as_str()) {
                out.push(' ');
            } else if !name.is_empty() && !INLINE.contains(&name.as_str()) {
                out.push_str(PARA);
            }
            i = end;
        } else {
            let next = body[i..].find('<').map(|j| i + j).unwrap_or(b.len());
            out.push_str(&entities(&body[i..next]));
            i = next;
        }
    }
    out
}

fn entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        let after = &rest[i + 1..];
        let Some(end) = after.find(';').filter(|&e| e <= 10) else {
            out.push('&');
            rest = after;
            continue;
        };
        let name = &after[..end];
        let ch = match name {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            "mdash" => Some('—'),
            "ndash" => Some('–'),
            "hellip" => Some('…'),
            "lsquo" => Some('‘'),
            "rsquo" => Some('’'),
            "ldquo" => Some('“'),
            "rdquo" => Some('”'),
            _ if name.starts_with("#x") || name.starts_with("#X") => u32::from_str_radix(&name[2..], 16).ok().and_then(char::from_u32),
            _ if name.starts_with('#') => name[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        match ch {
            Some(c) => out.push(c),
            None => {
                out.push('&');
                out.push_str(name);
                out.push(';');
            }
        }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out
}

// ---------- matching ----------

/// Lowercase letters and digits only, accents folded, so "Holmes," and "holmes" match.
fn norm(w: &str) -> String {
    w.chars()
        .flat_map(|c| c.to_lowercase())
        .filter_map(|c| {
            let c = match c {
                'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
                'é' | 'è' | 'ê' | 'ë' => 'e',
                'í' | 'ì' | 'î' | 'ï' => 'i',
                'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
                'ú' | 'ù' | 'û' | 'ü' => 'u',
                'ç' => 'c',
                'ñ' => 'n',
                c => c,
            };
            c.is_alphanumeric().then_some(c)
        })
        .collect()
}

/// Pairs (transcript index, book index), rising in both.
fn match_ranges(a: &[String], b: &[String], a0: usize, a1: usize, b0: usize, b1: usize, out: &mut Vec<(usize, usize)>) {
    if a0 >= a1 || b0 >= b1 {
        return;
    }
    let (na, nb) = (a1 - a0, b1 - b0);
    if na * nb <= 1_500_000 {
        lcs(a, b, a0, a1, b0, b1, out);
        return;
    }
    for n in [3usize, 2, 1] {
        let anchors = anchors(a, b, a0, a1, b0, b1, n);
        if anchors.is_empty() {
            continue;
        }
        let (mut pa, mut pb) = (a0, b0);
        for (x, y) in anchors {
            match_ranges(a, b, pa, x, pb, y, out);
            for k in 0..n {
                out.push((x + k, y + k));
            }
            pa = x + n;
            pb = y + n;
        }
        match_ranges(a, b, pa, a1, pb, b1, out);
        return;
    }
}

/// Starts of n-word runs found exactly once in each range, kept in a chain that rises in both.
fn anchors(a: &[String], b: &[String], a0: usize, a1: usize, b0: usize, b1: usize, n: usize) -> Vec<(usize, usize)> {
    if a1 - a0 < n || b1 - b0 < n {
        return vec![];
    }
    fn count(s: &[String], lo: usize, hi: usize, n: usize) -> HashMap<&[String], (usize, usize)> {
        let mut m: HashMap<&[String], (usize, usize)> = HashMap::new();
        for i in lo..=hi - n {
            let e = m.entry(&s[i..i + n]).or_insert((0, i));
            e.0 += 1;
        }
        m
    }
    let ca = count(a, a0, a1, n);
    let cb = count(b, b0, b1, n);
    let mut pairs: Vec<(usize, usize)> = ca
        .iter()
        .filter(|(_, (k, _))| *k == 1)
        .filter_map(|(g, (_, i))| cb.get(g).filter(|(k, _)| *k == 1).map(|(_, j)| (*i, *j)))
        .collect();
    pairs.sort();
    // keep the longest chain rising in b, and drop runs that overlap the one before
    let chain = rising(&pairs);
    let mut out: Vec<(usize, usize)> = Vec::new();
    for p in chain {
        if out.last().is_none_or(|l| p.0 >= l.0 + n && p.1 >= l.1 + n) {
            out.push(p);
        }
    }
    out
}

/// Longest subsequence of pairs (already sorted by .0) whose .1 rises.
fn rising(pairs: &[(usize, usize)]) -> Vec<(usize, usize)> {
    let mut tails: Vec<usize> = Vec::new();
    let mut prev = vec![usize::MAX; pairs.len()];
    for (i, p) in pairs.iter().enumerate() {
        let k = tails.partition_point(|&t| pairs[t].1 < p.1);
        if k > 0 {
            prev[i] = tails[k - 1];
        }
        if k == tails.len() {
            tails.push(i);
        } else {
            tails[k] = i;
        }
    }
    let mut out = Vec::new();
    let mut at = tails.last().copied().unwrap_or(usize::MAX);
    while at != usize::MAX {
        out.push(pairs[at]);
        at = prev[at];
    }
    out.reverse();
    out
}

fn lcs(a: &[String], b: &[String], a0: usize, a1: usize, b0: usize, b1: usize, out: &mut Vec<(usize, usize)>) {
    let (na, nb) = (a1 - a0, b1 - b0);
    let w = nb + 1;
    let mut t = vec![0u32; (na + 1) * w];
    for i in (0..na).rev() {
        for j in (0..nb).rev() {
            t[i * w + j] = if !a[a0 + i].is_empty() && a[a0 + i] == b[b0 + j] {
                t[(i + 1) * w + j + 1] + 1
            } else {
                t[(i + 1) * w + j].max(t[i * w + j + 1])
            };
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < na && j < nb {
        if !a[a0 + i].is_empty() && a[a0 + i] == b[b0 + j] {
            out.push((a0 + i, b0 + j));
            i += 1;
            j += 1;
        } else if t[(i + 1) * w + j] >= t[i * w + j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
}

/// The parts of the chain where the two texts move together: a book that holds more than the audio (a whole book for one
/// chapter) keeps only the spoken stretches. Every solid stretch is kept, not only the longest (owner, 2026-12-21: Dune's
/// audio skips 455 words of the book at 1:15:08, and keeping the longest stretch threw away the whole first hour).
fn dense(pairs: &[(usize, usize)]) -> Vec<(usize, usize)> {
    const MIN_PAIRS: usize = 100;
    let mut segs: Vec<(usize, usize)> = vec![];
    let mut start = 0;
    for i in 1..=pairs.len() {
        let breaks = i == pairs.len() || {
            let (da, db) = (pairs[i].0 - pairs[i - 1].0, pairs[i].1 - pairs[i - 1].1);
            db > 5 * da + 200 || da > 5 * db + 200
        };
        if breaks {
            segs.push((start, i));
            start = i;
        }
    }
    let longest = segs.iter().map(|s| s.1 - s.0).max().unwrap_or(0);
    let solid = |&(s, e): &(usize, usize)| {
        let n = e - s;
        let span = pairs[e - 1].1 - pairs[s].1 + 1;
        n == longest || (n >= MIN_PAIRS && n as f64 / span as f64 >= 0.5)
    };
    segs.iter().filter(|s| solid(s)).flat_map(|&(s, e)| pairs[s..e].iter().copied()).collect()
}

/// Starts and ends the match on five words heard in a row exactly as written: scattered
/// small words ("the", "is") matched inside a front page or a licence never open the book.
fn solid_edges(pairs: &[(usize, usize)]) -> &[(usize, usize)] {
    const RUN: usize = 5;
    let run_at = |i: usize| (1..RUN).all(|k| pairs[i + k].0 == pairs[i].0 + k && pairs[i + k].1 == pairs[i].1 + k);
    if pairs.len() < RUN {
        return &pairs[..0];
    }
    let Some(lo) = (0..=pairs.len() - RUN).find(|&i| run_at(i)) else { return &pairs[..0] };
    let hi = (lo..=pairs.len() - RUN).rev().find(|&i| run_at(i)).unwrap_or(lo) + RUN;
    &pairs[lo..hi]
}

/// The book's words with the transcript's timing. None when too little matched to trust.
pub fn align(heard: &[Word], book: &[String], marks: &[(usize, String)], starts: &[usize]) -> Option<Matched> {
    let a: Vec<String> = heard.iter().map(|w| norm(&w.0)).collect();
    let b: Vec<String> = book.iter().map(|w| norm(w)).collect();
    let mut pairs = Vec::new();
    match_ranges(&a, &b, 0, a.len(), 0, b.len(), &mut pairs);
    let pairs = dense(&pairs);
    let pairs = solid_edges(&pairs);
    let (first, last) = (*pairs.first()?, *pairs.last()?);
    let span = last.1 - first.1 + 1;
    let share = pairs.len() as f64 / span as f64;
    if pairs.len() < 20 || share < 0.5 {
        return None;
    }

    let mut out: Vec<Word> = heard[..first.0].to_vec();
    let mut guessed = Vec::new();
    // a paragraph starts where the words come from another one than the word before: its own first word may not be heard
    let (mut paras, mut open) = (vec![], None);
    let mut place = |y: usize, at: usize| {
        let p = Some(starts.partition_point(|&s| s <= y));
        if p != open && !starts.is_empty() {
            paras.push(at);
            open = p;
        }
    };
    for k in 0..pairs.len() {
        let (x, y) = pairs[k];
        let h = &heard[x];
        place(y, out.len());
        out.push((book[y].clone(), h.1, h.2, h.3));
        let Some(&(nx, ny)) = pairs.get(k + 1) else { break };
        let gap_a = &heard[x + 1..nx];
        let gap_b = &book[y + 1..ny];
        if gap_b.is_empty() {
            // the reader said more than the book holds (an intro, a correction): keep it
            if gap_a.len() > 3 {
                out.extend_from_slice(gap_a);
            }
            continue;
        }
        if gap_b.len() > 3 * gap_a.len() + 20 {
            // the audio skipped this part of the book (a footnote, a table)
            out.extend_from_slice(gap_a);
            continue;
        }
        // heard words can overlap a little (an end past the next start): never run past the next word
        let next_t = heard[nx].1;
        let (t0, t1) = match (gap_a.first(), gap_a.last()) {
            (Some(f), Some(l)) => (f.1.min(next_t), l.2.min(next_t)),
            _ => (h.2.min(next_t), next_t),
        };
        let chars: Vec<f64> = gap_b.iter().map(|w| w.chars().count().max(1) as f64).collect();
        let total: f64 = chars.iter().sum();
        let mut t = t0;
        guessed.push((out.len(), out.len() + gap_b.len()));
        for (i, w) in gap_b.iter().enumerate() {
            let d = (t1 - t0) * chars[i] / total;
            let spk = if gap_a.is_empty() { h.3 } else { gap_a[(i * gap_a.len() / gap_b.len()).min(gap_a.len() - 1)].3 };
            place(y + 1 + i, out.len());
            out.push((w.clone(), t, t + d, spk));
            t += d;
        }
    }
    // what is read after the book ends
    if !starts.is_empty() && last.0 + 1 < heard.len() {
        paras.push(out.len());
    }
    out.extend_from_slice(&heard[last.0 + 1..]);
    fix_names(&mut out, book);
    let chapters = chapters_at(heard, pairs, marks);
    Some(Matched { words: out, share, chapters, guessed, paras })
}

/// Heard words left in (an intro, a stretch the matcher couldn't place) still carry the transcriber's guesses at names
/// ("Harkonans", "Sardakar"). A word the book never uses takes the spelling of a name the book uses at least 3 times when
/// they differ by about a letter in four: 20 right spellings make the 21st one wrong (owner, 2026-12-21).
fn fix_names(words: &mut [Word], book: &[String]) {
    let mut seen: HashMap<String, HashMap<&str, usize>> = HashMap::new();
    for w in book {
        let n = norm(w);
        if !n.is_empty() {
            *seen.entry(n).or_default().entry(w.trim_matches(|c: char| !c.is_alphanumeric())).or_default() += 1;
        }
    }
    let names: Vec<(Vec<char>, String)> = seen
        .iter()
        .filter(|(n, forms)| forms.values().sum::<usize>() >= 3 && n.chars().count() >= 4)
        .filter_map(|(n, forms)| name_form(forms).map(|f| (n.chars().collect(), f)))
        .collect();
    for w in words.iter_mut() {
        let n = norm(&w.0);
        if n.chars().count() < 4 || seen.contains_key(&n) {
            continue;
        }
        let h: Vec<char> = n.chars().collect();
        let best = names
            .iter()
            .filter(|(c, _)| c.len().abs_diff(h.len()) <= h.len() / 4 + 1)
            .map(|(c, form)| (edits(&h, c), form))
            .min_by_key(|(d, _)| *d);
        if let Some((d, form)) = best {
            if d * 4 <= h.len().max(4) {
                let lead: String = w.0.chars().take_while(|c| !c.is_alphanumeric()).collect();
                let tail: String = w.0.chars().rev().take_while(|c| !c.is_alphanumeric()).collect::<Vec<_>>().into_iter().rev().collect();
                w.0 = format!("{lead}{form}{tail}");
            }
        }
    }
}

/// The book's usual spelling of a name (a word capitalized nine times in ten), never a heading's all-caps.
fn name_form(forms: &HashMap<&str, usize>) -> Option<String> {
    let caps = |f: &str| f.chars().any(|c| c.is_lowercase());
    let (f, _) = forms.iter().filter(|(f, _)| caps(f)).max_by_key(|(f, k)| (**k, std::cmp::Reverse(**f)))?;
    let upper = |f: &str| f.chars().next().is_some_and(|c| c.is_uppercase());
    let capped: usize = forms.iter().filter(|(f, _)| upper(f)).map(|(_, k)| k).sum();
    // a name is capitalized nearly everywhere; "It'll" is only at the start of sentences
    (upper(f) && capped * 10 >= forms.values().sum::<usize>() * 9).then(|| f.to_string())
}

fn edits(a: &[char], b: &[char]) -> usize {
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut prev = row[0];
        row[0] = i;
        for j in 1..=b.len() {
            let cur = row[j];
            row[j] = (prev + (a[i - 1] != b[j - 1]) as usize).min(row[j] + 1).min(row[j - 1] + 1);
            prev = cur;
        }
    }
    row[b.len()]
}

/// Each table-of-contents entry, timed where its first words are heard. Entries the audio skips (a cover, a copyright page)
/// are left out; entries heard within 20 s of each other ("Book One", then "Chapter 1") make one chapter; what comes before
/// the first one (the audiobook's opening) becomes "Intro".
fn chapters_at(heard: &[Word], pairs: &[(usize, usize)], marks: &[(usize, String)]) -> Vec<Chapter> {
    const SKIP: [&str; 13] = ["cover", "title page", "copyright", "dedication", "contents", "table of contents", "also by", "about the author", "praise", "acknowledg", "next reads", "newsletter", "epigraph"];
    let mut out: Vec<Chapter> = vec![];
    for (k, (at, title)) in marks.iter().enumerate() {
        let low = title.to_lowercase();
        if SKIP.iter().any(|x| low.starts_with(x)) {
            continue;
        }
        let next = marks.get(k + 1).map(|m| m.0).unwrap_or(usize::MAX);
        let i = pairs.partition_point(|p| p.1 < *at);
        let Some(&(x, y)) = pairs.get(i) else { continue };
        // the entry's first words must be heard before the next entry starts, and near its heading
        if y >= next.max(*at + 1) || y > at + 300 {
            continue;
        }
        let t = heard[x].1;
        if let Some(last) = out.last_mut() {
            if t < last.start + 20.0 {
                last.title = format!("{} · {}", last.title, title);
                continue;
            }
        }
        out.push(Chapter { title: title.clone(), start: t });
    }
    if out.len() < 2 {
        return vec![];
    }
    if out[0].start > 1.0 {
        out.insert(0, Chapter { title: "Intro".into(), start: 0.0 });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn heard(text: &str) -> Vec<Word> {
        text.split_whitespace().enumerate().map(|(i, w)| (w.to_string(), i as f64, i as f64 + 0.5, 0)).collect()
    }

    #[test]
    fn book_spelling_with_heard_timing() {
        let book = tokens(&"Sherlock Holmes took his bottle from the corner of the mantelpiece, and his hypodermic syringe from its neat morocco case. ".repeat(3));
        let mut h = heard(&"sherlock holmes took his bottle from the corner of the mantel piece and his hypodermic syringe from its neat morocco case".repeat(3).replace("casesherlock", "case sherlock"));
        h[3].3 = 1;
        let m = align(&h, &book, &[], &[]).expect("matched");
        assert_eq!(m.words[0].0, "Sherlock");
        assert_eq!(m.words[3], ("his".to_string(), 3.0, 3.5, 1));
        assert!(m.words.iter().any(|w| w.0 == "mantelpiece,"));
        assert!(m.share > 0.9);
        assert!(m.words.windows(2).all(|p| p[1].1 >= p[0].1));
    }

    #[test]
    fn marks_the_words_whose_timing_was_guessed() {
        let story = "it was the best of times it was the worst of times it was the age of wisdom it was the age of foolishness it was the epoch of belief";
        // the transcript missed "worst of" in the book's "the worst of times"
        let book = tokens(story);
        let h = heard(&story.replacen("worst of ", "", 1));
        let m = align(&h, &book, &[], &[]).expect("matched");
        assert_eq!(m.guessed.len(), 1);
        let (a, b) = m.guessed[0];
        let got: Vec<&str> = m.words[a..b].iter().map(|w| w.0.as_str()).collect();
        assert_eq!(got, ["worst", "of"]);
    }

    #[test]
    fn keeps_only_the_spoken_stretch_and_the_intro() {
        let filler: String = (0..3000).map(|i| format!("w{i} ")).collect();
        let story = "it was the best of times it was the worst of times it was the age of wisdom it was the age of foolishness it was the epoch of belief";
        let book = tokens(&format!("This eBook is for the use of anyone. {filler}{story} {filler}"));
        let h = heard(&format!("this is a librivox recording {story}"));
        let m = align(&h, &book, &[], &[]).expect("matched");
        assert_eq!(m.words[0].0, "this");
        assert_eq!(m.words.len(), h.len());
    }

    #[test]
    fn times_keep_rising_when_heard_words_overlap() {
        let text: String = (0..40).map(|i| format!("w{i} ")).collect();
        let h: Vec<Word> = text.split_whitespace().enumerate().map(|(i, w)| (w.to_string(), i as f64, i as f64 + 1.3, 0)).collect();
        let book = tokens(&text.replace("w10 ", "w10 extra words "));
        let m = align(&h, &book, &[], &[]).expect("matched");
        assert_eq!(m.words.len(), 42);
        assert!(m.words.windows(2).all(|p| p[1].1 >= p[0].1));
    }

    #[test]
    fn too_little_in_common_keeps_the_transcript() {
        let book = tokens("completely different words here that never appear");
        assert!(align(&heard("hello there my friend how are you"), &book, &[], &[]).is_none());
    }

    #[test]
    fn misheard_names_take_the_book_spelling() {
        let book = tokens("The Harkonnens came. The Harkonnens left. Ask the Harkonnens, said Paul, and the Sardaukar. Sardaukar! Sardaukar.");
        let mut w: Vec<Word> = heard("harkonans and sardakar, said paul, than the hearth");
        fix_names(&mut w, &book);
        let t: Vec<&str> = w.iter().map(|w| w.0.as_str()).collect();
        assert_eq!(t, vec!["Harkonnens", "and", "Sardaukar,", "said", "paul,", "than", "the", "hearth"]);
    }

    #[test]
    fn pdf_lines_rejoin() {
        let t = tokens(&pdf_clean("the extra-\nordinary case of the\n12\nred-headed league"));
        assert_eq!(t, vec!["the", "extraordinary", "case", "of", "the", "red-headed", "league"]);
    }

    #[test]
    fn a_drop_cap_is_part_of_its_word() {
        let mut b = BookText::default();
        push_tokens(&mut b, &html_text("<body><h1>One</h1>\n<p><span class=\"cap\">P</span>aul <i>un</i>known,<sup>1</sup> he<br/>said.</p><p>* * *</p><p>— <b>Go</b>.</p></body>"));
        assert_eq!(b.words, vec!["One", "Paul", "unknown,", "1", "he", "said.", "—Go."]);
        assert_eq!(b.paras, vec![0, 1, 6]);
    }

    #[test]
    fn paragraphs_follow_the_book_into_the_match() {
        let story = "It was a warm night at the castle and the old stone kept its cold feeling. The old woman was let in by the side door and looked at him where he lay. Is he not small for his age she asked and his mother said yes.";
        let mut b = BookText::default();
        push_tokens(&mut b, &story.replace(". ", &format!(".{PARA}")));
        // the reader opens with two words of his own, skips "The old" and ends with a thank you
        let h = heard(&format!("chapter one {} thank you", story.to_lowercase().replace("the old woman", "woman")));
        let m = align(&h, &b.words, &[], &b.paras).expect("matched");
        let first: Vec<&str> = m.paras.iter().map(|&i| m.words[i].0.as_str()).collect();
        assert_eq!(first, vec!["It", "The", "Is", "thank"]);
        assert!(align(&h, &b.words, &[], &[]).unwrap().paras.is_empty());
    }

    #[test]
    fn html_and_tokens() {
        let page = "<html><head><title>x</title></head><body><p>“Which is it today,” I asked, &mdash; <i>morphine</i>&#8230;</p><script>var a;</script></body></html>";
        let t = tokens(&html_text(page));
        assert_eq!(t, vec!["“Which", "is", "it", "today,”", "I", "asked,—", "morphine…"]);
        assert_eq!(norm("Ação,"), "acao");
    }
}

#[cfg(test)]
mod real_book_full {
    use super::*;
    /// FONEMA_BOOK=<book folder> cargo test real_book_full -- --ignored --nocapture
    #[test]
    #[ignore]
    fn epub_data_of_a_real_book() {
        let dir = std::path::PathBuf::from(std::env::var("FONEMA_BOOK").unwrap());
        let heard: Vec<Word> = serde_json::from_str(&std::fs::read_to_string(dir.join("words.heard.json")).unwrap()).unwrap();
        let t = book_text(&dir.join("book.epub")).unwrap();
        println!("title {:?} author {:?} cover {:?} marks {}", t.title, t.author, t.cover.as_ref().map(|c| (c.0.len(), c.1.clone())), t.marks.len());
        for m in t.marks.iter().take(8) { println!("  mark {} {:?}", m.0, m.1); }
        let m = align(&heard, &t.words, &t.marks, &t.paras).unwrap();
        println!("share {:.3} chapters {}", m.share, m.chapters.len());
        for c in m.chapters.iter().take(6) { println!("  {:>8.1}s {}", c.start, c.title); }
        for c in m.chapters.iter().rev().take(3) { println!("  {:>8.1}s {}", c.start, c.title); }
        let same = m.words.iter().zip(&heard).take_while(|(a, b)| a.0 == b.0).count();
        println!("first words left as heard: {same}");
        println!("paragraphs {} of {}, first {:?}", m.paras.len(), t.paras.len(), &m.paras[..m.paras.len().min(6)]);
        println!("{}", m.words[60..120].iter().map(|w| w.0.as_str()).collect::<Vec<_>>().join(" "));
    }
}

