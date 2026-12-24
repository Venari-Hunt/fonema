//! Finds the verse numbers printed beside a poem's lines ("5", "10", "15"): nobody reads them, so they are no words of
//! the book. What tells them from numbers that belong to the text: each stands alone at a line's start or end, and they
//! count the lines, so from 5 to 10 there are five lines.

use crate::epub::{INLINE, SKIP};
use crate::notes::Notes;
use crate::xhtml::Node;
use std::collections::HashMap;

/// Which part of a text is a verse number.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Cut {
    /// All of it.
    All,
    /// Up to this byte.
    Head(usize),
    /// From this byte on.
    Tail(usize),
}

/// The texts that hold a verse number, by their address: the trees must not move while this is used.
#[derive(Default)]
pub struct Verses(HashMap<*const Node, Cut>);

impl Verses {
    pub fn of(&self, n: &Node) -> Option<Cut> {
        self.0.get(&(n as *const Node)).copied()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Side {
    Start,
    End,
    /// The number is a line of its own.
    Alone,
}

/// A number that could be a verse number.
struct Number {
    text: *const Node,
    cut: Cut,
    value: usize,
    side: Side,
    /// The lines of text before it, its own included.
    line: usize,
    /// The element that holds only this number: its tag and class.
    kind: Option<String>,
}

/// A piece of the line being read: a text, and the kind of the element that holds nothing else.
type Piece<'a> = (&'a Node, Option<String>);

#[derive(Default)]
struct Reader<'a> {
    line: Vec<Piece<'a>>,
    lines: usize,
    out: Vec<Number>,
}

/// `pages`: the trees in reading order. A number the notes already use is left alone.
pub fn find<'a>(pages: impl Iterator<Item = &'a Node>, notes: &Notes) -> Verses {
    let mut all: Vec<Number> = vec![];
    let mut sure: Vec<bool> = vec![];
    // how the book marks its verse numbers: side, kind and step, and how many were sure
    let mut ways: HashMap<(Side, String, usize), usize> = HashMap::new();
    for page in pages {
        let mut r = Reader::default();
        r.walk(page.find("body").unwrap_or(page), None, notes);
        r.end_line();
        let mut known = vec![false; r.out.len()];
        for side in [Side::Start, Side::End, Side::Alone] {
            let mine: Vec<usize> = (0..r.out.len()).filter(|&i| r.out[i].side == side).collect();
            for (run, step) in runs(&r.out, &mine) {
                for i in run {
                    known[i] = true;
                    if let Some(k) = &r.out[i].kind {
                        *ways.entry((side, k.clone(), step)).or_default() += 1;
                    }
                }
            }
        }
        all.extend(r.out);
        sure.extend(known);
    }
    // a short poem has only its "5", and a verse shared by two speakers shifts the count: the look settles those
    let looks_like = |n: &Number| n.kind.as_ref().is_some_and(|k| ways.iter().any(|((side, kind, step), &count)| count >= 3 && *side == n.side && kind == k && n.value % step == 0));
    Verses(all.iter().zip(&sure).filter(|(n, &sure)| sure || looks_like(n)).map(|(n, _)| (n.text, n.cut)).collect())
}

/// The runs that count the lines by one step: three numbers or more, or two when the first is the step itself (5, 10).
/// Where the numbers are far above the lines read so far (years, a page of statistics), four.
fn runs(all: &[Number], mine: &[usize]) -> Vec<(Vec<usize>, usize)> {
    let mut out = vec![];
    let mut from = 0;
    while from + 1 < mine.len() {
        let first = &all[mine[from]];
        let step = all[mine[from + 1]].value.saturating_sub(first.value);
        let mut to = from;
        let mut exact = true;
        // steps of one are a numbered list
        while step >= 2 && to + 1 < mine.len() {
            let (a, b) = (&all[mine[to]], &all[mine[to + 1]]);
            let off = (b.line - a.line).abs_diff(step);
            if b.value != a.value + step || off > step / 5 {
                break;
            }
            exact &= off == 0;
            to += 1;
        }
        let n = to - from + 1;
        let needed = if first.value > first.line + step { 4 } else if exact && first.value == step { 2 } else { 3 };
        if n >= needed {
            out.push((mine[from..=to].to_vec(), step));
        }
        from = to.max(from + 1);
    }
    out
}

