//! Word's DOCX: a zip of XML files (ECMA-376). The text is in `word/document.xml`; what a paragraph is (a heading, a list
//! item) is said there or by its style.

use super::{note, note_ref, Blocks, Is, Line, Look, Made};
use crate::xhtml::{parse_as, Kind, Node};
use std::collections::HashMap;
use std::io::{Cursor, Read};

type Zip<'a> = zip::ZipArchive<Cursor<&'a [u8]>>;

pub fn read(bytes: &[u8]) -> Result<Made, String> {
    // a password makes it another kind of file, with the document inside as "EncryptedPackage"
    let locked: Vec<u8> = "EncryptedPackage".encode_utf16().flat_map(u16::to_le_bytes).collect();
    if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) && bytes.windows(locked.len()).any(|w| w == locked) {
        return Err("This document is locked with a password. Save a copy without it, then add that one.".into());
    }
    let bad = || "This DOCX file couldn’t be opened.".to_string();
    let mut zip = Zip::new(Cursor::new(bytes)).map_err(|_| bad())?;
    let main = xml(&mut zip, "_rels/.rels").and_then(|r| rels(&r, "").into_values().find(|t| t.1 == "officeDocument").map(|t| t.0)).unwrap_or_else(|| "word/document.xml".into());
    let tree = xml(&mut zip, &main).ok_or_else(bad)?;
    let dir = crate::epub::dir_of(&main);
    let rel = xml(&mut zip, &format!("{dir}_rels/{}.rels", &main[dir.len()..])).map(|r| rels(&r, &dir)).unwrap_or_default();
    let mut part = |kind: &str| rel.values().find(|t| t.1 == kind).and_then(|t| xml(&mut zip, &t.0));
    let (styles, numbers, foot, end) = (part("styles"), part("numbering"), part("footnotes"), part("endnotes"));
    let core = xml(&mut zip, "docProps/core.xml");
    let line = |name: &str| core.as_ref().and_then(|c| c.find(name)).map(|n| n.text().split_whitespace().collect::<Vec<_>>().join(" ")).unwrap_or_default();

    let mut d = Doc {
        zip,
        rel,
        made: Made { title: line("title").trim_start_matches("Microsoft Word - ").to_string(), author: line("creator"), lang: line("language"), ..Default::default() },
        styles: styles.as_ref().map(Style::all).unwrap_or_default(),
        lists: numbers.as_ref().map(Lists::new).unwrap_or_default(),
        calls: vec![],
        first: String::new(),
        titled: String::new(),
        boxes: vec![],
        in_note: false,
    };
    let mut out = Blocks::default();
    d.blocks(tree.find("body").unwrap_or(&tree), &mut out);
    let mut html = out.done();
    // the notes in the order the text calls them; a note can't call another
    d.in_note = true;
    for (k, (kind, id)) in std::mem::take(&mut d.calls).into_iter().enumerate() {
        let file = if kind == "footnote" { &foot } else { &end };
        let mut found = vec![];
        file.iter().for_each(|f| f.all(kind, &mut found));
        let mut b = Blocks::default();
        if let Some(n) = found.into_iter().find(|n| at(n, "id") == Some(&id)) {
            d.blocks(n, &mut b);
        }
        html.push_str(&note(k + 1, &b.done()));
    }
    d.made.body = html;
    if d.made.title.is_empty() {
        d.made.title = d.titled;
    }
    Ok(d.made)
}

fn xml(zip: &mut Zip, name: &str) -> Option<Node> {
    let mut v = vec![];
    zip.by_name(name.trim_start_matches('/')).ok()?.read_to_end(&mut v).ok()?;
    Some(parse_as(&super::decode(&v, None), Kind::Xml))
}

/// The files a part names, by id: path in the zip, and what it is.
fn rels(n: &Node, dir: &str) -> HashMap<String, (String, String)> {
    let mut found = vec![];
    n.all("relationship", &mut found);
    found
        .into_iter()
        .filter(|r| r.attr("targetmode") != Some("External"))
        .filter_map(|r| {
            let to = r.attr("target")?;
            let to = if to.starts_with('/') { crate::epub::resolve("", to) } else { crate::epub::resolve(dir, to) };
            Some((r.attr("id")?.to_string(), (to, r.attr("type")?.rsplit('/').next()?.to_string())))
        })
        .collect()
}

