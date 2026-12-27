//! FictionBook 2: one XML file with the text, the notes and the pictures (http://www.fictionbook.org). `.fbz` is the same, zipped.

use super::{decode, esc, named_encoding, unbase64, Made};
use crate::xhtml::{parse_as, Kind, Node};
use std::collections::HashMap;
use std::io::Read;

pub fn read(bytes: &[u8]) -> Result<Made, String> {
    let bad = || "This FB2 file couldn’t be opened.".to_string();
    let mut inside = vec![];
    let bytes = if bytes.starts_with(b"PK") {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| bad())?;
        let at = (0..zip.len()).find(|&i| zip.by_index(i).is_ok_and(|f| f.name().to_lowercase().ends_with(".fb2"))).ok_or_else(bad)?;
        zip.by_index(at).map_err(|_| bad())?.read_to_end(&mut inside).map_err(|_| bad())?;
        &inside[..]
    } else {
        bytes
    };
    let tree = parse_as(&decode(bytes, named_encoding(bytes).as_deref()), Kind::Xml);
    let book = tree.find("fictionbook").ok_or_else(bad)?;
    let mut b = Book { made: Made::default(), pictures: HashMap::new(), notes: vec![], numbers: HashMap::new() };
    for n in book.kids().iter().filter(|n| n.tag() == "binary") {
        if let (Some(id), Some(name)) = (n.attr("id"), b.made.picture(unbase64(&n.text()))) {
            b.pictures.insert(id.to_string(), name);
        }
    }
    if let Some(info) = book.find("title-info") {
        let line = |name: &str| info.kids().iter().find(|k| k.tag() == name).map(|k| words(&k.text())).unwrap_or_default();
        b.made.title = line("book-title");
        b.made.lang = line("lang");
        b.made.author = info.kids().iter().filter(|k| k.tag() == "author").map(author).filter(|a| !a.is_empty()).collect::<Vec<_>>().join(", ");
        b.made.cover = info.find("coverpage").and_then(|c| c.find("image")).and_then(|i| b.pictures.get(link(i)?)).cloned().unwrap_or_default();
    }
    // the first body is the book; those with a name after it hold its notes
    let mut text: Vec<&Node> = vec![];
    for n in book.kids().iter().filter(|n| n.tag() == "body") {
        if text.is_empty() || n.attr("name").is_none() {
            text.push(n);
        } else {
            b.find_notes(n);
        }
    }
    let mut out = String::new();
    for n in text {
        n.kids().iter().for_each(|k| b.block(k, 1, &mut out));
    }
    // in the order the text calls them, and then those it never calls
    let mut left: Vec<(usize, &Node)> = std::mem::take(&mut b.notes).into_iter().map(|(id, n)| (b.numbers.get(id).copied().unwrap_or(usize::MAX), n)).collect();
    left.sort_by_key(|n| n.0);
    for (k, n) in left {
        let mut inner = String::new();
        // the number it opens with is the one the text has
        n.kids().iter().filter(|c| k == usize::MAX || c.tag() != "title").for_each(|c| b.block(c, 6, &mut inner));
        out.push_str(&if k == usize::MAX { format!("<aside epub:type=\"footnote\">{inner}</aside>") } else { super::note(k, &inner) });
    }
    b.made.body = out;
    Ok(b.made)
}

fn words(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn author(n: &Node) -> String {
    let part = |name: &str| n.find(name).map(|k| words(&k.text())).filter(|t| !t.is_empty());
    let name = [part("first-name"), part("middle-name"), part("last-name")].into_iter().flatten().collect::<Vec<_>>().join(" ");
    if name.is_empty() { part("nickname").unwrap_or_default() } else { name }
}

/// The id a link or a picture names: `l:href="#id"`, whatever the prefix.
fn link(n: &Node) -> Option<&str> {
    let Node::El { attrs, .. } = n else { return None };
    attrs.iter().find(|a| a.0 == "href" || a.0.ends_with(":href"))?.1.trim().strip_prefix('#')
}

struct Book<'a> {
    made: Made,
    pictures: HashMap<String, String>,
    notes: Vec<(&'a str, &'a Node)>,
    /// The number of each note the text has called so far.
    numbers: HashMap<&'a str, usize>,
}

