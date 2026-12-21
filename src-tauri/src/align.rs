//! Book text alignment: the book's own words (spelling, names, punctuation) with the
//! transcript's timing and speakers. Unique three-word runs found in both texts anchor the
//! match; the stretches between anchors are matched word by word (longest common
//! subsequence); book words the transcript missed share the time around them.

use crate::library::Word;
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

/// What the match found, for the library badge.
pub struct Matched {
    pub words: Vec<Word>,
    /// Share of the book's words in the spoken stretch that the transcript heard (0 to 1).
    pub share: f64,
}

// ---------- reading the book ----------

/// The book's words in reading order. TXT and EPUB; PDF is not read yet.
pub fn book_words(path: &Path) -> Result<Vec<String>, String> {
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let text = match ext.as_str() {
        "txt" => {
            let bytes = std::fs::read(path).map_err(|e| format!("Couldn’t read the book text: {e}"))?;
            // plain-text books mark italics as _word_
            decode_text(&bytes).replace('_', "")
        }
        "epub" => epub_text(path)?,
        "pdf" => pdf_text(path)?,
        _ => return Err("This book text format isn’t supported.".into()),
    };
    Ok(tokens(&text))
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

fn epub_text(path: &Path) -> Result<String, String> {
    let f = std::fs::File::open(path).map_err(|e| format!("Couldn’t open the EPUB: {e}"))?;
    let mut zip = zip::ZipArchive::new(f).map_err(|_| "This EPUB couldn’t be opened.".to_string())?;
    let mut read = |name: &str| -> Option<String> {
        let mut s = String::new();
        zip.by_name(name).ok()?.read_to_string(&mut s).ok()?;
        Some(s)
    };
    let container = read("META-INF/container.xml").ok_or("This EPUB has no container.")?;
    let opf_path = attr_of(&container, "rootfile", "full-path").ok_or("This EPUB has no package file.")?;
    let opf = read(&opf_path).ok_or("This EPUB’s package file is missing.")?;
    let base = match opf_path.rfind('/') {
        Some(i) => opf_path[..=i].to_string(),
        None => String::new(),
    };
    let mut hrefs = HashMap::new();
    for tag in tags(&opf, "item") {
        if let (Some(id), Some(href)) = (attr(tag, "id"), attr(tag, "href")) {
            hrefs.insert(id, href);
        }
    }
    let mut text = String::new();
    for tag in tags(&opf, "itemref") {
        let Some(href) = attr(tag, "idref").and_then(|id| hrefs.get(&id).cloned()) else { continue };
        let href = href.split('#').next().unwrap_or("").replace("%20", " ");
        if let Some(page) = read(&format!("{base}{href}")) {
            text.push_str(&html_text(&page));
            text.push('\n');
        }
    }
    if text.trim().is_empty() {
        return Err("No text was found in this EPUB.".into());
    }
    Ok(text)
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
fn html_text(page: &str) -> String {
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
            out.push(' ');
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

/// The part of the chain where the two texts move together: a book that holds more than
/// the audio (a whole book for one chapter) keeps only the spoken stretch.
fn densest(pairs: &[(usize, usize)]) -> &[(usize, usize)] {
    let mut best = (0, 0);
    let mut start = 0;
    for i in 1..=pairs.len() {
        let breaks = i == pairs.len() || {
            let (da, db) = (pairs[i].0 - pairs[i - 1].0, pairs[i].1 - pairs[i - 1].1);
            db > 5 * da + 200 || da > 5 * db + 200
        };
        if breaks {
            if i - start > best.1 - best.0 {
                best = (start, i);
            }
            start = i;
        }
    }
    &pairs[best.0..best.1]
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
pub fn align(heard: &[Word], book: &[String]) -> Option<Matched> {
    let a: Vec<String> = heard.iter().map(|w| norm(&w.0)).collect();
    let b: Vec<String> = book.iter().map(|w| norm(w)).collect();
    let mut pairs = Vec::new();
    match_ranges(&a, &b, 0, a.len(), 0, b.len(), &mut pairs);
    let pairs = solid_edges(densest(&pairs));
    let (first, last) = (*pairs.first()?, *pairs.last()?);
    let span = last.1 - first.1 + 1;
    let share = pairs.len() as f64 / span as f64;
    if pairs.len() < 20 || share < 0.5 {
        return None;
    }

    let mut out: Vec<Word> = heard[..first.0].to_vec();
    for k in 0..pairs.len() {
        let (x, y) = pairs[k];
        let h = &heard[x];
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
        for (i, w) in gap_b.iter().enumerate() {
            let d = (t1 - t0) * chars[i] / total;
            let spk = if gap_a.is_empty() { h.3 } else { gap_a[(i * gap_a.len() / gap_b.len()).min(gap_a.len() - 1)].3 };
            out.push((w.clone(), t, t + d, spk));
            t += d;
        }
    }
    out.extend_from_slice(&heard[last.0 + 1..]);
    Some(Matched { words: out, share })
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
        let m = align(&h, &book).expect("matched");
        assert_eq!(m.words[0].0, "Sherlock");
        assert_eq!(m.words[3], ("his".to_string(), 3.0, 3.5, 1));
        assert!(m.words.iter().any(|w| w.0 == "mantelpiece,"));
        assert!(m.share > 0.9);
        assert!(m.words.windows(2).all(|p| p[1].1 >= p[0].1));
    }

    #[test]
    fn keeps_only_the_spoken_stretch_and_the_intro() {
        let filler: String = (0..3000).map(|i| format!("w{i} ")).collect();
        let story = "it was the best of times it was the worst of times it was the age of wisdom it was the age of foolishness it was the epoch of belief";
        let book = tokens(&format!("This eBook is for the use of anyone. {filler}{story} {filler}"));
        let h = heard(&format!("this is a librivox recording {story}"));
        let m = align(&h, &book).expect("matched");
        assert_eq!(m.words[0].0, "this");
        assert_eq!(m.words.len(), h.len());
    }

    #[test]
    fn times_keep_rising_when_heard_words_overlap() {
        let text: String = (0..40).map(|i| format!("w{i} ")).collect();
        let h: Vec<Word> = text.split_whitespace().enumerate().map(|(i, w)| (w.to_string(), i as f64, i as f64 + 1.3, 0)).collect();
        let book = tokens(&text.replace("w10 ", "w10 extra words "));
        let m = align(&h, &book).expect("matched");
        assert_eq!(m.words.len(), 42);
        assert!(m.words.windows(2).all(|p| p[1].1 >= p[0].1));
    }

    #[test]
    fn too_little_in_common_keeps_the_transcript() {
        let book = tokens("completely different words here that never appear");
        assert!(align(&heard("hello there my friend how are you"), &book).is_none());
    }

    #[test]
    fn pdf_lines_rejoin() {
        let t = tokens(&pdf_clean("the extra-\nordinary case of the\n12\nred-headed league"));
        assert_eq!(t, vec!["the", "extraordinary", "case", "of", "the", "red-headed", "league"]);
    }

    #[test]
    fn html_and_tokens() {
        let page = "<html><head><title>x</title></head><body><p>“Which is it today,” I asked, &mdash; <i>morphine</i>&#8230;</p><script>var a;</script></body></html>";
        let t = tokens(&html_text(page));
        assert_eq!(t, vec!["“Which", "is", "it", "today,”", "I", "asked,—", "morphine…"]);
        assert_eq!(norm("Ação,"), "acao");
    }
}