/// An attribute, whatever its prefix ("w:val").
fn at<'a>(n: &'a Node, name: &str) -> Option<&'a str> {
    let Node::El { attrs, .. } = n else { return None };
    attrs.iter().find(|a| a.0.rsplit(':').next() == Some(name)).map(|a| a.1.as_str())
}

fn kid<'a>(n: &'a Node, name: &str) -> Option<&'a Node> {
    n.kids().iter().find(|k| k.tag() == name)
}

fn val<'a>(n: &'a Node, name: &str) -> Option<&'a str> {
    at(kid(n, name)?, "val")
}

/// "<w:b/>" is on, "<w:b w:val='0'/>" is off.
fn on(n: &Node, name: &str) -> Option<bool> {
    kid(n, name).map(|k| !matches!(at(k, "val"), Some("0" | "false" | "off" | "none")))
}

#[derive(Clone, Default)]
struct Style {
    name: String,
    /// How deep a heading it is: 1 is the top.
    head: Option<u8>,
    list: Option<(String, usize)>,
    set: Option<&'static str>,
    look: Vec<Node>,
}

impl Style {
    fn all(n: &Node) -> HashMap<String, Style> {
        let mut found = vec![];
        n.all("style", &mut found);
        let by_id: HashMap<&str, &Node> = found.iter().filter_map(|s| Some((at(s, "styleid")?, *s))).collect();
        by_id.iter().map(|(id, n)| (id.to_string(), Style::of(n, &by_id, 0))).collect()
    }

    fn of(n: &Node, by_id: &HashMap<&str, &Node>, deep: usize) -> Style {
        let mut s = val(n, "basedon").filter(|_| deep < 20).and_then(|b| by_id.get(b)).map(|b| Style::of(b, by_id, deep + 1)).unwrap_or_default();
        s.name = val(n, "name").unwrap_or_default().to_lowercase();
        if let Some(d) = s.name.strip_prefix("heading ").and_then(|d| d.trim().parse().ok()) {
            s.head = Some(d);
        }
        if let Some(p) = kid(n, "ppr") {
            s.head = level(p).unwrap_or(s.head);
            s.set = set(p).unwrap_or(s.set);
            if let Some(x) = list(p, s.list.as_ref()) {
                s.list = x;
            }
        }
        s.look.extend(kid(n, "rpr").cloned());
        s
    }
}

/// Said in a paragraph itself: `Some(None)` is body text.
fn level(ppr: &Node) -> Option<Option<u8>> {
    let n: u8 = val(ppr, "outlinelvl")?.parse().ok()?;
    Some((n < 9).then_some(n + 1))
}

fn set(ppr: &Node) -> Option<Option<&'static str>> {
    Some(match val(ppr, "jc")? {
        "center" => Some("c"),
        "right" | "end" => Some("r"),
        _ => None,
    })
}

/// The list and how deep in it. A style can say the one and the paragraph the other; list 0 is none.
fn list(ppr: &Node, before: Option<&(String, usize)>) -> Option<Option<(String, usize)>> {
    let n = kid(ppr, "numpr")?;
    let id = val(n, "numid").map(String::from).or(before.map(|b| b.0.clone()))?;
    let deep = val(n, "ilvl").and_then(|l| l.parse().ok()).or(before.map(|b| b.1)).unwrap_or(0);
    Some((id != "0").then_some((id, deep)))
}

#[derive(Default)]
struct Lists {
    /// Each list's kind, by its id; lists of one kind count on together.
    kind: HashMap<String, String>,
    /// Each kind's levels: how it counts, its first number, what is written ("Chapter %1.").
    levels: HashMap<String, Vec<(String, i64, String)>>,
    counts: HashMap<String, Vec<Option<i64>>>,
    /// "Restart at 1": the number a list begins with at a level, though others of its kind came before.
    restarts: HashMap<(String, usize), i64>,
}

impl Lists {
    fn new(n: &Node) -> Lists {
        let (mut kinds, mut nums) = (vec![], vec![]);
        n.all("abstractnum", &mut kinds);
        n.all("num", &mut nums);
        let level = |l: &Node| (val(l, "numfmt").unwrap_or("decimal").to_string(), val(l, "start").and_then(|s| s.parse().ok()).unwrap_or(1), val(l, "lvltext").unwrap_or_default().to_string());
        Lists {
            kind: nums.iter().filter_map(|x| Some((at(x, "numid")?.to_string(), val(x, "abstractnumid")?.to_string()))).collect(),
            levels: kinds.iter().filter_map(|x| Some((at(x, "abstractnumid")?.to_string(), x.kids().iter().filter(|k| k.tag() == "lvl").map(level).collect()))).collect(),
            counts: HashMap::new(),
            restarts: nums.iter().flat_map(|x| x.kids().iter().filter(|k| k.tag() == "lvloverride").filter_map(|o| {
                Some(((at(x, "numid")?.to_string(), at(o, "ilvl")?.parse().ok()?), val(o, "startoverride")?.parse().ok()?))
            })).collect(),
        }
    }