impl<'a> Book<'a> {
    fn find_notes(&mut self, n: &'a Node) {
        for k in n.kids().iter().filter(|k| k.tag() == "section") {
            match k.attr("id") {
                Some(id) => self.notes.push((id, k)),
                None => self.find_notes(k),
            }
        }
    }

    fn all(&mut self, n: &'a Node, deep: u8, out: &mut String) {
        n.kids().iter().for_each(|k| self.block(k, deep, out));
    }

    fn block(&mut self, n: &'a Node, deep: u8, out: &mut String) {
        let mut wrap = |b: &mut Self, open: &str, shut: &str| {
            out.push_str(open);
            b.all(n, deep, out);
            out.push_str(shut);
        };
        match n.tag() {
            "section" => {
                out.push_str("<div>");
                self.all(n, deep + 1, out);
                out.push_str("</div>");
            }
            "title" => {
                let lines: Vec<&Node> = n.kids().iter().filter(|k| k.tag() == "p").collect();
                let title = lines.iter().map(|l| words(&plain(l))).filter(|l| !l.is_empty()).collect::<Vec<_>>();
                let html: Vec<String> = lines.iter().map(|l| self.inline(l)).collect();
                // "Chapter 1" and its name on the next line are one entry
                let title = title.iter().fold(String::new(), |t, l| if t.is_empty() { l.clone() } else if t.ends_with(|c: char| c.is_alphanumeric()) { format!("{t}. {l}") } else { format!("{t} {l}") });
                if title.is_empty() {
                    return;
                }
                let (h, id) = (deep.clamp(1, 6), self.made.head(deep, &title));
                out.push_str(&format!("<h{h} id=\"{id}\">{}</h{h}>", html.join("<br/>")));
            }
            "epigraph" => wrap(self, "<blockquote class=\"epi\">", "</blockquote>"),
            "cite" => wrap(self, "<blockquote>", "</blockquote>"),
            "poem" => wrap(self, "<div class=\"poem\">", "</div>"),
            "stanza" => wrap(self, "<div class=\"stanza\">", "</div>"),
            "annotation" => wrap(self, "<div>", "</div>"),
            "table" => wrap(self, "<table>", "</table>"),
            "tr" => wrap(self, "<tr>", "</tr>"),
            t @ ("td" | "th") => {
                let span: String = ["colspan", "rowspan"].iter().filter_map(|k| Some(format!(" {k}=\"{}\"", esc(n.attr(k)?)))).collect();
                let cell = self.inline(n);
                out.push_str(&format!("<{t}{span}>{cell}</{t}>"));
            }
            "empty-line" => out.push_str("<p class=\"gap\">\u{a0}</p>"),
            "image" => {
                if let Some(p) = self.picture(n) {
                    out.push_str(&format!("<div class=\"pic\">{p}</div>"));
                }
            }
            t @ ("p" | "v" | "subtitle" | "text-author" | "date") => {
                let class = match t {
                    "v" => " class=\"v\"",
                    "subtitle" => " class=\"sub\"",
                    "text-author" | "date" => " class=\"by\"",
                    _ => "",
                };
                let line = self.inline(n);
                out.push_str(&format!("<p{class}>{line}</p>"));
            }
            "" => {}
            _ => self.all(n, deep, out),
        }
    }

    fn picture(&self, n: &Node) -> Option<String> {
        Some(format!("<img src=\"{}\" alt=\"{}\"/>", self.pictures.get(link(n)?)?, esc(n.attr("alt").unwrap_or_default())))
    }

