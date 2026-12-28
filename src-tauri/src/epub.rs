//! An EPUB's words, contents, cover and pages. Each page is kept twice: as words for the match (align.rs), and as a clean
//! tree of its own tags where every word knows its number, which the reader's Book page draws (src/reader/domain/page.ts).

use crate::align::{norm, BookText, NoteRef, PARA};
use crate::notes::{self, Mark, Notes};
use crate::scrambled::Scrambled;
use crate::verses::{self, Cut, Verses};
use crate::xhtml::{parse, Node};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Seek};
use std::path::Path;

/// The book's own look, saved in the book's `page` folder.
pub struct Look {
    /// `{ v, words, sheets: [{dir, css}], sections: [...], files: {path in the EPUB: file name} }`
    pub doc: Value,
    /// Fonts and pictures: file name and bytes.
    pub files: Vec<(String, Vec<u8>)>,
}

/// The version of `Look::doc`; a book matched with an older one is matched again at start.
pub const LOOK_V: u32 = 4;

/// In a text of the tree: the next word of the book starts here.
const WORD: char = '\u{1}';
/// In a text of the tree: what follows, up to the next WORD or the text's end, belongs to no word (an ornament, a printed
/// page's number, a note's number, a verse's number).
const NO_WORD: char = '\u{2}';

pub fn read(path: &Path) -> Result<BookText, String> {
    read_from(std::fs::File::open(path).map_err(|e| format!("Couldn’t open the EPUB: {e}"))?)
}

pub fn read_from(f: impl Read + Seek) -> Result<BookText, String> {
    let mut zip = zip::ZipArchive::new(f).map_err(|_| "This EPUB couldn’t be opened.".to_string())?;
    let mut bytes = |name: &str| -> Option<Vec<u8>> {
        let mut v = Vec::new();
        zip.by_name(name).ok()?.read_to_end(&mut v).ok()?;
        Some(v)
    };
    let mut read = |name: &str| bytes(name).map(|v| crate::formats::decode(&v, crate::formats::named_encoding(&v).as_deref()));
    let container = parse(&read("META-INF/container.xml").ok_or("This EPUB has no container.")?);
    let opf_path = container.find("rootfile").and_then(|r| r.attr("full-path")).ok_or("This EPUB has no package file.")?.to_string();
    let opf = parse(&read(&opf_path).ok_or("This EPUB’s package file is missing.")?);
    let encryption = read("META-INF/encryption.xml").map(|t| parse(&t));
    let scrambled = encryption.as_ref().map(|e| Scrambled::of(e, &opf, |f| resolve("", f))).unwrap_or_default();
    let locked = encryption.map(|e| crate::scrambled::locked(&e, |f| resolve("", f))).unwrap_or_default();
    let base = dir_of(&opf_path);
    // manifest: id -> (full path, properties)
    let mut found = vec![];
    opf.all("item", &mut found);
    let items: HashMap<&str, (String, &str)> =
        found.iter().filter_map(|t| Some((t.attr("id")?, (resolve(&base, t.attr("href")?), t.attr("properties").unwrap_or_default())))).collect();
    let line = |name: &str| opf.find(name).map(|n| squeeze(&n.text())).unwrap_or_default();
    let mut book = BookText { title: line("title"), author: line("creator"), ..Default::default() };

    let mut trees: Vec<(String, Node)> = vec![];
    let mut spine = vec![];
    opf.all("itemref", &mut spine);
    for tag in spine {
        let Some((full, _)) = tag.attr("idref").and_then(|id| items.get(id)) else { continue };
        if locked.contains(full) {
            return Err("This EPUB is copy-protected (DRM): only the shop’s own app can open it.".into());
        }
        let Some(text) = read(full) else { continue };
        trees.push((full.clone(), parse(&text)));
    }
    let notes = notes::find(&trees);
    let verses = verses::find(trees.iter().map(|t| &t.1), &notes);
    let mut pages: Vec<Page> = vec![];
    let mut sheets = Sheets::default();
    for (file, tree) in &trees {
        let set = sheets.of(tree, file, &mut read);
        pages.push(Page::new(&mut book, file, tree, set, (&notes, &verses)));
    }
    if book.words.is_empty() {
        return Err("No text was found in this EPUB.".into());
    }

    // table of contents and print pages: EPUB 3 nav, else the EPUB 2 NCX
    let nav = items.values().find(|(_, props)| props.split_whitespace().any(|x| x == "nav")).and_then(|(f, _)| Some((dir_of(f), parse(&read(f)?))));
    let ncx = opf.find("spine").and_then(|s| s.attr("toc")).and_then(|id| items.get(id)).and_then(|(f, _)| Some((dir_of(f), parse(&read(f)?))));
    let place = |dir: &str, href: &str| -> Option<usize> {
        let target = resolve(dir, href);
        let (file, id) = target.split_once('#').unwrap_or((&target, ""));
        let page = pages.iter().find(|p| p.file == file)?;
        Some(page.ids.get(id).copied().unwrap_or(page.at))
    };
    let listed = |kind: &str, point: &str| -> Vec<(usize, String)> {
        let mut links: Vec<_> = nav.iter().flat_map(|(dir, n)| nav_links(n, kind).into_iter().map(move |(h, t)| (dir, h, t))).collect();
        if links.is_empty() {
            links = ncx.iter().flat_map(|(dir, n)| ncx_points(n, point).into_iter().map(move |(h, t)| (dir, h, t))).collect();
        }
        let mut out: Vec<(usize, String)> = links.into_iter().filter_map(|(dir, href, title)| Some((place(dir, &href)?, title))).filter(|m| !m.1.is_empty()).collect();
        out.sort_by_key(|m| m.0);
        out
    };
    book.marks = listed("toc", "navpoint");
    crate::align::to_headings(&book.words, &book.paras, &mut book.marks);
    // the marks in the text stand at the exact word; the list may only name a page's file
    let own: Vec<(usize, String)> = pages.iter().flat_map(|p| p.prints.iter().cloned()).collect();
    book.prints = if own.is_empty() { listed("page-list", "pagetarget") } else { own };

    // cover: the item marked cover-image (EPUB 3), else the one the "cover" meta names (EPUB 2)
    let cover = items.values().find(|(_, props)| props.split_whitespace().any(|x| x == "cover-image")).or_else(|| {
        let mut metas = vec![];
        opf.all("meta", &mut metas);
        items.get(metas.into_iter().find(|t| t.attr("name") == Some("cover"))?.attr("content")?)
    });
    // the look: the pages' trees, their style sheets, and the fonts and pictures they use
    let mut wanted: Vec<String> = pages.iter().flat_map(|p| p.pictures.iter().cloned()).collect();
    wanted.extend(items.values().map(|(f, _)| f.clone()).filter(|f| ["otf", "ttf", "woff", "woff2"].contains(&ext_of(f).as_str())));
    wanted.sort();
    wanted.dedup();
    let (mut files, mut names) = (vec![], serde_json::Map::new());
    for f in wanted {
        let ext = ext_of(&f);
        if !["otf", "ttf", "woff", "woff2", "jpg", "jpeg", "png", "gif", "webp", "svg"].contains(&ext.as_str()) {
            continue;
        }
        let Some(data) = bytes(&f) else { continue };
        let name = format!("{}.{ext}", files.len());
        files.push((name.clone(), scrambled.restore(&f, data)));
        names.insert(f, json!(name));
    }
    if let Some((f, _)) = cover {
        let ext = ext_of(f);
        if ["jpg", "jpeg", "png", "webp", "gif"].contains(&ext.as_str()) {
            book.cover = bytes(f).map(|v| (v, ext));
        }
    }
    let sections: Vec<Value> = pages.into_iter().map(|p| p.section).collect();
    let doc = json!({ "v": LOOK_V, "words": book.words.len(), "sheets": sheets.list.iter().map(|(dir, css)| json!({ "dir": dir, "css": css })).collect::<Vec<_>>(), "sections": sections, "files": names });
    book.look = Some(Look { doc, files });
    Ok(book)
}