    /// Counts one more item: its number (none for a dot) and what stands before it.
    fn next(&mut self, id: &str, deep: usize) -> Option<(Option<i64>, String)> {
        let kind = self.kind.get(id)?;
        let levels = self.levels.get(kind)?;
        let (how, start, text) = levels.get(deep)?;
        let counts = self.counts.entry(kind.clone()).or_default();
        counts.resize(levels.len().max(deep + 1), None);
        let n = self.restarts.remove(&(id.to_string(), deep)).unwrap_or_else(|| counts[deep].map_or(*start, |n| n + 1));
        counts[deep] = Some(n);
        counts[deep + 1..].fill(None);
        if how == "bullet" || how == "none" {
            return Some((None, String::new()));
        }
        let mut label = text.clone();
        for (i, l) in levels.iter().enumerate().take(deep + 1) {
            label = label.replace(&format!("%{}", i + 1), &numeral(counts[i].unwrap_or(l.1), &l.0));
        }
        Some((Some(n), label))
    }
}

fn numeral(n: i64, how: &str) -> String {
    let small = |s: String, low: bool| if low { s.to_lowercase() } else { s };
    match how {
        "upperRoman" | "lowerRoman" if (1..4000).contains(&n) => {
            let mut left = n;
            let mut s = String::new();
            for (v, r) in [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"), (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")] {
                while left >= v {
                    s.push_str(r);
                    left -= v;
                }
            }
            small(s, how == "lowerRoman")
        }
        "upperLetter" | "lowerLetter" if n > 0 => {
            let c = (b'A' + ((n - 1) % 26) as u8) as char;
            small(c.to_string().repeat(((n - 1) / 26 + 1).min(9) as usize), how == "lowerLetter")
        }
        "decimalZero" => format!("{n:02}"),
        _ => n.to_string(),
    }
}

struct Doc<'a> {
    zip: Zip<'a>,
    rel: HashMap<String, (String, String)>,
    made: Made,
    styles: HashMap<String, Style>,
    lists: Lists,
    /// The notes the text called, in order: "footnote" or "endnote", and the id.
    calls: Vec<(&'static str, String)>,
    /// What the next paragraph starts with: a big first letter stands in a paragraph of its own.
    first: String,
    /// The paragraph in the "Title" style.
    titled: String,
    /// Text boxes hang in a paragraph: they come after it.
    boxes: Vec<Node>,
    in_note: bool,
}

