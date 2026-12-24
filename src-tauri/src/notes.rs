//! Finds an EPUB's footnotes and endnotes: which links are note numbers, and which paragraphs are the notes they open.
//! EPUB 3 says so (`epub:type`, `role`). Most books don't, so a note number is also a raised link, or a short one, whose
//! target links back to it.

use crate::epub::{dir_of, percent, resolve, BLOCKS, INLINE, SKIP, SPACE};
use crate::xhtml::Node;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Mark {
    /// The link that opens this note.
    Ref(usize),
    /// Only brackets and commas around note numbers.
    Frame,
    /// The note's own number or arrow, which leads back to the text.
    Back,
    /// A paragraph (or a box of them) of this note.
    Note(usize),
    /// A note no number leads to.
    Loose,
}

impl Mark {
    /// A note's text, not a number that leads to it or back.
    pub fn is_note(self) -> bool {
        matches!(self, Mark::Note(_) | Mark::Loose)
    }
}

/// What each element of the pages is, by its address: the trees must not move while this is used.
#[derive(Default)]
pub struct Notes(HashMap<*const Node, Mark>);

impl Notes {
    pub fn of(&self, n: &Node) -> Option<Mark> {
        self.0.get(&(n as *const Node)).copied()
    }
}

/// Words a note can have: more is a part of the book that something links to.
const LONG: usize = 1200;
/// Words of a box around a note's first paragraph, or of the paragraphs that go on with it.
const MORE: usize = 600;

struct El<'a> {
    node: &'a Node,
    page: usize,
    up: usize,
    /// One past the last element inside.
    end: usize,
    /// Letters and digits outside links into the book, counted from the first page: before this element, and at its end.
    plain: (usize, usize),
    /// Every word, counted the same way.
    words: (usize, usize),
}

struct Link {
    el: usize,
    to: usize,
    typed: bool,
    raised: bool,
}

struct Book<'a> {
    els: Vec<El<'a>>,
    links: Vec<Link>,
    /// Where the note numbers and the links back lead, sorted.
    targets: Vec<usize>,
}

/// `pages`: each page's path in the EPUB and its tree, in reading order.
pub fn find(pages: &[(String, Node)]) -> Notes {
    let mut b = Book { els: vec![], links: vec![], targets: vec![] };
    let mut count = (0, 0);
    let mut bodies = vec![];
    for (p, (_, tree)) in pages.iter().enumerate() {
        bodies.push(b.els.len());
        b.add(tree.find("body").unwrap_or(tree), p, usize::MAX, false, &mut count);
    }
    b.link(pages, &bodies);

    let mut notes: Vec<Vec<usize>> = vec![];
    let mut refs: Vec<(usize, usize)> = vec![];
    // the note each element is part of
    let mut owner: Vec<Option<usize>> = vec![None; b.els.len()];
    for l in &b.links {
        if !l.typed && !numbers_a_note(&b.text(l.el)) {
            continue;
        }
        let Some(r) = b.region(l.to) else { continue };
        if !b.opens(l, &r) {
            continue;
        }
        let k = match owner[r[0]] {
            Some(k) => k,
            None if r.iter().any(|&x| owner[x..b.els[x].end].iter().any(Option::is_some)) => continue,
            None => {
                r.iter().for_each(|&x| owner[x..b.els[x].end].fill(Some(notes.len())));
                notes.push(r);
                notes.len() - 1
            }
        };
        refs.push((l.el, k));
    }
    b.go_on(&mut notes, &refs);
    for (k, n) in notes.iter().enumerate() {
        n.iter().for_each(|&x| owner[x..b.els[x].end].fill(Some(k)));
    }

    let mut out = HashMap::new();
    let mut put = |x: usize, m: Mark| {
        out.entry(b.els[x].node as *const Node).or_insert(m);
    };
    let numbers: Vec<usize> = refs.iter().map(|r| r.0).collect();
    let mut backs: Vec<usize> = vec![];
    for &(el, k) in &refs {
        put(el, Mark::Ref(k));
        let home = b.block(el);
        backs.extend(b.links_in(&notes[k]).filter(|m| b.holds(home, m.to) && numbers.binary_search(&m.el).is_err() && core(&b.text(m.el)).chars().count() <= 5).map(|m| m.el));
    }
    backs.sort_unstable();
    backs.dedup();
    for (set, mark) in [(&numbers, Mark::Frame), (&backs, Mark::Back)] {
        for &x in set {
            if mark == Mark::Back {
                put(x, mark);
            }
            let mut p = b.els[x].up;
            while p != usize::MAX && ["sup", "small", "span", "b", "i", "em", "strong", "font"].contains(&b.tag(p)) {
                let inside: usize = b.within(set, p).iter().map(|&y| letters(&b.text(y))).sum();
                if letters(&b.text(p)) != inside {
                    break;
                }
                put(p, mark);
                p = b.els[p].up;
            }
        }
    }
    for (k, n) in notes.iter().enumerate() {
        n.iter().for_each(|&x| put(x, Mark::Note(k)));
    }
    for x in 0..b.els.len() {
        if typed(b.els[x].node, &NOTE) && owner[x..b.els[x].end].iter().all(Option::is_none) {
            put(x, Mark::Loose);
        }
    }
    Notes(out)
}