fn has_word(s: &str) -> bool {
    s.chars().any(char::is_alphanumeric)
}

/// "5" or "1405": a number as it is printed beside a verse.
fn number(s: &str) -> Option<usize> {
    (!s.is_empty() && s.len() <= 4 && !s.starts_with('0') && s.bytes().all(|b| b.is_ascii_digit())).then(|| s.parse().ok()).flatten()
}

impl<'a> Reader<'a> {
    fn walk(&mut self, n: &'a Node, kind: Option<&str>, notes: &Notes) {
        if let Node::Text(_) = n {
            self.line.push((n, kind.map(str::to_string)));
            return;
        }
        let tag = n.tag();
        let mark = |k: &str| n.attr("epub:type").is_some_and(|t| t.split_whitespace().any(|x| x == k));
        // links, note numbers and printed pages' numbers are something else
        if SKIP.contains(&tag) || notes.of(n).is_some_and(|m| !m.is_note()) || mark("pagebreak") || n.attr("role") == Some("doc-pagebreak") {
            return;
        }
        if tag == "br" {
            return self.end_line();
        }
        let linked = tag == "a" && n.attr("href").is_some();
        let own = (!linked && number(n.text().trim()).is_some()).then(|| format!("{tag}.{}", n.attr("class").unwrap_or_default()));
        // cells of a table stand on one line, and so do the pieces of a line
        let inline = INLINE.contains(&tag) || ["sub", "sup", "td", "th", "rt", "rp", "img", "image"].contains(&tag);
        if !inline {
            self.end_line();
        }
        for k in n.kids() {
            if linked {
                // its words count for the line, its number is no verse's
                self.line.push((k, Some(String::new())));
            } else {
                self.walk(k, own.as_deref(), notes);
            }
        }
        if !inline {
            self.end_line();
        }
    }

