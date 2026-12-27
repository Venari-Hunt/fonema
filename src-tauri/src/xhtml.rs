//! A book page's markup as a tree. Forgiving, as EPUBs in the wild are: a stray end tag is ignored, an element left open
//! ends with the page.

#[derive(Debug, Clone, PartialEq)]
pub enum Node {
    El { tag: String, attrs: Vec<(String, String)>, kids: Vec<Node> },
    Text(String),
}

impl Node {
    pub fn attr(&self, name: &str) -> Option<&str> {
        match self {
            Node::El { attrs, .. } => attrs.iter().find(|a| a.0 == name).map(|a| a.1.as_str()),
            Node::Text(_) => None,
        }
    }

    pub fn tag(&self) -> &str {
        match self {
            Node::El { tag, .. } => tag,
            Node::Text(_) => "",
        }
    }

    pub fn kids(&self) -> &[Node] {
        match self {
            Node::El { kids, .. } => kids,
            Node::Text(_) => &[],
        }
    }

    /// The first element with this tag, itself included, in document order.
    pub fn find(&self, name: &str) -> Option<&Node> {
        if self.tag() == name {
            return Some(self);
        }
        self.kids().iter().find_map(|k| k.find(name))
    }

    /// Every element with this tag, in document order.
    pub fn all<'a>(&'a self, name: &str, out: &mut Vec<&'a Node>) {
        if self.tag() == name {
            out.push(self);
        }
        self.kids().iter().for_each(|k| k.all(name, out));
    }

    pub fn text(&self) -> String {
        match self {
            Node::Text(t) => t.clone(),
            Node::El { kids, .. } => kids.iter().map(Node::text).collect(),
        }
    }
}

const VOID: [&str; 12] = ["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "wbr"];

/// What kind of markup a text is.
#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    /// An EPUB's page.
    Page,
    /// A web page, where a paragraph, a list item or a table cell may never be closed.
    Web,
    /// Anything else: "style" and "link" are names like any other.
    Xml,
}

/// The whole document under one nameless element. Tag and attribute names are lower case; a tag loses its prefix
/// ("svg:image" is "image"), an attribute keeps it ("epub:type").
pub fn parse(s: &str) -> Node {
    parse_as(s, Kind::Page)
}

/// Elements inside each other: no book needs more, and every walk of the tree goes as deep as it is.
const DEEP: usize = 300;

/// The tags that end an open paragraph.
const ENDS_P: [&str; 27] = [
    "address", "article", "aside", "blockquote", "center", "div", "dl", "fieldset", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header",
    "hr", "main", "nav", "ol", "p", "pre", "section", "table", "ul",
];

/// Which open elements a new one ends in a web page, and where the look for them stops.
fn ended_by(tag: &str) -> (&'static [&'static str], &'static [&'static str]) {
    match tag {
        "li" => (&["li"], &["ul", "ol", "menu"]),
        "dt" | "dd" => (&["dt", "dd"], &["dl"]),
        "td" | "th" => (&["td", "th"], &["tr", "table"]),
        "tr" => (&["tr"], &["table"]),
        "tbody" | "tfoot" => (&["thead", "tbody"], &["table"]),
        "body" => (&["head"], &[]),
        _ if ENDS_P.contains(&tag) => (&["p"], &["td", "th", "table", "caption", "li", "dd", "button"]),
        _ => (&[], &[]),
    }
}