const NOTE: [&str; 3] = ["footnote", "endnote", "rearnote"];

/// Whether the book says this element is one of these (`epub:type`, or `role` with "doc-" before it).
fn typed(n: &Node, kinds: &[&str]) -> bool {
    n.attr("epub:type").is_some_and(|t| t.split_whitespace().any(|x| kinds.contains(&x))) || n.attr("role").and_then(|r| r.trim().strip_prefix("doc-")).is_some_and(|x| kinds.contains(&x))
}

fn letters(s: &str) -> usize {
    s.chars().filter(|c| c.is_alphanumeric()).count()
}

fn core(s: &str) -> &str {
    s.trim_matches(|c: char| !c.is_alphanumeric())
}

/// "1", "[12]", "d", "xiv", "*", "††": what a note's number looks like. An arrow leads back from a note, never to one.
fn numbers_a_note(s: &str) -> bool {
    let (s, c) = (s.trim(), core(s));
    if c.is_empty() {
        return !s.is_empty() && s.chars().count() <= 4 && s.chars().all(|c| "*†‡§¶#‖∥°[]() ".contains(c));
    }
    let n = c.chars().count();
    s.chars().count() <= n + 4 && (c.chars().any(|c| c.is_ascii_digit()) && n <= 5 && c.chars().all(char::is_alphanumeric) || n <= 2 && c.chars().all(char::is_alphabetic) || n <= 7 && c.chars().all(|c| "ivxlcIVXLC".contains(c)))
}

fn is_line(tag: &str) -> bool {
    INLINE.contains(&tag) || SPACE.contains(&tag)
}

fn is_heading(tag: &str) -> bool {
    matches!(tag, "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "header" | "hgroup")
}

/// A link into the book: not to the web, not a mail address.
fn inner<'a>(n: &'a Node) -> Option<&'a str> {
    let h = n.attr("href").filter(|_| n.tag() == "a")?.trim();
    (!h.is_empty() && !h.split(['#', '/', '?']).next().unwrap_or("").contains(':')).then_some(h)
}

impl<'a> Book<'a> {
    fn add(&mut self, n: &'a Node, page: usize, up: usize, linked: bool, count: &mut (usize, usize)) {
        if let Node::Text(t) = n {
            count.0 += if linked { 0 } else { letters(t) };
            count.1 += t.split_whitespace().filter(|w| letters(w) > 0).count();
            return;
        }
        if SKIP.contains(&n.tag()) {
            return;
        }
        let me = self.els.len();
        self.els.push(El { node: n, page, up, end: 0, plain: (count.0, 0), words: (count.1, 0) });
        // a printed page's number is no text either
        let linked = linked || inner(n).is_some() || typed(n, &["pagebreak"]);
        for k in n.kids() {
            self.add(k, page, me, linked, count);
        }
        let end = self.els.len();
        let e = &mut self.els[me];
        e.end = end;
        e.plain.1 = count.0;
        e.words.1 = count.1;
    }