    fn end_line(&mut self) {
        let line: Vec<(&'a Node, Option<String>, String)> = std::mem::take(&mut self.line).into_iter().map(|(n, k)| (n, k, n.text())).filter(|p| has_word(&p.2)).collect();
        let (Some(first), Some(last)) = (line.first(), line.last()) else { return };
        // a link is never one
        let free = |p: &(&Node, Option<String>, String)| p.1.as_deref() != Some("");
        if line.len() == 1 && free(first) {
            if let Some(value) = number(first.2.trim()) {
                self.out.push(Number { text: first.0, cut: Cut::All, value, side: Side::Alone, line: self.lines, kind: first.1.clone() });
                return;
            }
        }
        self.lines += 1;
        let at = self.lines;
        if free(first) {
            let t = first.2.as_str();
            let lead = t.len() - t.trim_start().len();
            let token = t[lead..].split(char::is_whitespace).next().unwrap_or("");
            let whole = t.trim() == token;
            // a number that is only the start of a text needs a space after it: "5th" and "5." are the text's
            if let Some(value) = number(token).filter(|_| whole && line.len() > 1 || !whole) {
                let cut = if whole { Cut::All } else { Cut::Head(lead + token.len()) };
                self.out.push(Number { text: first.0, cut, value, side: Side::Start, line: at, kind: first.1.clone().filter(|_| whole) });
            }
        }
        if free(last) {
            let t = last.2.trim_end();
            let token = t.rsplit(char::is_whitespace).next().unwrap_or("");
            let whole = t.trim() == token;
            if let Some(value) = number(token).filter(|_| whole && line.len() > 1 || !whole) {
                // in an element of its own it may stand right after a word ("Hofgarten,<span>10</span>"), else it needs a
                // space before it ("the <i>man</i> 5")
                if !whole || last.1.is_some() || t.starts_with(char::is_whitespace) {
                    let cut = if whole { Cut::All } else { Cut::Tail(t.len() - token.len()) };
                    self.out.push(Number { text: last.0, cut, value, side: Side::End, line: at, kind: last.1.clone().filter(|_| whole) });
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::xhtml::parse;

    /// The numbers found on this page, in order.
    fn found(body: &str) -> Vec<String> {
        let page = parse(&format!("<html><body>{body}</body></html>"));
        let v = find([&page].into_iter(), &Notes::default());
        fn walk(n: &Node, v: &Verses, out: &mut Vec<String>) {
            if let Node::Text(t) = n {
                match v.of(n) {
                    Some(Cut::All) => out.push(t.trim().into()),
                    Some(Cut::Head(i)) => out.push(t[..i].trim().into()),
                    Some(Cut::Tail(i)) => out.push(t[i..].trim().into()),
                    None => {}
                }
            }
            n.kids().iter().for_each(|k| walk(k, v, out));
        }
        let mut out = vec![];
        walk(&page, &v, &mut out);
        out
    }

    /// `n` lines, each made by `line` from its number.
    fn lines(n: usize, line: impl Fn(usize) -> String) -> String {
        (1..=n).map(line).collect()
    }

    fn each(i: usize, step: usize) -> bool {
        i % step == 0
    }

    #[test]
    fn numbers_that_count_the_lines() {
        let own = lines(17, |i| format!("<p>Arms and the man{}</p>", if each(i, 5) { format!("<span class=\"n\">{i}</span>") } else { String::new() }));
        assert_eq!(found(&own), ["5", "10", "15"]);
        let plain = lines(12, |i| format!("I sing of arms{}<br/>", if each(i, 4) { format!(" \u{a0} {i}") } else { String::new() }));
        assert_eq!(found(&format!("<p>{plain}</p>")), ["4", "8", "12"]);
        let before = lines(11, |i| format!("<div>{}Who first from Troy</div>", if each(i, 5) { format!("{i} ") } else { String::new() }));
        assert_eq!(found(&before), ["5", "10"]);
        let alone = lines(16, |i| format!("{}<p>Exiled by fate</p>", if each(i, 5) { format!("<p class=\"r\">{i}</p>") } else { String::new() }));
        assert_eq!(found(&alone), ["5", "10", "15"]);
    }

    #[test]
    fn a_short_poem_has_the_look_of_the_others() {
        let n = |i: usize| if each(i, 5) { format!("<span class=\"n\">{i}</span>") } else { String::new() };
        let long = lines(17, |i| format!("<p>Arms and the man{}</p>", n(i)));
        let short = lines(7, |i| format!("<p>Love and hate{}</p>", n(i)));
        assert_eq!(found(&format!("{long}<h2>Next</h2>{short}")), ["5", "10", "15", "5"]);
        assert!(found(&short).is_empty());
    }

    #[test]
    fn numbers_that_belong_to_the_text() {
        // a list, contents, an index, years over paragraphs, a price at a line's end
        assert!(found(&lines(9, |i| format!("<p>{i} The thing</p>"))).is_empty());
        assert!(found(&lines(9, |i| format!("<li>Chapter <span class=\"p\">{}</span></li>", i * 10 + 1))).is_empty());
        assert!(found(&lines(40, |i| format!("<p>Abraham, {}</p>", (i * 37) % 200 + 2))).is_empty());
        assert!(found(&lines(12, |i| if each(i, 4) { format!("<h3>{}</h3><p>War.</p>", 1910 + i) } else { "<p>Peace.</p>".into() })).is_empty());
        assert!(found("<p>He was born in 1905</p><p>and paid 5</p><p>or 10</p><p>for it.</p>").is_empty());
        // a contents page of links, one a line, five apart
        assert!(found(&lines(20, |i| format!("<p>Canto {}</p>", if each(i, 5) { format!("<a href=\"#c{i}\">{i}</a>") } else { String::new() }))).is_empty());
    }
}