/// Where a book keeps its look: `page\doc.json` and the fonts and pictures beside it.
pub const FOLDER: &str = "page";

/// Saves the look, `doc.json` last: while it is missing the book has none.
pub fn save(dir: &Path, look: &Look) -> Result<(), String> {
    let to = dir.join(FOLDER);
    let _ = std::fs::remove_dir_all(&to);
    let fail = |e: std::io::Error| format!("Couldn’t save the book’s pages: {e}");
    std::fs::create_dir_all(&to).map_err(fail)?;
    for (name, bytes) in &look.files {
        std::fs::write(to.join(name), bytes).map_err(fail)?;
    }
    crate::library::write_atomic(&to.join("doc.json"), &look.doc.to_string())
}

fn ext_of(f: &str) -> String {
    f.rsplit('.').next().unwrap_or("").to_lowercase()
}

fn squeeze(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

// ---------- style sheets ----------

/// Every style sheet the pages use, once: the folder its links start from, and its text.
#[derive(Default)]
struct Sheets {
    list: Vec<(String, String)>,
    by_file: HashMap<String, usize>,
}

impl Sheets {
    /// The sheets a page uses, in order: linked, imported by those, and written in the page's head.
    fn of(&mut self, page: &Node, file: &str, read: &mut impl FnMut(&str) -> Option<String>) -> Vec<usize> {
        fn walk<'a>(n: &'a Node, out: &mut Vec<&'a Node>) {
            if n.tag() == "link" || n.tag() == "style" {
                out.push(n);
            }
            n.kids().iter().for_each(|k| walk(k, out));
        }
        let mut found = vec![];
        walk(page, &mut found);
        let dir = dir_of(file);
        let mut out = vec![];
        for n in found {
            // a sheet for Kindle or for print is not this page's look
            if n.attr("media").is_some_and(|m| !m.split(',').any(|x| ["", "all", "screen"].contains(&x.trim()))) {
                continue;
            }
            if n.tag() == "style" {
                self.add(&dir, n.text(), None, read, &mut out, 0);
            } else if n.attr("rel").is_some_and(|r| r.split_whitespace().any(|x| x.eq_ignore_ascii_case("stylesheet"))) {
                if let Some(h) = n.attr("href") {
                    self.linked(&resolve(&dir, h), read, &mut out, 0);
                }
            }
        }
        out
    }

    fn linked(&mut self, file: &str, read: &mut impl FnMut(&str) -> Option<String>, out: &mut Vec<usize>, deep: usize) {
        let known = self.by_file.get(file).copied();
        // read again even when known: the sheets it imports go before it each time
        let Some(css) = read(file) else { return };
        self.add(&dir_of(file), css, Some((file, known)), read, out, deep);
    }

    fn add(&mut self, dir: &str, css: String, file: Option<(&str, Option<usize>)>, read: &mut impl FnMut(&str) -> Option<String>, out: &mut Vec<usize>, deep: usize) {
        if deep < 4 {
            for f in imports(&css) {
                self.linked(&resolve(dir, &f), read, out, deep + 1);
            }
        }
        let known = file.and_then(|f| f.1).or_else(|| self.list.iter().position(|s| s.0 == dir && s.1 == css));
        let k = known.unwrap_or_else(|| {
            self.list.push((dir.to_string(), css));
            self.list.len() - 1
        });
        if let Some((f, None)) = file {
            self.by_file.insert(f.to_string(), k);
        }
        if !out.contains(&k) {
            out.push(k);
        }
    }
}