impl Doc<'_> {
    fn blocks(&mut self, n: &Node, out: &mut Blocks) {
        for k in n.kids() {
            match k.tag() {
                "p" => self.paragraph(k, out),
                "tbl" => self.table(k, out),
                "" | "sectpr" | "del" | "movefrom" => {}
                "alternatecontent" => k.kids().first().into_iter().for_each(|c| self.blocks(c, out)),
                _ => self.blocks(k, out),
            }
        }
        if !self.first.is_empty() {
            // nothing came after it
            out.raw(&format!("<p>{}</p>", std::mem::take(&mut self.first)));
        }
    }

    fn table(&mut self, n: &Node, out: &mut Blocks) {
        out.raw("<table>");
        let mut rows = vec![];
        rows_of(n, "tr", &mut rows);
        for r in rows {
            out.raw("<tr>");
            let mut cells = vec![];
            rows_of(r, "tc", &mut cells);
            for c in cells {
                let mut inside = Blocks::default();
                self.blocks(c, &mut inside);
                let span = kid(c, "tcpr").and_then(|p| val(p, "gridspan")).and_then(|s| s.parse::<u16>().ok()).filter(|&s| s > 1);
                out.raw(&format!("<td{}>{}</td>", span.map(|s| format!(" colspan=\"{s}\"")).unwrap_or_default(), inside.done()));
            }
            out.raw("</tr>");
        }
        out.raw("</table>");
    }

    fn paragraph(&mut self, n: &Node, out: &mut Blocks) {
        let ppr = kid(n, "ppr");
        let style = ppr.and_then(|p| val(p, "pstyle")).and_then(|s| self.styles.get(s)).cloned().unwrap_or_default();
        // Word's own contents page: its page numbers mean nothing here
        if style.name.strip_prefix("toc ").is_some_and(|d| d.parse::<u8>().is_ok()) {
            return;
        }
        let head = ppr.and_then(level).unwrap_or(style.head).filter(|_| !self.in_note);
        let list = ppr.and_then(|p| list(p, style.list.as_ref())).unwrap_or(style.list);
        let item = list.and_then(|(id, deep)| Some((self.lists.next(&id, deep)?, deep)));
        let mut line = Line::default();
        line.html(Look::default(), &std::mem::take(&mut self.first));
        if let (Some(((Some(_), label), _)), Some(_)) = (&item, head) {
            line.text(Look::default(), &format!("{} ", label.trim()));
        }
        self.runs(n, &mut line);
        let big = ppr.and_then(|p| kid(p, "framepr")).and_then(|f| at(f, "dropcap")).is_some_and(|d| d != "none");
        // its end was taken out in a tracked change: the next paragraph goes on with it
        let joined = ppr.and_then(|p| kid(p, "rpr")).is_some_and(|r| kid(r, "del").is_some());
        if big || joined {
            self.first = line.take();
            return;
        }
        let title = style.name == "title";
        if title && self.titled.is_empty() {
            self.titled = line.plain();
        }
        let is = match (head, item) {
            (Some(h), _) => Is::Head(h),
            // over the headings, and no part of the contents
            _ if title => {
                if !line.is_empty() {
                    out.raw(&format!("<h1>{}</h1>", line.take()));
                }
                return self.after(out);
            }
            (_, Some(((n, _), deep))) => Is::Item(n, deep),
            _ => ppr.and_then(set).unwrap_or(style.set).map_or(Is::Plain, Is::Set),
        };
        out.add(&mut self.made, is, &mut line);
        self.after(out);
    }

    fn after(&mut self, out: &mut Blocks) {
        for b in std::mem::take(&mut self.boxes) {
            self.blocks(&b, out);
        }
    }

    /// What stands in a paragraph, whatever it is wrapped in (a link, a field, a change that was taken).
    fn runs(&mut self, n: &Node, line: &mut Line) {
        for k in n.kids() {
            match k.tag() {
                "r" => {
                    let look = self.look(k);
                    if let Some(look) = look {
                        self.run(k, look, line);
                    }
                }
                "" | "ppr" | "del" | "movefrom" | "instrtext" => {}
                "alternatecontent" => k.kids().first().into_iter().for_each(|c| self.runs(c, line)),
                _ => self.runs(k, line),
            }
        }
    }

    /// None for hidden text.
    fn look(&self, run: &Node) -> Option<Look> {
        let own = kid(run, "rpr");
        let style = own.and_then(|p| val(p, "rstyle")).and_then(|s| self.styles.get(s));
        let mut l = Look::default();
        let mut hidden = false;
        for p in style.iter().flat_map(|s| &s.look).chain(own) {
            l.bold = on(p, "b").unwrap_or(l.bold);
            l.italic = on(p, "i").unwrap_or(l.italic);
            l.under = on(p, "u").unwrap_or(l.under);
            l.strike = on(p, "strike").or(on(p, "dstrike")).unwrap_or(l.strike);
            l.small_caps = on(p, "smallcaps").unwrap_or(l.small_caps);
            hidden = on(p, "vanish").unwrap_or(hidden);
            if let Some(v) = val(p, "vertalign") {
                (l.raised, l.lowered) = (v == "superscript", v == "subscript");
            }
        }
        (!hidden).then_some(l)
    }

    fn run(&mut self, n: &Node, look: Look, line: &mut Line) {
        for k in n.kids() {
            match k.tag() {
                "t" => line.text(look, &k.text()),
                "tab" | "ptab" => line.text(look, " "),
                "br" | "cr" if !matches!(at(k, "type"), Some("page" | "column")) => line.html(look, "<br/>"),
                "nobreakhyphen" => line.text(look, "\u{2011}"),
                "footnotereference" | "endnotereference" if !self.in_note => {
                    let kind = if k.tag() == "footnotereference" { "footnote" } else { "endnote" };
                    self.calls.push((kind, at(k, "id").unwrap_or_default().to_string()));
                    line.html(Look::default(), &note_ref(self.calls.len()));
                    // a mark of the writer's own may follow; the number is ours
                    if at(k, "custommarkfollows").is_some_and(|v| v != "0" && v != "false") {
                        return;
                    }
                }
                "blip" | "imagedata" => {
                    let file = at(k, "embed").or(at(k, "id")).and_then(|id| self.rel.get(id)).map(|r| r.0.clone());
                    let mut v = vec![];
                    let got = file.is_some_and(|f| self.zip.by_name(&f).is_ok_and(|mut z| z.read_to_end(&mut v).is_ok()));
                    if let Some(name) = got.then(|| self.made.picture(v)).flatten() {
                        line.html(look, &format!("<img src=\"{name}\" alt=\"\"/>"));
                    }
                }
                "txbxcontent" => self.boxes.push(k.clone()),
                "alternatecontent" => k.kids().first().into_iter().for_each(|c| self.run(c, look, line)),
                "" | "rpr" | "instrtext" | "deltext" | "br" | "cr" => {}
                _ => self.run(k, look, line),
            }
        }
    }
}