pub fn parse_as(s: &str, kind: Kind) -> Node {
    struct Open {
        tag: String,
        attrs: Vec<(String, String)>,
        kids: Vec<Node>,
    }
    fn close(stack: &mut Vec<Open>) {
        let Some(o) = stack.pop() else { return };
        if let Some(up) = stack.last_mut() {
            up.kids.push(Node::El { tag: o.tag, attrs: o.attrs, kids: o.kids });
        }
    }
    let mut stack = vec![Open { tag: String::new(), attrs: vec![], kids: vec![] }];
    let mut rest = s;
    while !rest.is_empty() {
        let Some(i) = rest.find('<') else {
            push_text(&mut stack.last_mut().unwrap().kids, &entities(rest));
            break;
        };
        if i > 0 {
            push_text(&mut stack.last_mut().unwrap().kids, &entities(&rest[..i]));
        }
        rest = &rest[i..];
        if let Some(r) = rest.strip_prefix("<!--") {
            rest = r.find("-->").map_or("", |e| &r[e + 3..]);
        } else if let Some(r) = rest.strip_prefix("<![CDATA[") {
            let e = r.find("]]>").unwrap_or(r.len());
            push_text(&mut stack.last_mut().unwrap().kids, &r[..e]);
            rest = r.get(e + 3..).unwrap_or("");
        } else if rest.starts_with("<!") || rest.starts_with("<?") {
            rest = rest.find('>').map_or("", |e| &rest[e + 1..]);
        } else if let Some(r) = rest.strip_prefix("</") {
            let e = r.find('>').unwrap_or(r.len());
            let name = local(&r[..e]);
            if let Some(at) = stack.iter().rposition(|o| o.tag == name).filter(|&at| at > 0) {
                while stack.len() > at {
                    close(&mut stack);
                }
            }
            rest = r.get(e + 1..).unwrap_or("");
        } else if rest[1..].starts_with(|c: char| c.is_ascii_alphabetic()) {
            let end = tag_end(rest);
            let inside = &rest[1..end];
            rest = rest.get(end + 1..).unwrap_or("");
            let (body, alone) = match inside.strip_suffix('/') {
                Some(b) => (b, true),
                None => (inside, false),
            };
            let cut = body.find(|c: char| c.is_whitespace()).unwrap_or(body.len());
            let tag = local(&body[..cut]);
            let attrs = attrs(&body[cut..]);
            if kind == Kind::Web {
                let (ends, stops) = ended_by(&tag);
                let open = stack.iter().rposition(|o| ends.contains(&o.tag.as_str()) || stops.contains(&o.tag.as_str()));
                if let Some(at) = open.filter(|&at| ends.contains(&stack[at].tag.as_str())) {
                    while stack.len() > at {
                        close(&mut stack);
                    }
                }
            }
            // what is in these is no markup
            if !alone && kind != Kind::Xml && (tag == "script" || tag == "style") {
                let stop = format!("</{tag}");
                let e = rest.to_ascii_lowercase().find(&stop).unwrap_or(rest.len());
                let kids = vec![Node::Text(rest[..e].to_string())];
                stack.last_mut().unwrap().kids.push(Node::El { tag, attrs, kids });
                rest = rest[e..].find('>').map_or("", |x| &rest[e + x + 1..]);
                continue;
            }
            if stack.len() > DEEP {
                continue;
            }
            let leaf = alone || kind != Kind::Xml && VOID.contains(&tag.as_str());
            stack.push(Open { tag, attrs, kids: vec![] });
            if leaf {
                close(&mut stack);
            }
        } else {
            push_text(&mut stack.last_mut().unwrap().kids, "<");
            rest = &rest[1..];
        }
    }
    while stack.len() > 1 {
        close(&mut stack);
    }
    let root = stack.pop().unwrap();
    Node::El { tag: root.tag, attrs: root.attrs, kids: root.kids }
}

fn push_text(kids: &mut Vec<Node>, t: &str) {
    match kids.last_mut() {
        Some(Node::Text(last)) => last.push_str(t),
        _ => kids.push(Node::Text(t.to_string())),
    }
}

/// Where a tag ends: the first ">" outside quotes.
fn tag_end(s: &str) -> usize {
    let mut q = None;
    for (i, c) in s.char_indices() {
        match (q, c) {
            (None, '>') => return i,
            (None, '"' | '\'') => q = Some(c),
            (Some(x), _) if x == c => q = None,
            _ => {}
        }
    }
    // a quote never closed: end at the first ">" there is
    s.find('>').unwrap_or(s.len())
}

fn local(name: &str) -> String {
    let n = name.trim();
    n.rsplit(':').next().unwrap_or(n).to_ascii_lowercase()
}

fn attrs(s: &str) -> Vec<(String, String)> {
    let mut out = vec![];
    let mut rest = s.trim_start();
    while !rest.is_empty() {
        let cut = rest.find(|c: char| c == '=' || c.is_whitespace()).unwrap_or(rest.len());
        let name = rest[..cut].to_ascii_lowercase();
        rest = rest[cut..].trim_start();
        let mut value = String::new();
        if let Some(r) = rest.strip_prefix('=') {
            let r = r.trim_start();
            let (v, after) = match r.chars().next() {
                Some(q @ ('"' | '\'')) => {
                    let e = r[1..].find(q).map_or(r.len(), |e| e + 1);
                    (&r[1..e], r.get(e + 1..).unwrap_or(""))
                }
                _ => r.split_at(r.find(char::is_whitespace).unwrap_or(r.len())),
            };
            value = entities(v);
            rest = after.trim_start();
        }
        if !name.is_empty() {
            out.push((name, value));
        }
    }
    out
}