/// The files a style sheet's `@import` rules name.
fn imports(css: &str) -> Vec<String> {
    css.split("@import").skip(1).filter_map(|r| {
        let rule = r.split(';').next()?.trim().trim_start_matches("url(").trim_start();
        let q = rule.chars().next()?;
        let name = if q == '"' || q == '\'' { rule[1..].split(q).next()? } else { rule.split([')', ' ']).next()? };
        (!name.is_empty() && !name.contains("://")).then(|| name.to_string())
    }).collect()
}

// ---------- one page ----------

/// Tags inside a line of text: they leave no trace in the words, or a drop cap (`<span>P</span>aul`) would split its word
/// in two. Any other tag (p, div, h1, li…) ends a paragraph.
pub const INLINE: [&str; 33] = [
    "a", "abbr", "b", "bdi", "bdo", "big", "cite", "code", "data", "del", "dfn", "em", "font", "i", "ins", "kbd", "mark", "q", "rb", "ruby", "s", "samp",
    "small", "span", "strike", "strong", "time", "tt", "u", "var", "wbr", "acronym", "label",
];
/// Tags that part two words without ending the paragraph.
pub const SPACE: [&str; 9] = ["br", "img", "image", "sub", "sup", "td", "th", "rt", "rp"];
/// Tags the reader may draw as they are; others become a div or a span. Nothing that runs, loads or takes input is here.
pub const BLOCKS: [&str; 34] = [
    "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "li", "dl", "dt", "dd", "table", "caption", "thead", "tbody", "tfoot", "tr",
    "figure", "figcaption", "section", "article", "aside", "header", "footer", "main", "hr", "pre", "center", "address", "colgroup",
];
pub const SKIP: [&str; 22] = [
    "head", "script", "style", "title", "template", "iframe", "object", "embed", "audio", "video", "canvas", "form", "input", "button", "select", "textarea",
    "noscript", "math", "map", "link", "meta", "base",
];

struct Page {
    file: String,
    /// The book's word the page starts at.
    at: usize,
    /// Where each id stands: the next word after it.
    ids: HashMap<String, usize>,
    /// Printed pages that start here: the next word, and the page's name ("12", "xi").
    prints: Vec<(usize, String)>,
    pictures: Vec<String>,
    section: Value,
}

/// The page's text as it is walked: every character with the place it has in the tree.
struct Walk<'a> {
    marks: &'a Notes,
    verses: &'a Verses,
    chars: Vec<(char, Option<(usize, usize)>)>,
    texts: Vec<String>,
    ids: Vec<(String, usize)>,
    prints: Vec<(usize, String)>,
    pictures: Vec<String>,
    /// Note numbers: where, which note, and what the number is.
    refs: Vec<(usize, usize, String)>,
    /// Paragraphs of notes, as stretches of `chars`.
    notes: Vec<(usize, usize)>,
    /// Inside a note's number: its texts are no words.
    silent: bool,
    after: After,
    /// Stretches of a text that are no words: what is left of a note's own number ("1<b>.</b> Text"), a verse's number.
    dots: Vec<(usize, usize)>,
}

/// What the text that comes next stands after.
#[derive(PartialEq)]
enum After {
    Text,
    /// A note's number in the text: "word¹." is the word "word."
    Ref,
    /// The number that opens a note: the dot after it goes with it.
    Back,
}

/// The tree as it will be saved; a text is its number in `Walk::texts` until its words are marked.
enum Draft {
    Text(usize),
    El(&'static str, serde_json::Map<String, Value>, Vec<Draft>),
}

impl Walk<'_> {
    fn node(&mut self, n: &Node, dir: &str) -> Option<Draft> {
        let Node::El { tag, kids, .. } = n else {
            let Node::Text(t) = n else { return None };
            return Some(self.words(t, self.verses.of(n)));
        };
        let tag = tag.as_str();
        if SKIP.contains(&tag) {
            return None;
        }
        if let Some(id) = n.attr("id") {
            self.ids.push((id.to_string(), self.chars.len()));
        }
        match self.marks.of(n) {
            Some(Mark::Ref(k)) => {
                self.refs.push((self.chars.len(), k, squeeze(&n.text())));
                return self.quiet(n, dir, ("ref", json!(k)), After::Ref);
            }
            Some(Mark::Back) => return self.quiet(n, dir, ("back", json!(true)), After::Back),
            Some(Mark::Frame) => return self.quiet(n, dir, ("frame", json!(true)), After::Ref),
            Some(m @ (Mark::Note(_) | Mark::Loose)) => {
                let from = self.chars.len();
                let mut draft = self.plain(n, tag, kids, dir);
                self.notes.push((from, self.chars.len()));
                if let (Some(Draft::El(_, a, _)), Mark::Note(k)) = (&mut draft, m) {
                    a.insert("note".into(), json!(k));
                }
                return draft;
            }
            None => {}
        }
        self.plain(n, tag, kids, dir)
    }

