//! A web page saved as a file. Its own style sheets and the pictures beside it come along; nothing is read from the internet
//! or from outside the page's folder.

use super::{decode, esc, named_encoding, unbase64, Made};
use crate::epub::{percent, SKIP};
use crate::xhtml::{parse_as, Kind, Node};
use std::path::{Component, Path, PathBuf};

/// A picture or style sheet over this many bytes is left out.
const BIG: u64 = 30_000_000;

pub fn read(bytes: &[u8], dir: &Path) -> Result<Made, String> {
    let tree = parse_as(&decode(bytes, named_encoding(bytes).as_deref()), Kind::Web);
    let mut made = Made { lang: tree.find("html").and_then(|h| h.attr("lang").or(h.attr("xml:lang"))).unwrap_or_default().trim().to_string(), ..Default::default() };
    made.title = tree.find("title").map(|t| line(&t.text())).unwrap_or_default();
    let mut metas = vec![];
    tree.all("meta", &mut metas);
    let meta = |names: &[&str]| metas.iter().find(|m| m.attr("name").is_some_and(|n| names.contains(&n.to_lowercase().as_str()))).and_then(|m| m.attr("content")).map(line);
    made.author = meta(&["author", "dc.creator", "dcterms.creator", "citation_author"]).map(|a| author(&a)).unwrap_or_default();
    if let Some(t) = meta(&["dc.title", "dcterms.title"]).filter(|t| !t.is_empty()) {
        made.title = t;
    }
    let mut css = String::new();
    sheets(&tree, dir, &mut css);
    // a page without one gets the look of a made book
    made.css = if css.trim().is_empty() { String::new() } else { css };
    let mut from = Dir(dir);
    let mut page = Page { made: &mut made, from: &mut from, heads: true, out: String::new() };
    tree.find("body").unwrap_or(&tree).kids().iter().for_each(|k| page.put(k));
    made.body = page.out;
    Ok(made)
}

/// Where a page's pictures come from.
pub trait Pictures {
    fn bytes(&mut self, src: &str) -> Option<Vec<u8>>;
}

struct Dir<'a>(&'a Path);

impl Pictures for Dir<'_> {
    fn bytes(&mut self, src: &str) -> Option<Vec<u8>> {
        match src.trim().strip_prefix("data:") {
            Some(data) => Some(unbase64(data.split_once(";base64,")?.1)),
            None => std::fs::read(beside(self.0, src)?).ok(),
        }
    }
}

fn line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// As a library's catalogue writes a name, "Carroll, Lewis, 1832-1898", turned the usual way round. Without the years it could be two names.
fn author(s: &str) -> String {
    let Some((name, years)) = s.rsplit_once(',') else { return s.to_string() };
    if !years.contains(|c: char| c.is_ascii_digit()) || years.contains(char::is_alphabetic) {
        return s.to_string();
    }
    match name.split_once(", ") {
        Some((last, first)) if !first.contains(',') => format!("{} {}", first.trim(), last.trim()),
        _ => name.trim().to_string(),
    }
}

/// A file the page names, when it lies in the page's own folder.
fn beside(dir: &Path, link: &str) -> Option<PathBuf> {
    let link = percent(link.split(['#', '?']).next()?.trim());
    let file = Path::new(&link);
    // no drive, no "..", no "//server", no address
    if link.is_empty() || link.contains(':') || link.contains('\\') || !file.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir)) {
        return None;
    }
    let file = dir.join(file);
    std::fs::metadata(&file).is_ok_and(|m| m.is_file() && m.len() < BIG).then_some(file)
}

fn sheets(n: &Node, dir: &Path, out: &mut String) {
    let ours = n.attr("media").is_none_or(|m| m.split(',').any(|x| ["", "all", "screen"].contains(&x.trim())));
    if n.tag() == "style" && ours {
        out.push_str(&n.text());
        out.push('\n');
    } else if n.tag() == "link" && ours && n.attr("rel").is_some_and(|r| r.eq_ignore_ascii_case("stylesheet")) {
        if let Some(css) = n.attr("href").and_then(|h| beside(dir, h)).and_then(|f| std::fs::read(f).ok()) {
            out.push_str(&decode(&css, None));
            out.push('\n');
        }
    }
    n.kids().iter().for_each(|k| sheets(k, dir, out));
}

/// Writes a page's tree again as clean markup, with its headings and pictures put into the book.
pub struct Page<'a> {
    pub made: &'a mut Made,
    pub from: &'a mut dyn Pictures,
    /// Whether its headings are the contents.
    pub heads: bool,
    pub out: String,
}