    /// The links that could be note numbers or lead back from a note, with where they go.
    fn link(&mut self, pages: &[(String, Node)], bodies: &[usize]) {
        let files: HashMap<&str, usize> = pages.iter().enumerate().map(|(i, p)| (p.0.as_str(), i)).collect();
        let mut ids: HashMap<(usize, &str), usize> = HashMap::new();
        for (i, e) in self.els.iter().enumerate() {
            for id in [e.node.attr("id"), e.node.attr("name").filter(|_| e.node.tag() == "a")].into_iter().flatten() {
                ids.entry((e.page, id)).or_insert(i);
            }
        }
        let mut links = vec![];
        for (i, e) in self.els.iter().enumerate() {
            let Some(href) = inner(e.node) else { continue };
            let (file, id) = href.split_once('#').unwrap_or((href, ""));
            let own = &pages[e.page].0;
            let Some(&page) = (if file.is_empty() { Some(&e.page) } else { files.get(resolve(&dir_of(own), file).as_str()) }) else { continue };
            // the path is decoded by resolve(); an id with a space or an accent may be written either way
            let plain = percent(id);
            let known = ids.get(&(page, id)).or_else(|| ids.get(&(page, plain.as_str())));
            let Some(&to) = known.or(if id.is_empty() && !file.is_empty() { Some(&bodies[page]) } else { None }) else { continue };
            let ups: Vec<usize> = self.ups(i).take_while(|&x| is_line(self.tag(x))).collect();
            let raised = ups.iter().any(|&x| self.tag(x) == "sup") || (i + 1..e.end).any(|x| self.tag(x) == "sup" && letters(&self.text(x)) == letters(&e.node.text()));
            links.push(Link { el: i, to, typed: ups.iter().any(|&x| typed(self.els[x].node, &["noteref"])), raised });
        }
        self.targets = links.iter().map(|l| l.to).collect();
        self.targets.sort_unstable();
        self.targets.dedup();
        self.links = links;
    }

    fn tag(&self, x: usize) -> &str {
        self.els[x].node.tag()
    }

    fn text(&self, x: usize) -> String {
        self.els[x].node.text()
    }