    /// An element of a note's number: drawn, but its texts are no words and part none.
    fn quiet(&mut self, n: &Node, dir: &str, key: (&str, Value), after: After) -> Option<Draft> {
        let was = std::mem::replace(&mut self.silent, true);
        let draft = self.plain(n, n.tag(), n.kids(), dir);
        self.silent = was;
        self.after = after;
        draft.map(|d| match d {
            Draft::El(tag, mut a, kids) => {
                a.insert(key.0.into(), key.1);
                Draft::El(tag, a, kids)
            }
            d => d,
        })
    }

    fn plain(&mut self, n: &Node, tag: &str, kids: &[Node], dir: &str) -> Option<Draft> {
        let kind = n.attr("epub:type").unwrap_or_default();
        if kind.split_whitespace().any(|x| x == "pagebreak") || n.attr("role") == Some("doc-pagebreak") {
            let inside = squeeze(&n.text());
            let name = [n.attr("title"), n.attr("aria-label"), Some(&inside)].into_iter().flatten().map(print_name).find(|x| !x.is_empty());
            if let Some(name) = name {
                self.prints.push((self.chars.len(), name));
            }
            // a number printed there is not read aloud
            let draft = (!inside.is_empty()).then(|| self.text(&inside, false));
            return Some(Draft::El("span", keep(n), draft.into_iter().collect()));
        }
        if tag == "img" || tag == "image" {
            if !self.silent {
                self.chars.push((' ', None));
            }
            let src = n.attr("src").or(n.attr("xlink:href")).or(n.attr("href"))?;
            let file = resolve(dir, src);
            let mut a = keep(n);
            a.insert("src".into(), json!(file));
            if tag == "img" {
                for k in ["alt", "width", "height"] {
                    if let Some(v) = n.attr(k) {
                        a.insert(k.into(), json!(v));
                    }
                }
            }
            self.pictures.push(file);
            return Some(Draft::El("img", a, vec![]));
        }
        let gap = if self.silent {
            None
        } else if SPACE.contains(&tag) {
            Some(' ')
        } else if INLINE.contains(&tag) {
            None
        } else {
            PARA.chars().next()
        };
        self.chars.extend(gap.map(|c| (c, None)));
        let kids = kids.iter().filter_map(|k| self.node(k, dir)).collect();
        self.chars.extend(gap.map(|c| (c, None)));
        let known = BLOCKS.iter().chain(&INLINE).chain(&SPACE).chain(&["col"]).find(|x| **x == tag && tag != "label");
        // an SVG around a picture is only its frame
        Some(Draft::El(known.copied().unwrap_or(if tag == "label" { "span" } else { "div" }), keep(n), kids))
    }

    /// A text of the page, without the verse number in it.
    fn words(&mut self, t: &str, verse: Option<Cut>) -> Draft {
        let (head, tail) = match verse {
            None => return self.text(t, true),
            Some(Cut::All) => return self.text(t, false),
            Some(Cut::Head(i)) => (i, t.len()),
            Some(Cut::Tail(i)) => (0, i),
        };
        // the marks the tree uses are never in a book's text, so the places in it stay the same
        let k = self.texts.len();
        let from = self.chars.len();
        let draft = self.text(t, true);
        let mut at = from;
        self.chars.retain(|(_, spot)| {
            at += 1;
            at <= from || !spot.is_some_and(|(x, i)| x == k && (i < head || i >= tail))
        });
        self.dots.push((k, if head > 0 { 0 } else { tail }));
        draft
    }

    fn text(&mut self, t: &str, read: bool) -> Draft {
        let t: String = t.chars().filter(|&c| c != WORD && c != NO_WORD).collect();
        let k = self.texts.len();
        if read && !self.silent {
            let mut from = 0;
            if !t.is_empty() {
                match std::mem::replace(&mut self.after, After::Text) {
                    // "word¹next" is two words
                    After::Ref if t.starts_with(char::is_alphanumeric) => self.chars.push((' ', None)),
                    After::Back => {
                        from = t.len() - t.trim_start_matches([' ', '\u{a0}', '\n', '\t', '.', ')', ':', ']']).len();
                        self.chars.push((' ', None));
                        if from > 0 {
                            self.dots.push((k, 0));
                        }
                    }
                    _ => {}
                }
            }
            self.chars.extend(t[from..].char_indices().map(|(i, c)| (c, Some((k, from + i)))));
            self.texts.push(t);
        } else {
            self.texts.push(format!("{NO_WORD}{t}"));
        }
        Draft::Text(k)
    }
}

/// "Page 12" and "page_12" are page 12.
fn print_name(s: &str) -> String {
    let s = s.trim();
    let low = s.to_lowercase();
    let cut = ["page", "pg", "p."].iter().find(|x| low.starts_with(**x)).map_or(0, |x| x.len());
    s.get(cut..).unwrap_or(s).trim_matches(|c: char| !c.is_alphanumeric()).to_string()
}

/// The attributes a style sheet can ask about, and the few that shape a list or a table.
fn keep(n: &Node) -> serde_json::Map<String, Value> {
    let mut out = serde_json::Map::new();
    for (from, to) in [("class", "class"), ("id", "id"), ("style", "style"), ("lang", "lang"), ("xml:lang", "lang"), ("dir", "dir"), ("epub:type", "type"), ("align", "align"), ("colspan", "colspan"), ("rowspan", "rowspan"), ("start", "start"), ("value", "value")] {
        if let Some(v) = n.attr(from).map(str::trim).filter(|v| !v.is_empty()) {
            out.insert(to.into(), json!(v));
        }
    }
    if n.attr("hidden").is_some() {
        out.insert("hidden".into(), json!(true));
    }
    out
}