/// The rows of a table or the cells of a row, also when they are wrapped in something, but none of a table inside.
fn rows_of<'a>(n: &'a Node, tag: &str, out: &mut Vec<&'a Node>) {
    for k in n.kids() {
        if k.tag() == tag {
            out.push(k);
        } else if !matches!(k.tag(), "tbl" | "p" | "del") {
            rows_of(k, tag, out);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::text_of;
    use super::*;
    use std::io::Write;

    fn docx(files: &[(&str, &str)]) -> Vec<u8> {
        let mut z = zip::ZipWriter::new(Cursor::new(vec![]));
        for (f, t) in files {
            z.start_file(*f, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(t.as_bytes()).unwrap();
        }
        z.finish().unwrap().into_inner()
    }

    const STYLES: &str = "<w:styles><w:style w:styleId='H1'><w:name w:val='heading 1'/><w:rPr><w:b/></w:rPr></w:style><w:style w:styleId='Mine'><w:name w:val='My chapter'/><w:basedOn w:val='H1'/></w:style>\
        <w:style w:styleId='T'><w:name w:val='Title'/></w:style><w:style w:styleId='C'><w:name w:val='toc 1'/></w:style><w:style w:styleId='E'><w:name w:val='Emphasis'/><w:rPr><w:i/></w:rPr></w:style></w:styles>";
    const RELS: &str = "<Relationships><Relationship Id='r1' Type='http://x/styles' Target='styles.xml'/><Relationship Id='r2' Type='http://x/footnotes' Target='footnotes.xml'/><Relationship Id='r3' Type='http://x/numbering' Target='/word/numbering.xml'/></Relationships>";

    #[test]
    fn a_document_with_its_headings_lists_and_notes() {
        let p = |props: &str, inside: &str| format!("<w:p><w:pPr>{props}</w:pPr>{inside}</w:p>");
        let t = |s: &str| format!("<w:r><w:t xml:space='preserve'>{s}</w:t></w:r>");
        let body = [
            p("<w:pStyle w:val='T'/>", &t("My Book")),
            p("<w:pStyle w:val='C'/>", &t("One 3")),
            p("<w:pStyle w:val='Mine'/><w:numPr><w:numId w:val='7'/></w:numPr>", &t("The start")),
            p("<w:framePr w:dropCap='drop'/>", &t("C")),
            p("<w:jc w:val='center'/>", &format!("{}<w:r><w:rPr><w:rStyle w:val='E'/></w:rPr><w:t>me</w:t></w:r><w:ins>{}</w:ins><w:del>{}</w:del><w:r><w:rPr><w:vanish/></w:rPr><w:t>secret</w:t></w:r><w:r><w:footnoteReference w:id='4'/></w:r>{}", t("all "), t(" Ish"), t("gone"), t("mael."))),
            p("<w:numPr><w:ilvl w:val='0'/><w:numId w:val='8'/></w:numPr>", &t("dot")),
            "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:sdt><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:sdt></w:tr></w:tbl>".into(),
            p("<w:pStyle w:val='Mine'/><w:numPr><w:numId w:val='7'/></w:numPr>", &t("The end")),
        ]
        .concat();
        let m = read(&docx(&[
            ("word/document.xml", &format!("<w:document><w:body>{body}</w:body></w:document>")),
            ("word/_rels/document.xml.rels", RELS),
            ("word/styles.xml", STYLES),
            ("word/numbering.xml", "<w:numbering><w:abstractNum w:abstractNumId='1'><w:lvl w:ilvl='0'><w:start w:val='1'/><w:numFmt w:val='upperRoman'/><w:lvlText w:val='Chapter %1.'/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId='2'><w:lvl w:ilvl='0'><w:numFmt w:val='bullet'/></w:lvl></w:abstractNum><w:num w:numId='7'><w:abstractNumId w:val='1'/></w:num><w:num w:numId='8'><w:abstractNumId w:val='2'/></w:num></w:numbering>"),
            ("word/footnotes.xml", "<w:footnotes><w:footnote w:id='0' w:type='separator'><w:p/></w:footnote><w:footnote w:id='4'><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t> A whaler.</w:t></w:r></w:p></w:footnote></w:footnotes>"),
        ]))
        .unwrap();
        assert!(m.body.contains("<p class=\"c\">Call <i>me</i> Ish<sup>"), "{}", m.body);
        assert!(m.body.contains("<ul><li>dot</li></ul><table><tr><td><p>a</p></td><td><p>b</p></td></tr></table>"), "{}", m.body);
        let b = text_of(&m);
        assert_eq!(b.title, "My Book");
        assert_eq!(b.words.join(" "), "My Book Chapter I. The start Call me Ish mael. dot a b Chapter II. The end A whaler.");
        assert_eq!(b.marks.iter().map(|m| m.1.as_str()).collect::<Vec<_>>(), ["Chapter I. The start", "Chapter II. The end"]);
        assert_eq!((b.notes.len(), b.refs.len()), (1, 1));
    }

    #[test]
    fn a_paragraph_whose_end_was_deleted_goes_on() {
        let p = |end: &str, t: &str| format!("<w:p><w:pPr><w:rPr>{end}</w:rPr></w:pPr><w:r><w:t>{t}</w:t></w:r></w:p>");
        let body = [p("<w:del/>", "One"), p("", "word"), p("<w:del/>", "Last")].concat();
        let m = read(&docx(&[("word/document.xml", &format!("<w:document><w:body>{body}</w:body></w:document>"))])).unwrap();
        assert_eq!(m.body, "<p>Oneword</p><p>Last</p>");
    }

    #[test]
    fn a_list_restarted_in_word_counts_from_one_again() {
        let p = |list: u8, t: &str| format!("<w:p><w:pPr><w:numPr><w:ilvl w:val='0'/><w:numId w:val='{list}'/></w:numPr></w:pPr><w:r><w:t>{t}</w:t></w:r></w:p>");
        let body = [p(1, "a"), p(1, "b"), p(2, "c"), p(2, "d"), "<w:p><w:r><w:t>Between</w:t></w:r></w:p>".into(), p(2, "e")].concat();
        let numbers = "<w:numbering><w:abstractNum w:abstractNumId='0'><w:lvl w:ilvl='0'><w:start w:val='1'/><w:numFmt w:val='decimal'/><w:lvlText w:val='%1.'/></w:lvl></w:abstractNum><w:num w:numId='1'><w:abstractNumId w:val='0'/></w:num><w:num w:numId='2'><w:abstractNumId w:val='0'/><w:lvlOverride w:ilvl='0'><w:startOverride w:val='1'/></w:lvlOverride></w:num></w:numbering>";
        let m = read(&docx(&[("word/document.xml", &format!("<w:document><w:body>{body}</w:body></w:document>")), ("word/_rels/document.xml.rels", RELS), ("word/numbering.xml", numbers)])).unwrap();
        assert_eq!(m.body, "<ol><li>a</li><li>b</li></ol><ol><li>c</li><li>d</li></ol><p>Between</p><ol start=\"3\"><li>e</li></ol>");
    }

    #[test]
    fn a_password_is_said() {
        let mut f = vec![0xD0, 0xCF, 0x11, 0xE0, 0, 0];
        f.extend("EncryptedPackage".encode_utf16().flat_map(u16::to_le_bytes));
        assert!(read(&f).err().unwrap().contains("password"));
        assert_eq!(read(b"PK no").err().unwrap(), "This DOCX file couldn’t be opened.");
    }

    #[test]
    fn numbers_as_word_writes_them() {
        assert_eq!([(4, "upperRoman"), (19, "lowerRoman"), (28, "lowerLetter"), (3, "decimalZero"), (12, "decimal")].map(|(n, h)| numeral(n, h)), ["IV", "xix", "bb", "03", "12"]);
    }
}