/// The names of the characters U+00A0 to U+00FF, in order: EPUB 2 books may write "é" as "&eacute;".
const LATIN1: [&str; 96] = [
    "nbsp", "iexcl", "cent", "pound", "curren", "yen", "brvbar", "sect", "uml", "copy", "ordf", "laquo", "not", "shy", "reg", "macr", "deg", "plusmn",
    "sup2", "sup3", "acute", "micro", "para", "middot", "cedil", "sup1", "ordm", "raquo", "frac14", "frac12", "frac34", "iquest", "Agrave", "Aacute",
    "Acirc", "Atilde", "Auml", "Aring", "AElig", "Ccedil", "Egrave", "Eacute", "Ecirc", "Euml", "Igrave", "Iacute", "Icirc", "Iuml", "ETH", "Ntilde",
    "Ograve", "Oacute", "Ocirc", "Otilde", "Ouml", "times", "Oslash", "Ugrave", "Uacute", "Ucirc", "Uuml", "Yacute", "THORN", "szlig", "agrave",
    "aacute", "acirc", "atilde", "auml", "aring", "aelig", "ccedil", "egrave", "eacute", "ecirc", "euml", "igrave", "iacute", "icirc", "iuml", "eth",
    "ntilde", "ograve", "oacute", "ocirc", "otilde", "ouml", "divide", "oslash", "ugrave", "uacute", "ucirc", "uuml", "yacute", "thorn", "yuml",
];

pub fn entities(s: &str) -> String {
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
            "mdash" => Some('—'),
            "ndash" => Some('–'),
            "hellip" => Some('…'),
            "lsquo" => Some('‘'),
            "rsquo" => Some('’'),
            "ldquo" => Some('“'),
            "rdquo" => Some('”'),
            _ if name.starts_with("#x") || name.starts_with("#X") => u32::from_str_radix(&name[2..], 16).ok().and_then(char::from_u32),
            _ if name.starts_with('#') => name[1..].parse().ok().and_then(char::from_u32),
            _ => LATIN1.iter().position(|&n| n == name).and_then(|i| char::from_u32(0xA0 + i as u32)),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_web_page_leaves_its_paragraphs_open() {
        let n = parse_as("<head><title>T</title><body><p>One<p>Two <i>x<div>Three<ul><li>a<li>b<p>c<ul><li>d</ul></ul></div><table><tr><td>1<td>2<tr><td>3</table>", Kind::Web);
        let body = n.find("body").unwrap();
        assert_eq!(body.kids().iter().map(Node::tag).collect::<Vec<_>>(), ["p", "p", "div", "table"]);
        let mut li = vec![];
        n.all("li", &mut li);
        assert_eq!(li.iter().map(|l| l.text()).collect::<Vec<_>>(), ["a", "bcd", "d"]);
        let mut tr = vec![];
        n.all("tr", &mut tr);
        assert_eq!(tr.iter().map(|r| r.kids().len()).collect::<Vec<_>>(), [2, 1]);
    }

    #[test]
    fn a_tree_has_a_bottom() {
        let n = parse(&format!("{}x", "<div>".repeat(100_000)));
        assert_eq!(n.text(), "x");
    }

    #[test]
    fn xml_has_no_names_of_its_own() {
        let n = parse_as("<w:style w:val='a'><w:name>x</w:name></w:style><link>y</link>", Kind::Xml);
        assert_eq!(n.find("style").unwrap().find("name").unwrap().text(), "x");
        assert_eq!(n.find("link").unwrap().text(), "y");
    }

    #[test]
    fn a_tree_from_untidy_markup() {
        let n = parse("<?xml version=\"1.0\"?><!DOCTYPE html><!-- <p>no</p> --><body class='a b'><p id=x>One <I>two</I><br>three</b> &amp; <span title=\"a > b\"/>four<p>five</body>");
        let body = n.find("body").unwrap();
        assert_eq!(body.attr("class"), Some("a b"));
        let p = &body.kids()[0];
        assert_eq!((p.tag(), p.attr("id")), ("p", Some("x")));
        assert_eq!(p.kids()[1], Node::El { tag: "i".into(), attrs: vec![], kids: vec![Node::Text("two".into())] });
        assert_eq!(p.find("span").unwrap().attr("title"), Some("a > b"));
        assert_eq!(n.text(), "One twothree & fourfive");
    }

    #[test]
    fn scripts_stay_out_of_the_tree() {
        let n = parse("<body><script>if (a < b) { x('<p>'); }</script><p>Text</p><svg:image xlink:href=\"a.jpg\"/></body>");
        assert_eq!(n.find("p").unwrap().text(), "Text");
        assert_eq!(n.find("image").unwrap().attr("xlink:href"), Some("a.jpg"));
    }

    #[test]
    fn named_characters() {
        assert_eq!(entities("caf&eacute;&nbsp;&laquo;&ucirc;&raquo; &yuml; &AMP; &what;"), "café\u{a0}«û» ÿ &AMP; &what;");
    }

    #[test]
    fn broken_attributes_end() {
        assert_eq!(attrs(" a=\"1\" = x b c='2"), vec![("a".into(), "1".into()), ("b".into(), String::new()), ("c".into(), "2".into())]);
    }
}