impl Page {
    fn new(book: &mut BookText, file: &str, tree: &Node, sheets: Vec<usize>, (marks, verses): (&Notes, &Verses)) -> Page {
        let at = book.words.len();
        let body = tree.find("body").unwrap_or(tree);
        let mut w = Walk { marks, verses, chars: vec![], texts: vec![], ids: vec![], prints: vec![], pictures: vec![], refs: vec![], notes: vec![], silent: false, after: After::Text, dots: vec![] };
        let dir = dir_of(file);
        let drafts: Vec<Draft> = body.kids().iter().filter_map(|k| w.node(k, &dir)).collect();
        // words: as align.rs reads a plain text, but knowing where each one starts
        let mut starts: Vec<usize> = vec![];
        let mut put: HashMap<usize, Vec<(usize, char)>> = HashMap::new();
        w.dots.iter().for_each(|&(k, i)| put.entry(k).or_default().push((i, NO_WORD)));
        let para = PARA.chars().next().unwrap();
        // each paragraph: its characters and its words
        let mut paras: Vec<(std::ops::Range<usize>, std::ops::Range<usize>)> = vec![];
        for p in split(&w.chars, |c| c == para) {
            let words = words_of(&w.chars, p.clone());
            if words.is_empty() {
                // an ornament ("* * *"): every text of it is marked as no word
                let mut last = None;
                for (c, spot) in &w.chars[p] {
                    let Some((k, i)) = *spot else { continue };
                    if !c.is_whitespace() && last != Some(k) {
                        put.entry(k).or_default().push((i, NO_WORD));
                        last = Some(k);
                    }
                }
                continue;
            }
            book.paras.push(book.words.len());
            paras.push((p, book.words.len()..book.words.len() + words.len()));
            for (word, start) in words {
                if let Some((k, i)) = w.chars[start].1 {
                    put.entry(k).or_default().push((i, WORD));
                }
                starts.push(start);
                book.words.push(word);
            }
        }
        for (k, mut marks) in put {
            marks.sort_by_key(|m| m.0);
            for (i, c) in marks.into_iter().rev() {
                w.texts[k].insert(i, c);
            }
        }
        let next = |pos: usize| at + starts.partition_point(|&s| s < pos);
        for (pos, note, label) in &w.refs {
            let Some((_, words)) = paras.iter().find(|(p, _)| p.start <= *pos && *pos <= p.end) else { continue };
            book.refs.push(NoteRef { para: words.clone(), at: next(*pos), note: *note, label: label.clone() });
        }
        book.notes.extend(w.notes.iter().map(|&(a, b)| (next(a), next(b))).filter(|(a, b)| a < b));
        let ids = w.ids.iter().rev().map(|(id, pos)| (id.clone(), next(*pos))).collect();
        let prints = w.prints.iter().map(|(pos, name)| (next(*pos), name.clone())).collect();
        let mut attrs = keep(body);
        if let (None, Some(lang)) = (attrs.get("lang"), tree.find("html").and_then(|h| h.attr("lang").or(h.attr("xml:lang")))) {
            attrs.insert("lang".into(), json!(lang));
        }
        let kids: Vec<Value> = drafts.into_iter().map(|d| d.save(&w.texts)).collect();
        let section = json!({ "file": file, "at": at, "n": book.words.len() - at, "sheets": sheets, "attrs": attrs, "kids": kids });
        Page { file: file.to_string(), at, ids, prints, pictures: w.pictures, section }
    }
}

impl Draft {
    /// A text is a string; an element is [tag, attributes or 0, ...what is in it].
    fn save(self, texts: &[String]) -> Value {
        match self {
            Draft::Text(k) => json!(texts[k]),
            Draft::El(tag, attrs, kids) => {
                let mut v = vec![json!(tag), if attrs.is_empty() { json!(0) } else { Value::Object(attrs) }];
                v.extend(kids.into_iter().map(|k| k.save(texts)));
                Value::Array(v)
            }
        }
    }
}

type Chars = [(char, Option<(usize, usize)>)];

/// The stretches between the characters `at` picks, empty ones left out.
fn split(chars: &Chars, at: impl Fn(char) -> bool) -> Vec<std::ops::Range<usize>> {
    let mut out = vec![];
    let mut from = 0;
    for i in 0..=chars.len() {
        if i == chars.len() || at(chars[i].0) {
            if i > from {
                out.push(from..i);
            }
            from = i + 1;
        }
    }
    out
}

/// A paragraph's words and where each starts. A mark standing alone (a dash, a quote) joins the word before it, or the
/// first word when it opens the paragraph. None when the paragraph has no letter or digit.
fn words_of(chars: &Chars, p: std::ops::Range<usize>) -> Vec<(String, usize)> {
    let mut out: Vec<(String, usize)> = vec![];
    let mut lead: Option<(String, usize)> = None;
    for r in split(&chars[p.clone()], char::is_whitespace) {
        let t: String = chars[p.start + r.start..p.start + r.end].iter().map(|c| c.0).collect();
        let at = p.start + r.start;
        if norm(&t).is_empty() {
            match (out.last_mut(), &mut lead) {
                (Some(last), _) => last.0.push_str(&t),
                (None, Some(l)) => l.0.push_str(&t),
                (None, None) => lead = Some((t, at)),
            }
        } else {
            out.push(match lead.take() {
                Some((mark, from)) => (mark + &t, from),
                None => (t, at),
            });
        }
    }
    out
}