impl Page<'_> {
    pub fn put(&mut self, n: &Node) {
        let Node::El { tag, attrs, kids } = n else {
            if let Node::Text(t) = n {
                self.out.push_str(&esc(t));
            }
            return;
        };
        if SKIP.contains(&tag.as_str()) {
            return;
        }
        if tag == "img" || tag == "image" {
            // the real picture of a page that loads it late stands in another attribute
            let bytes = ["src", "xlink:href", "href", "data-src", "recindex"].iter().filter_map(|k| n.attr(k)).find_map(|s| self.from.bytes(s));
            if let Some(name) = bytes.and_then(|b| self.made.picture(b)) {
                let size: String = ["class", "alt", "width", "height"].iter().filter_map(|k| Some(format!(" {k}=\"{}\"", esc(n.attr(k)?)))).collect();
                self.out.push_str(&format!("<img src=\"{name}\"{size}/>"));
            }
            return;
        }
        // a name with something XML doesn't allow in it is drawn as a plain box
        let name = if tag.is_empty() || !tag.chars().all(|c| c.is_ascii_alphanumeric()) { "span" } else { tag.as_str() };
        let level = tag.strip_prefix('h').and_then(|d| d.parse::<u8>().ok()).filter(|d| self.heads && (1..=6).contains(d));
        // an empty link with a name of its own leaves the heading's own id as it is
        let mark = level.map(|l| (l, line(&title(n)))).filter(|t| !t.1.is_empty()).map(|(l, t)| self.made.head(l, &t));
        self.out.push_str(&format!("<{name}"));
        for (k, v) in attrs {
            let fine = k.chars().all(|c| c.is_ascii_alphanumeric() || "-_:".contains(c)) && k.starts_with(|c: char| c.is_ascii_alphabetic());
            if fine && !k.starts_with("on") && k != "src" {
                self.out.push_str(&format!(" {k}=\"{}\"", esc(v)));
            }
        }
        if kids.is_empty() && mark.is_none() && ["br", "hr", "wbr", "col"].contains(&name) {
            self.out.push_str("/>");
            return;
        }
        self.out.push('>');
        if let Some(id) = mark {
            self.out.push_str(&format!("<a id=\"{id}\"></a>"));
        }
        kids.iter().for_each(|k| self.put(k));
        self.out.push_str(&format!("</{name}>"));
    }
}

/// A heading's words: a line break parts two of them.
fn title(n: &Node) -> String {
    match n {
        Node::Text(t) => t.clone(),
        n if n.tag() == "br" => " ".into(),
        n => n.kids().iter().map(title).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{text_of, DOT};
    use super::*;

    #[test]
    fn a_web_page_is_a_book() {
        let dir = std::env::temp_dir().join(format!("fonema-html-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("in")).unwrap();
        std::fs::write(dir.join("in/a b.gif"), unbase64(DOT)).unwrap();
        std::fs::write(dir.join("out.gif"), unbase64(DOT)).unwrap();
        let page = format!(
            "<!DOCTYPE html><html lang=pt-BR><head><title>\n Dom  Casmurro</title><meta name=Author content='Machado de Assis'><style>p {{ color: red }}</style></head>\
             <body onload='x()'><h2 id=c1>Um<br>dois</h2><p onclick=x()>Uma noite<p>destas,<sup><a id=r1 href='#n1'>[1]</a></sup> vindo<img src='a%20b.gif' alt=x><img src='../out.gif'><img src='http://x.y/z.gif'><img src='data:image/gif;base64,{DOT}'>\
             <script>no()</script><h2>Fim</h2><p>Da <b>cidade</b> &amp; do &lt;mar&gt;.<p id=n1><a href='#r1'>[1]</a> Nota."
        );
        let m = read(page.as_bytes(), &dir.join("in")).unwrap();
        assert_eq!((m.title.as_str(), m.author.as_str(), m.lang.as_str()), ("Dom Casmurro", "Machado de Assis", "pt-BR"));
        assert!(m.css.contains("color: red") && !m.body.contains("onclick") && !m.body.contains("no()"), "{}", m.body);
        assert_eq!((m.files.len(), m.body.matches("<img").count()), (1, 2));
        let t = text_of(&m);
        assert_eq!(t.words.join(" "), "Um dois Uma noite destas, vindo Fim Da cidade& do <mar>. Nota.");
        assert_eq!(t.marks, vec![(0, "Um dois".to_string()), (6, "Fim".to_string())]);
        assert_eq!((t.notes, t.refs.len()), (vec![(11, 12)], 1));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn names_as_a_catalogue_writes_them() {
        assert_eq!(["Carroll, Lewis, 1832-1898", "Machado de Assis, 1839-1908", "Poe, Edgar", "Ann Lee", "Homer, 750? BCE-650? BCE"].map(author), ["Lewis Carroll", "Machado de Assis", "Poe, Edgar", "Ann Lee", "Homer, 750? BCE-650? BCE"]);
    }

    #[test]
    fn only_files_beside_the_page() {
        let dir = std::env::temp_dir();
        for link in ["C:\\a.gif", "/a.gif", "//pc/a.gif", "../a.gif", "a/../../b.gif", "file:///a.gif", "", "#x"] {
            assert_eq!(beside(&dir, link), None, "{link}");
        }
    }
}