    /// The element and what it stands in, from the inside out.
    fn ups(&self, x: usize) -> impl Iterator<Item = usize> + '_ {
        std::iter::successors(Some(x), |&x| Some(self.els[x].up).filter(|&u| u != usize::MAX))
    }

    fn holds(&self, x: usize, y: usize) -> bool {
        x <= y && y < self.els[x].end
    }

    fn words(&self, x: usize) -> usize {
        self.els[x].words.1 - self.els[x].words.0
    }

    fn kids(&self, x: usize) -> impl Iterator<Item = usize> + '_ {
        let end = self.els[x].end;
        std::iter::successors(Some(x + 1).filter(|&k| k < end), move |&k| Some(self.els[k].end).filter(|&k| k < end))
    }

    /// The paragraph, list item or box an element stands in (itself, when it is one).
    fn block(&self, x: usize) -> usize {
        self.ups(x).find(|&u| !is_line(self.tag(u))).unwrap_or(x)
    }

    fn is_box(&self, x: usize) -> bool {
        self.kids(x).any(|k| BLOCKS.contains(&self.tag(k)))
    }

    fn links_in<'b>(&'b self, r: &'b [usize]) -> impl Iterator<Item = &'b Link> + 'b {
        r.iter().flat_map(move |&x| &self.links[self.links.partition_point(|l| l.el < x)..self.links.partition_point(|l| l.el < self.els[x].end)])
    }

    /// Those of a sorted list of elements that stand in `x`.
    fn within<'b>(&self, list: &'b [usize], x: usize) -> &'b [usize] {
        &list[list.partition_point(|&y| y < x)..list.partition_point(|&y| y < self.els[x].end)]
    }

    /// Nothing but links stands before it in its paragraph, as before the number a note opens with.
    fn first(&self, x: usize) -> bool {
        self.els[x].plain.0 == self.els[self.block(x)].plain.0
    }

    /// The note a link leads to, if what is there can be one.
    fn region(&self, to: usize) -> Option<Vec<usize>> {
        if let Some(x) = self.ups(to).find(|&x| typed(self.els[x].node, &NOTE)) {
            return Some(vec![x]);
        }
        if self.els[to].up == usize::MAX {
            // a page of its own for each note
            let kids: Vec<usize> = self.kids(to).filter(|&k| self.words(k) > 0).collect();
            return (!kids.is_empty() && self.words(to) <= MORE).then_some(kids);
        }
        let mut x = self.block(to);
        if x != to && self.is_box(x) && self.words(to) == 0 {
            // an empty mark between two paragraphs stands for the next one
            x = (self.els[to].end..self.els[x].end).find(|&y| !is_line(self.tag(y)))?;
        }
        if self.els[x].up == usize::MAX || self.words(x) > LONG {
            return None;
        }
        if self.tag(x) == "dt" {
            let up = self.els[x].up;
            let rest = self.kids(up).skip_while(|&k| k <= x).take_while(|&k| self.tag(k) == "dd");
            return Some(std::iter::once(x).chain(rest).collect());
        }
        // a box with this note alone in it: its other paragraphs are the note's too
        loop {
            let p = self.els[x].up;
            let e = &self.els[p];
            let another = self.within(&self.targets, p).len() > self.within(&self.targets, x).len();
            if e.up == usize::MAX || is_line(self.tag(p)) || self.words(p) > MORE || e.words.0 != self.els[x].words.0 || another || (p..e.end).any(|y| is_heading(self.tag(y))) {
                return Some(vec![x]);
            }
            x = p;
        }
    }

    /// Whether link `l` is the number of the note `r`.
    fn opens(&self, l: &Link, r: &[usize]) -> bool {
        let home = self.block(l.el);
        if r.iter().any(|&x| self.holds(x, l.el) || self.holds(home, x)) || self.ups(l.el).any(|x| self.tag(x) == "nav") {
            return false;
        }
        if l.typed {
            return true;
        }
        let says_something = r.iter().any(|&x| self.els[x].plain.1 > self.els[x].plain.0);
        if !says_something || is_heading(self.tag(r[0])) {
            return false;
        }
        let back: Vec<&Link> = self.links_in(r).filter(|m| self.holds(home, m.to)).collect();
        if back.is_empty() {
            return l.raised;
        }
        // two links that lead to each other: the note's own opens its paragraph, the text's stands after words
        if self.first(l.el) {
            back.iter().all(|m| self.first(m.el)) && l.el < l.to
        } else {
            back.iter().any(|m| self.first(m.el) || m.el > l.el)
        }
    }

    /// Notes in a plain row of paragraphs: the ones after a note's first, up to the next note, go on with it. A paragraph
    /// that looks like those of the text (same tag and class) never does.
    fn go_on(&self, notes: &mut [Vec<usize>], refs: &[(usize, usize)]) {
        let kind = |x: usize| (self.tag(x), self.els[x].node.attr("class").unwrap_or_default());
        let text: HashSet<(&str, &str)> = refs.iter().map(|r| kind(self.block(r.0))).collect();
        let numbers: Vec<usize> = refs.iter().map(|r| r.0).collect();
        // a note the book marks as one is whole already
        let starts: HashMap<usize, Option<usize>> = notes.iter().enumerate().map(|(k, n)| (n[0], Some(k).filter(|_| n.len() == 1 && !typed(self.els[n[0]].node, &NOTE)))).collect();
        let mut sorted: Vec<usize> = starts.keys().copied().collect();
        sorted.sort_unstable();
        let ups: HashSet<usize> = starts.keys().map(|&x| self.els[x].up).filter(|&u| u != usize::MAX).collect();
        for up in ups {
            let mut now: Option<usize> = None;
            let mut more: Vec<usize> = vec![];
            let mut give = |k: Option<usize>, more: &mut Vec<usize>| {
                while more.last().is_some_and(|&x| self.words(x) == 0) {
                    more.pop();
                }
                if let Some(k) = k.filter(|_| more.iter().map(|&x| self.words(x)).sum::<usize>() <= MORE) {
                    notes[k].append(more);
                }
                more.clear();
            };
            for x in self.kids(up) {
                if let Some(&k) = starts.get(&x) {
                    give(now, &mut more);
                    now = k;
                } else if self.words(x) > 0 && (text.contains(&kind(x)) || (x..self.els[x].end).any(|y| is_heading(self.tag(y))) || !self.within(&numbers, x).is_empty() || !self.within(&sorted, x).is_empty()) {
                    // the text goes on here: what stood before it is not surely a note's
                    more.clear();
                    now = None;
                } else if now.is_some() {
                    more.push(x);
                }
            }
            give(now, &mut more);
        }
    }
}