// ---------- links ----------

pub fn dir_of(path: &str) -> String {
    path.rfind('/').map(|i| path[..=i].to_string()).unwrap_or_default()
}

/// A link's target as a path inside the EPUB: relative to its file's folder, "../" folded, "%20" and the like decoded.
pub fn resolve(dir: &str, href: &str) -> String {
    let href = percent(href);
    let mut parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
    for p in href.split('/') {
        match p {
            ".." => {
                parts.pop();
            }
            "." | "" => {}
            _ => parts.push(p),
        }
    }
    parts.join("/")
}

pub fn percent(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| s.get(i + 1..i + 3)).flatten().and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(hex.unwrap_or(b[i]));
        i += if hex.is_some() { 3 } else { 1 };
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

/// (href, text) of each link in the nav of this kind ("toc", "page-list"); a contents page without kinds is its first nav.
fn nav_links(page: &Node, kind: &str) -> Vec<(String, String)> {
    let mut navs = vec![];
    page.all("nav", &mut navs);
    let has = |n: &&Node| n.attr("epub:type").or(n.attr("role")).is_some_and(|t| t.split_whitespace().any(|x| x == kind || x.strip_prefix("doc-") == Some(kind)));
    let Some(nav) = navs.iter().copied().find(|n| has(n)).or(if kind == "toc" { navs.first().copied() } else { None }) else { return vec![] };
    let mut links = vec![];
    nav.all("a", &mut links);
    links.into_iter().filter_map(|a| Some((a.attr("href")?.to_string(), squeeze(&a.text())))).collect()
}