    fn inline(&mut self, n: &'a Node) -> String {
        let mut out = String::new();
        for k in n.kids() {
            let Node::El { tag, .. } = k else {
                out.push_str(&esc(&k.text()));
                continue;
            };
            let to = match tag.as_str() {
                "strong" => "b",
                "emphasis" => "i",
                "strikethrough" => "s",
                "sub" => "sub",
                "sup" => "sup",
                "code" => "code",
                "image" => {
                    out.push_str(&self.picture(k).unwrap_or_default());
                    continue;
                }
                "a" => {
                    let note = link(k).and_then(|id| self.notes.iter().find(|n| n.0 == id)).map(|n| n.0);
                    match note {
                        // called again, it keeps its number and has no way back from there
                        Some(id) if self.numbers.contains_key(id) => {
                            let n = self.numbers[id];
                            out.push_str(&format!("<sup><a epub:type=\"noteref\" href=\"#fonema-n{n}\">{n}</a></sup>"));
                        }
                        Some(id) => {
                            let n = self.numbers.len() + 1;
                            self.numbers.insert(id, n);
                            out.push_str(&super::note_ref(n));
                        }
                        None => out.push_str(&self.inline(k)),
                    }
                    continue;
                }
                _ => "span",
            };
            let inside = self.inline(k);
            out.push_str(&format!("<{to}>{inside}</{to}>"));
        }
        out
    }
}

/// A title's words, without the numbers of its notes.
fn plain(n: &Node) -> String {
    match n {
        Node::Text(t) => t.clone(),
        n if n.tag() == "a" && n.attr("type") == Some("note") => String::new(),
        n => n.kids().iter().map(plain).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{text_of, DOT};
    use super::*;

    #[test]
    fn a_fictionbook_with_notes_verse_and_a_cover() {
        let xml = format!(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?><FictionBook xmlns:l=\"http://www.w3.org/1999/xlink\"><description><title-info><author><first-name>Leo</first-name><last-name>Tolstoy</last-name></author><author><nickname>Ann</nickname></author><book-title>War</book-title><coverpage><image l:href=\"#c.gif\"/></coverpage><lang>en</lang></title-info><document-info><author><nickname>typist</nickname></author></document-info></description>\
             <body><title><p>War</p></title><section><title><p>Part 1</p></title><epigraph><p>So be it.</p><text-author>N.</text-author></epigraph><section><title><p>Chapter 1</p><p>The ball</p></title><p>Well,<a l:href=\"#n2\" type=\"note\">[2]</a> <emphasis>prin</emphasis>ce<a l:href=\"#n1\" type=\"note\">[1]</a>.</p><empty-line/><poem><stanza><v>One line</v><v>and two</v></stanza></poem></section></section></body>\
             <body name=\"notes\"><title><p>Notes</p></title><section id=\"n1\"><title><p>1</p></title><p>First.</p></section><section id=\"n2\"><title><p>2</p></title><p>Second <strong>one</strong>.</p></section></body><binary id=\"c.gif\" content-type=\"image/gif\">{DOT}</binary></FictionBook>"
        );
        let m = read(xml.as_bytes()).unwrap();
        assert_eq!((m.title.as_str(), m.author.as_str(), m.cover.as_str()), ("War", "Leo Tolstoy, Ann", "i0.gif"));
        let t = text_of(&m);
        assert_eq!(t.words.join(" "), "War Part 1 So be it. N. Chapter 1 The ball Well, prince. One line and two Second one. First.");
        assert_eq!(t.marks.iter().map(|m| m.1.as_str()).collect::<Vec<_>>(), ["War", "Part 1", "Chapter 1. The ball"]);
        assert_eq!(t.notes.iter().map(|n| t.words[n.0..n.1].join(" ")).collect::<Vec<_>>(), ["Second one.", "First."]);
        assert_eq!(t.refs.iter().map(|r| (r.at, r.label.as_str())).collect::<Vec<_>>(), [(12, "1"), (13, "2")]);
        assert!(t.cover.is_some());
    }
}