/// (src, label) of each point of an NCX, in document order.
fn ncx_points(ncx: &Node, point: &str) -> Vec<(String, String)> {
    let mut points = vec![];
    ncx.all(point, &mut points);
    points.into_iter().filter_map(|p| {
        // its own label and target come before the points inside it
        let label = p.kids().iter().find(|k| k.tag() == "navlabel").map(|l| squeeze(&l.text())).unwrap_or_default();
        let src = p.kids().iter().find(|k| k.tag() == "content")?.attr("src")?;
        Some((src.to_string(), label))
    }).collect()
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::io::Write;

    /// A small EPUB with these files, in a temp folder.
    pub fn epub(name: &str, files: &[(&str, &str)]) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("fonema-test-{name}-{}.epub", std::process::id()));
        let mut z = zip::ZipWriter::new(std::fs::File::create(&p).unwrap());
        for (f, t) in files {
            z.start_file(*f, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(t.as_bytes()).unwrap();
        }
        z.finish().unwrap();
        p
    }

    const BOX: (&str, &str) = ("META-INF/container.xml", "<container><rootfiles><rootfile full-path=\"O/b.opf\"/></rootfiles></container>");

    #[test]
    fn a_shops_lock_is_said_and_a_fonts_is_not() {
        let opf = ("O/b.opf", "<package><manifest><item id='a' href='a.xhtml'/></manifest><spine><itemref idref='a'/></spine></package>");
        let read_with = |name: &str, how: &str, file: &str| {
            let xml = format!("<encryption><EncryptedData><EncryptionMethod Algorithm=\"{how}\"/><CipherData><CipherReference URI=\"{file}\"/></CipherData></EncryptedData></encryption>");
            let p = epub(name, &[BOX, opf, ("O/a.xhtml", "<body><p>Call me Ishmael.</p></body>"), ("META-INF/encryption.xml", &xml)]);
            let b = read(&p).map(|b| b.words.len());
            let _ = std::fs::remove_file(p);
            b
        };
        assert!(read_with("locked", "http://www.w3.org/2001/04/xmlenc#aes128-cbc", "O/a.xhtml").unwrap_err().contains("copy-protected"));
        assert_eq!(read_with("fonts", "http://www.idpf.org/2008/embedding", "O/f.otf"), Ok(3));
    }

    #[test]
    fn a_page_in_an_older_encoding_keeps_its_accents() {
        let page = encoding_rs::WINDOWS_1252.encode("<?xml version=\"1.0\" encoding=\"iso-8859-1\"?><html><body><p>“Não”, só você.</p></body></html>").0.into_owned();
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
        let opf = b"<package><manifest><item id='a' href='a.xhtml'/></manifest><spine><itemref idref='a'/></spine></package>";
        for (f, t) in [(BOX.0, BOX.1.as_bytes()), ("O/b.opf", &opf[..]), ("O/a.xhtml", &page)] {
            z.start_file(f, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(t).unwrap();
        }
        assert_eq!(read_from(z.finish().unwrap()).unwrap().words, ["“Não”,", "só", "você."]);
    }

    fn one(body: &str) -> BookText {
        let name: usize = body.bytes().map(usize::from).sum();
        let page = format!("<html xml:lang=\"en\"><head><title>x</title></head><body class=\"b\">{body}</body></html>");
        let p = epub(&format!("one{name}"), &[BOX, ("O/b.opf", "<package><metadata><dc:title>T</dc:title></metadata><manifest><item id='a' href='a.xhtml'/></manifest><spine><itemref idref='a'/></spine></package>"), ("O/a.xhtml", &page)]);
        let b = read(&p).unwrap();
        let _ = std::fs::remove_file(p);
        b
    }

    fn kids(b: &BookText) -> Value {
        b.look.as_ref().unwrap().doc["sections"][0]["kids"].clone()
    }

    #[test]
    fn a_drop_cap_is_part_of_its_word() {
        let b = one("<h1>One</h1>\n<p><span class=\"cap\">P</span>aul <i>un</i>known,<sup>1</sup> he<br/>said.</p><p>* * *</p><p>— <b>Go</b>.</p>");
        assert_eq!(b.words, vec!["One", "Paul", "unknown,", "1", "he", "said.", "—Go."]);
        assert_eq!(b.paras, vec![0, 1, 6]);
        assert_eq!(kids(&b), json!([
            ["h1", 0, "\u{1}One"], "\n",
            ["p", 0, ["span", { "class": "cap" }, "\u{1}P"], "aul ", ["i", 0, "\u{1}un"], "known,", ["sup", 0, "\u{1}1"], " \u{1}he", ["br", 0], "\u{1}said."],
            ["p", 0, "\u{2}* * *"], ["p", 0, "\u{1}— ", ["b", 0, "Go"], "."]
        ]));
    }

    #[test]
    fn a_mark_alone_joins_the_word_before() {
        let b = one("<p>“Which is it today,” I asked, &mdash; <i>morphine</i>&#8230;</p><script>var a;</script>");
        assert_eq!(b.words, vec!["“Which", "is", "it", "today,”", "I", "asked,—", "morphine…"]);
    }

    #[test]
    fn nothing_that_runs_or_loads_is_kept() {
        let b = one("<p onclick=\"x()\" class=\"a\">Hi <a href=\"http://x.y\" target=\"_blank\">there</a></p><iframe src=\"http://x.y\">no</iframe><form><input/>no</form><object data=\"x\">no</object><blink>you</blink>");
        assert_eq!(kids(&b), json!([["p", { "class": "a" }, "\u{1}Hi ", ["a", 0, "\u{1}there"]], ["div", 0, "\u{1}you"]]));
        assert_eq!(b.look.unwrap().doc["sections"][0]["attrs"], json!({ "class": "b", "lang": "en" }));
    }

    /// The words, the words of each note, and [words before, note, label] of each number.
    fn noted(b: &BookText) -> (String, Vec<String>, Vec<(usize, usize, &str)>) {
        (b.words.join(" "), b.notes.iter().map(|n| b.words[n.0..n.1].join(" ")).collect(), b.refs.iter().map(|r| (r.at, r.note, r.label.as_str())).collect())
    }

    #[test]
    fn notes_the_book_marks() {
        let b = one("<p>One two<a epub:type=\"noteref\" href=\"#n1\">1</a>. Three <a role=\"doc-noteref\" id=\"r2\" href=\"#n2\"><sup>2</sup></a>four.</p><p>Five.</p><aside epub:type=\"footnote\" id=\"n1\"><p>First note.</p><p>Its end.</p></aside><ol role=\"doc-endnotes\"><li role=\"doc-endnote\" id=\"n2\"><p>Second <a href=\"#r2\" role=\"doc-backlink\">↩</a></p></li><li role=\"doc-endnote\" id=\"n3\">Nobody asks.</li></ol>");
        assert_eq!(noted(&b), ("One two. Three four. Five. First note. Its end. Second Nobody asks.".into(), vec!["First note. Its end.".into(), "Second".into(), "Nobody asks.".into()], vec![(2, 0, "1"), (3, 1, "2")]));
        assert_eq!(kids(&b)[0], json!(["p", 0, "\u{1}One \u{1}two", ["a", { "type": "noteref", "ref": 0 }, "\u{2}1"], ". \u{1}Three ", ["a", { "id": "r2", "ref": 1 }, ["sup", 0, "\u{2}2"]], "\u{1}four."]));
        assert_eq!(kids(&b)[2][1], json!({ "id": "n1", "type": "footnote", "note": 0 }));
    }

    #[test]
    fn notes_only_their_links_tell() {
        // as in "Amores" (Companhia das Letras): raised numbers, and small letters that are not raised
        let b = one("<h2>I</h2><p class=\"t\">Five little books,<sup><a href=\"#n1\" id=\"r1\">1</a></sup></p><p class=\"t\">emancipation.<a href=\"#n2\" id=\"r2\">d</a> Still (<a href=\"#n9\">9</a>) here.</p><h2>Notes</h2><p class=\"n\"><small><a href=\"#r1\" id=\"n1\">1.</a></small> The first note.</p><p class=\"n\">Goes on.</p><div><p class=\"n\"><a href=\"#r2\" id=\"n2\">d</a>. Second.</p><p>More.</p></div><p class=\"t\" id=\"n9\">The end.</p>");
        assert_eq!(noted(&b), ("I Five little books, emancipation. Still (9) here. Notes The first note. Goes on. Second. More. The end.".into(), vec!["The first note.".into(), "Goes on.".into(), "Second. More.".into()], vec![(4, 0, "1"), (5, 1, "d")]));
        assert_eq!(kids(&b)[4], json!(["p", { "class": "n", "note": 0 }, ["small", { "back": true }, ["a", { "id": "n1", "back": true }, "\u{2}1."]], "\u{2} \u{1}The \u{1}first \u{1}note."]));
        assert_eq!(kids(&b)[6][2], json!(["p", { "class": "n" }, ["a", { "id": "n2", "back": true }, "\u{2}d"], "\u{2}. \u{1}Second."]));
    }

    #[test]
    fn verse_numbers_are_no_words() {
        let line = |i: usize| match i {
            10 => "<div>into the Hofgarten,<span class=\"n\">10</span></div>".to_string(),
            i if i % 5 == 0 => format!("<div>we stopped<span class=\"n\">{i}</span></div>"),
            _ => "<div>in sunlight</div>".into(),
        };
        let b = one(&(1..=15).map(line).collect::<String>());
        assert_eq!(b.words.len(), 12 * 2 + 2 * 2 + 3);
        assert_eq!(b.words.iter().filter(|w| w.contains(char::is_numeric)).count(), 0);
        assert_eq!(kids(&b)[9], json!(["div", 0, "\u{1}into \u{1}the \u{1}Hofgarten,", ["span", { "class": "n" }, "\u{2}10"]]));
        // in the line's own text, after it or before it
        let b = one(&(1..=15).map(|i| if i % 5 == 0 { format!("<p>one line  {i}</p>") } else { "<p>one line</p>".into() }).collect::<String>());
        assert_eq!((b.words.len(), b.paras.len()), (30, 15));
        assert_eq!(kids(&b)[4], json!(["p", 0, "\u{1}one \u{1}line  \u{2}5"]));
        let b = one(&(1..=15).map(|i| if i % 5 == 0 { format!("<p>{i} one line</p>") } else { "<p>one line</p>".into() }).collect::<String>());
        assert_eq!((b.words.len(), b.paras.len()), (30, 15));
        assert_eq!(kids(&b)[4], json!(["p", 0, "\u{2}5 \u{1}one \u{1}line"]));
    }

    #[test]
    fn a_contents_page_has_no_notes() {
        let b = one("<p>Part <a href=\"#c1\" id=\"t1\">1</a></p><p><a href=\"#c2\" id=\"t2\">2</a></p><h2 id=\"c1\"><a href=\"#t1\">1</a> Loomings</h2><p>Call me.</p><p id=\"c2\"><a href=\"#t2\">2</a></p><p>x<sup>2</sup> and <sup><a href=\"http://x.y/#a\">3</a></sup></p>");
        assert_eq!((b.notes.len(), b.refs.len()), (0, 0));
        assert_eq!(b.words.join(" "), "Part 1 2 1 Loomings Call me. 2 x 2 and 3");
    }

    #[test]
    fn printed_pages_stand_at_the_next_word() {
        let b = one("<p><span epub:type=\"pagebreak\" title=\"2\"/>One two <span role=\"doc-pagebreak\" id=\"page_3\" aria-label=\" Page 3 \">3</span>three.</p>");
        assert_eq!(b.words, vec!["One", "two", "three."]);
        assert_eq!(b.prints, vec![(0, "2".to_string()), (2, "3".to_string())]);
    }

    #[test]
    fn contents_pages_pictures_and_sheets() {
        let p = epub("full", &[
            BOX,
            ("O/b.opf", "<package><metadata><dc:title>The Book</dc:title><dc:creator>A &amp; B</dc:creator><meta name='cover' content='c'/></metadata><manifest><item id='n' href='toc.ncx'/><item id='a' href='t/a%20b.xhtml'/><item id='c' href='i/c.JPG'/><item id='f' href='f/x.otf'/></manifest><spine toc='n'><itemref idref='a'/></spine></package>"),
            ("O/toc.ncx", "<ncx><navMap><navPoint><navLabel><text>Part</text></navLabel><content src='t/a%20b.xhtml'/><navPoint><navLabel><text>Two</text></navLabel><content src='t/a%20b.xhtml#two'/></navPoint></navPoint></navMap><pageList><pageTarget value='7'><navLabel><text>7</text></navLabel><content src='t/a%20b.xhtml#two'/></pageTarget></pageList></ncx>"),
            ("O/t/a b.xhtml", "<html><head><link rel='stylesheet' href='../s/a.css'/><link rel='stylesheet' media='amzn-mobi' href='../s/k.css'/><style>p{margin:0}</style></head><body><p>One two</p><h2 id='two'>Three</h2><p>four <svg><image xlink:href='../i/c.JPG'/></svg></p></body></html>"),
            ("O/s/a.css", "@import url(\"b.css\"); p { color: red }"),
            ("O/s/b.css", "i { font-style: normal }"),
            ("O/i/c.JPG", "jpg"),
            ("O/f/x.otf", "otf"),
        ]);
        let b = read(&p).unwrap();
        let _ = std::fs::remove_file(p);
        assert_eq!((b.title.as_str(), b.author.as_str()), ("The Book", "A & B"));
        assert_eq!(b.marks, vec![(0, "Part".to_string()), (2, "Two".to_string())]);
        assert_eq!(b.prints, vec![(2, "7".to_string())]);
        assert_eq!(b.cover, Some((b"jpg".to_vec(), "jpg".to_string())));
        let look = b.look.unwrap();
        assert_eq!(look.doc["files"], json!({ "O/f/x.otf": "0.otf", "O/i/c.JPG": "1.jpg" }));
        assert_eq!(look.doc["sheets"], json!([{ "dir": "O/s/", "css": "i { font-style: normal }" }, { "dir": "O/s/", "css": "@import url(\"b.css\"); p { color: red }" }, { "dir": "O/t/", "css": "p{margin:0}" }]));
        assert_eq!(look.doc["sections"][0]["sheets"], json!([0, 1, 2]));
    }
}
