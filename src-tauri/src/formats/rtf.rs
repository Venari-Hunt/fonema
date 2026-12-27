//! Rich Text Format (Microsoft's specification 1.9.1): plain bytes where `\word` sets something and `{ }` keep it inside. Read in one
//! pass: each group starts with what is set around it, and what stands in a group nobody here knows is left out.

use super::{note, note_ref, Blocks, Is, Line, Look, Made};
use encoding_rs::Encoding;
use std::collections::HashMap;

/// Where the text of a group goes.
#[derive(Clone, Copy, PartialEq)]
enum To {
    Text,
    Nowhere,
    Title,
    Author,
    Picture,
    Fonts,
    Styles,
    /// The dot or number of a list item.
    Marker,
}

#[derive(Clone)]
struct State {
    to: To,
    look: Look,
    hidden: bool,
    /// Bytes after a `\u` that say the same for old programs.
    skip: usize,
    code: &'static Encoding,
    /// The paragraph: how deep a heading, which style, where it is set, how deep in a list, in a table.
    head: Option<u8>,
    style: i32,
    set: Option<&'static str>,
    deep: usize,
    cell: bool,
    /// This group holds a note.
    note: bool,
    /// `\upr`: the same text twice; only the second one is Unicode.
    twice: bool,
}

#[derive(Default)]
struct Named {
    name: String,
    head: Option<u8>,
}

/// The text being put together: the book's, or a note's.
#[derive(Default)]
struct Part {
    out: Blocks,
    line: Line,
    marker: String,
    /// The open row's cells, and whether a table is open.
    row: Vec<String>,
    inside: Blocks,
    table: bool,
}

pub fn read(bytes: &[u8]) -> Result<Made, String> {
    let at = bytes.windows(5).take(64).position(|w| w == b"{\\rtf").ok_or("This RTF file couldn’t be opened.")?;
    let mut r = Rtf {
        made: Made::default(),
        all: encoding_rs::WINDOWS_1252,
        fonts: HashMap::new(),
        font: 0,
        styles: HashMap::new(),
        states: vec![],
        now: State { to: To::Text, look: Look::default(), hidden: false, skip: 1, code: encoding_rs::WINDOWS_1252, head: None, style: 0, set: None, deep: 0, cell: false, note: false, twice: false },
        parts: vec![Part::default()],
        notes: vec![],
        held: vec![],
        high: None,
        text: String::new(),
        left: 0,
        picture: vec![],
        half: None,
    };
    r.all_of(&bytes[at..]);
    // a file cut short leaves its last paragraph open
    r.flush();
    while r.parts.len() > 1 {
        r.end_note();
    }
    r.last();
    let mut html = r.parts.pop().unwrap().out.done();
    for (k, n) in r.notes.iter().enumerate() {
        html.push_str(&note(k + 1, n));
    }
    r.made.body = html;
    for t in [&mut r.made.title, &mut r.made.author] {
        *t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    }
    Ok(r.made)
}

struct Rtf {
    made: Made,
    /// The file's encoding, and that of each font.
    all: &'static Encoding,
    fonts: HashMap<i32, &'static Encoding>,
    font: i32,
    styles: HashMap<i32, Named>,
    states: Vec<State>,
    now: State,
    parts: Vec<Part>,
    notes: Vec<String>,
    /// Bytes of text waiting to be read together: a letter can be two of them.
    held: Vec<u8>,
    /// The first half of a letter Unicode writes in two.
    high: Option<u16>,
    /// Text of a group that is no text of the book (a style's name, a list's number).
    text: String,
    /// How many of the bytes that repeat a `\u` are still to come.
    left: usize,
    picture: Vec<u8>,
    half: Option<u8>,
}

fn charset(n: i32) -> Option<&'static Encoding> {
    use encoding_rs::*;
    Some(match n {
        0 => WINDOWS_1252,
        77 => MACINTOSH,
        128 => SHIFT_JIS,
        129 => EUC_KR,
        134 => GBK,
        136 => BIG5,
        161 => WINDOWS_1253,
        162 => WINDOWS_1254,
        163 => WINDOWS_1258,
        177 => WINDOWS_1255,
        178 => WINDOWS_1256,
        186 => WINDOWS_1257,
        204 => WINDOWS_1251,
        222 => WINDOWS_874,
        238 => WINDOWS_1250,
        _ => return None,
    })
}

fn codepage(n: i32) -> &'static Encoding {
    use encoding_rs::*;
    match n {
        874 => WINDOWS_874,
        932 => SHIFT_JIS,
        936 => GBK,
        949 => EUC_KR,
        950 => BIG5,
        10000 => MACINTOSH,
        65001 => UTF_8,
        n => Encoding::for_label(format!("windows-{n}").as_bytes()).unwrap_or(WINDOWS_1252),
    }
}

impl Rtf {
    fn all_of(&mut self, b: &[u8]) {
        let mut i = 0;
        while i < b.len() {
            match b[i] {
                b'{' => {
                    self.flush();
                    self.left = 0;
                    self.states.push(self.now.clone());
                    self.now.note = false;
                    if self.now.twice {
                        self.now.twice = false;
                        if !b[i + 1..].starts_with(b"\\*\\ud") {
                            self.now.to = To::Nowhere;
                        }
                    }
                    i += 1;
                }
                b'}' => {
                    self.close();
                    i += 1;
                    if self.states.is_empty() {
                        return;
                    }
                }
                b'\\' => i = self.word(b, i + 1),
                b'\r' | b'\n' => i += 1,
                c => {
                    self.byte(c);
                    i += 1;
                }
            }
        }
    }

    fn close(&mut self) {
        self.flush();
        self.left = 0;
        let was = self.now.clone();
        match was.to {
            To::Styles => {
                // each style is a group of its own inside the list of them
                let name = std::mem::take(&mut self.text).trim().trim_end_matches(';').to_lowercase();
                if !name.is_empty() {
                    let head = name.strip_prefix("heading ").and_then(|d| d.parse().ok()).or(was.head);
                    self.styles.insert(was.style, Named { name, head });
                }
            }
            To::Marker => self.parts.last_mut().unwrap().marker.push_str(&std::mem::take(&mut self.text)),
            To::Fonts => self.text.clear(),
            To::Picture if self.states.last().is_none_or(|s| s.to != To::Picture) => {
                let bytes = std::mem::take(&mut self.picture);
                self.half = None;
                if let Some(name) = self.made.picture(bytes) {
                    let look = self.now.look;
                    self.parts.last_mut().unwrap().line.html(look, &format!("<img src=\"{name}\" alt=\"\"/>"));
                }
            }
            _ => {}
        }
        if was.note {
            self.end_note();
        }
        if self.states.len() == 1 {
            self.last();
        }
        if let Some(s) = self.states.pop() {
            self.now = s;
        }
    }

    /// The book's last paragraph, which may have no end of its own.
    fn last(&mut self) {
        if !self.parts.last().unwrap().line.is_empty() {
            self.paragraph();
        }
        self.end_table();
    }

    fn end_note(&mut self) {
        self.last();
        if let Some(p) = self.parts.pop() {
            self.notes.push(p.out.done());
        }
        self.now.note = false;
        self.parts.last_mut().unwrap().line.html(Look::default(), &note_ref(self.notes.len()));
    }

    /// One byte of text.
    fn byte(&mut self, c: u8) {
        if self.now.to == To::Picture {
            if let Some(d) = (c as char).to_digit(16) {
                match self.half.take() {
                    Some(h) => self.picture.push(h << 4 | d as u8),
                    None => self.half = Some(d as u8),
                }
            }
            return;
        }
        if self.left > 0 {
            self.left -= 1;
            return;
        }
        self.held.push(c);
    }

    fn flush(&mut self) {
        if !self.held.is_empty() {
            let t = self.now.code.decode_without_bom_handling(&std::mem::take(&mut self.held)).0.into_owned();
            self.put(&t);
        }
    }

    fn put(&mut self, t: &str) {
        let look = self.now.look;
        match self.now.to {
            To::Text if !self.now.hidden => self.parts.last_mut().unwrap().line.text(look, t),
            To::Title => self.made.title.push_str(t),
            To::Author => self.made.author.push_str(t),
            To::Styles | To::Marker | To::Fonts => self.text.push_str(t),
            _ => {}
        }
    }

    /// A letter by its name.
    fn letter(&mut self, t: &str) {
        if self.left > 0 {
            self.left -= 1;
            return;
        }
        self.flush();
        self.put(t);
    }

    /// Reads what follows a backslash; returns where the text goes on.
    fn word(&mut self, b: &[u8], mut i: usize) -> usize {
        let Some(&c) = b.get(i) else { return b.len() };
        if !c.is_ascii_alphabetic() {
            i += 1;
            match c {
                b'\'' => {
                    let hex = b.get(i..i + 2).and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok());
                    if let Some(x) = hex {
                        if self.now.to != To::Picture {
                            self.byte(x);
                        }
                        return i + 2;
                    }
                }
                b'\\' | b'{' | b'}' => self.byte(c),
                b'~' => self.letter("\u{a0}"),
                b'_' => self.letter("\u{2011}"),
                b'\r' | b'\n' => self.end_paragraph(),
                b'*' => {
                    // what comes next is for programs that know it
                    let known = [&b"\\shppict"[..], b"\\ud", b"\\footnote"].iter().any(|k| b[i..].starts_with(k));
                    if !known {
                        self.flush();
                        self.now.to = To::Nowhere;
                    }
                }
                _ => {}
            }
            return i;
        }
        let from = i;
        while b.get(i).is_some_and(u8::is_ascii_alphabetic) {
            i += 1;
        }
        let name = std::str::from_utf8(&b[from..i]).unwrap_or_default();
        let digits = i;
        if b.get(i) == Some(&b'-') && b.get(i + 1).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        while b.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        let n: Option<i32> = std::str::from_utf8(&b[digits..i]).ok().and_then(|d| d.parse().ok());
        if b.get(i) == Some(&b' ') {
            i += 1;
        }
        if name == "bin" {
            // bytes as they are, not to be read as text
            let end = (i + n.unwrap_or(0).max(0) as usize).min(b.len());
            if self.now.to == To::Picture {
                self.picture.extend(&b[i..end]);
            }
            return end;
        }
        self.set(name, n);
        i
    }

    fn set(&mut self, name: &str, n: Option<i32>) {
        let on = n != Some(0);
        if name == "u" {
            self.flush();
            self.left = 0;
            let x = n.unwrap_or(0) as u16;
            let t = match (self.high.take(), x) {
                (_, 0xD800..=0xDBFF) => {
                    self.high = Some(x);
                    None
                }
                (Some(h), 0xDC00..=0xDFFF) => char::decode_utf16([h, x]).next().and_then(Result::ok),
                _ => char::from_u32(x as u32),
            };
            if let Some(t) = t {
                self.put(t.encode_utf8(&mut [0; 4]));
            }
            self.left = self.now.skip;
            return;
        }
        let letter = match name {
            "emdash" => "—",
            "endash" => "–",
            "lquote" => "‘",
            "rquote" => "’",
            "ldblquote" => "“",
            "rdblquote" => "”",
            "bullet" => "•",
            "tab" | "emspace" | "enspace" | "qmspace" => " ",
            "zwj" => "\u{200d}",
            "zwnj" => "\u{200c}",
            _ => "",
        };
        if !letter.is_empty() {
            return self.letter(letter);
        }
        self.flush();
        self.left = 0;
        let s = &mut self.now;
        match name {
            "ansicpg" => {
                self.all = codepage(n.unwrap_or(1252));
                s.code = self.all;
            }
            "mac" => {
                self.all = encoding_rs::MACINTOSH;
                s.code = self.all;
            }
            "uc" => s.skip = n.unwrap_or(1).max(0) as usize,
            // where a group's text goes; one inside a group that is left out stays out
            _ if s.to == To::Nowhere => {}
            "fonttbl" => s.to = To::Fonts,
            "stylesheet" => s.to = To::Styles,
            "info" | "colortbl" | "header" | "headerl" | "headerr" | "headerf" | "footer" | "footerl" | "footerr" | "footerf" | "nonshppict" | "nonesttables" | "xe" | "tc" | "tcn" | "rxe" | "txe"
            | "pntxta" | "pntxtb" | "fldinst" | "filetbl" | "revtbl" | "objdata" | "ftnsep" | "ftnsepc" | "ftncn" | "aftnsep" | "aftnsepc" | "aftncn" | "comment" | "operator" | "keywords" | "subject"
            | "category" | "manager" | "company" | "doccomm" | "hlinkbase" => {
                // the title and the author are inside "info"
                if name != "info" {
                    s.to = To::Nowhere;
                }
            }
            "title" => s.to = To::Title,
            "author" => s.to = To::Author,
            "listtext" | "pntext" => s.to = To::Marker,
            "pict" => s.to = To::Picture,
            "upr" => s.twice = true,
            "footnote" => {
                *s = State { note: true, to: To::Text, look: Look::default(), hidden: false, head: None, style: 0, set: None, deep: 0, cell: false, ..s.clone() };
                self.parts.push(Part::default());
            }
            "f" | "af" if s.to == To::Fonts => self.font = n.unwrap_or(0),
            "fcharset" if s.to == To::Fonts => {
                if let Some(c) = charset(n.unwrap_or(0)) {
                    self.fonts.insert(self.font, if n == Some(0) { self.all } else { c });
                }
            }
            "f" => s.code = self.fonts.get(&n.unwrap_or(0)).copied().unwrap_or(self.all),
            "plain" => {
                s.look = Look::default();
                s.hidden = false;
                s.code = self.all;
            }
            "b" => s.look.bold = on,
            "i" => s.look.italic = on,
            "ul" | "uld" | "uldb" | "ulw" | "uldash" | "ulwave" => s.look.under = on,
            "ulnone" => s.look.under = false,
            "strike" | "striked" => s.look.strike = on,
            "scaps" => s.look.small_caps = on,
            "super" => (s.look.raised, s.look.lowered) = (on, false),
            "sub" => (s.look.raised, s.look.lowered) = (false, on),
            "nosupersub" => (s.look.raised, s.look.lowered) = (false, false),
            "v" | "deleted" => s.hidden = on,
            "pard" => (s.head, s.style, s.set, s.deep, s.cell) = (None, 0, None, 0, false),
            "s" => {
                s.style = n.unwrap_or(0);
                if s.to != To::Styles {
                    s.head = self.styles.get(&s.style).and_then(|x| x.head);
                }
            }
            "outlinelevel" => s.head = n.and_then(|n| u8::try_from(n).ok()).filter(|&n| n < 9).map(|n| n + 1),
            "qc" => s.set = Some("c"),
            "qr" => s.set = Some("r"),
            "ql" | "qj" => s.set = None,
            "ilvl" => s.deep = n.unwrap_or(0).clamp(0, 8) as usize,
            "intbl" => s.cell = true,
            "line" if s.to == To::Text && !s.hidden => {
                let look = s.look;
                self.parts.last_mut().unwrap().line.html(look, "<br/>");
            }
            "par" | "sect" | "page" | "column" => self.end_paragraph(),
            "cell" | "nestcell" => {
                if s.to == To::Text {
                    s.cell = true;
                    self.paragraph();
                    if name == "cell" {
                        let p = self.parts.last_mut().unwrap();
                        p.row.push(std::mem::take(&mut p.inside).done());
                    }
                }
            }
            "row" if s.to == To::Text => {
                let p = self.parts.last_mut().unwrap();
                if !p.table {
                    p.out.raw("<table>");
                    p.table = true;
                }
                let row: String = std::mem::take(&mut p.row).iter().map(|c| format!("<td>{c}</td>")).collect();
                p.out.raw(&format!("<tr>{row}</tr>"));
            }
            _ => {}
        }
    }

    fn end_paragraph(&mut self) {
        self.flush();
        self.left = 0;
        if self.now.to == To::Text {
            self.paragraph();
        }
    }

    fn end_table(&mut self) {
        let p = self.parts.last_mut().unwrap();
        if p.table || !p.row.is_empty() {
            // a row the file never ended
            let row: String = std::mem::take(&mut p.row).iter().map(|c| format!("<td>{c}</td>")).collect();
            let open = if p.table { "" } else { "<table>" };
            p.out.raw(&format!("{open}{}</table>", if row.is_empty() { row } else { format!("<tr>{row}</tr>") }));
            p.table = false;
        }
    }

    fn paragraph(&mut self) {
        let s = &self.now;
        let style = self.styles.get(&s.style).map(|x| x.name.as_str()).unwrap_or_default();
        let (cell, head, set, deep, note) = (s.cell, s.head, s.set, s.deep, self.parts.len() > 1);
        let contents = style.strip_prefix("toc ").is_some_and(|d| d.parse::<u8>().is_ok());
        let title = style == "title";
        if !cell {
            self.end_table();
        }
        let p = self.parts.last_mut().unwrap();
        let marker = std::mem::take(&mut p.marker);
        if contents {
            // Word's own contents page: its page numbers mean nothing here
            p.line = Line::default();
            return;
        }
        let number: String = marker.trim().chars().take_while(char::is_ascii_digit).collect();
        let is = match head.filter(|_| !note) {
            Some(h) => {
                if !marker.trim().is_empty() && !p.line.is_empty() {
                    p.line.0.insert(0, (Look::default(), super::esc(&format!("{} ", marker.trim()))));
                }
                Is::Head(h)
            }
            None if !marker.trim().is_empty() => Is::Item(number.parse().ok(), deep),
            None => set.map_or(Is::Plain, Is::Set),
        };
        if title && !cell && !p.line.is_empty() && head.is_none() {
            if self.made.title.trim().is_empty() {
                self.made.title = p.line.plain();
            }
            let html = p.line.take();
            return p.out.raw(&format!("<h1>{html}</h1>"));
        }
        let mut line = std::mem::take(&mut p.line);
        if cell && line.is_empty() {
            return;
        }
        let out = if cell { &mut p.inside } else { &mut p.out };
        out.add(&mut self.made, is, &mut line);
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::text_of;
    use super::*;

    fn made(body: &str) -> Made {
        read(format!("{{\\rtf1\\ansi\\ansicpg1252{{\\fonttbl{{\\f0 Arial;}}{{\\f1\\fcharset204 Arial Cyr;}}}}{{\\stylesheet{{\\s0 Normal;}}{{\\s1\\outlinelevel0 T\\'edtulo 1;}}{{\\s2 toc 1;}}}}{{\\info{{\\title My \\u8220?book}}{{\\author Ann}}{{\\company No}}}}{body}}}").as_bytes()).unwrap()
    }

    #[test]
    fn letters_in_every_way_rtf_writes_them() {
        let m = made("caf\\'e9 {\\f1 \\'c2\\'ee\\'e9\\'ed\\'e0} \\uc1\\u8212?\\u-10179?\\u-8704? \\uc0\\u233 x\\emdash y{\\v no}{\\*\\made up}{\\field{\\fldinst HYPERLINK x}{\\fldrslt }}\\{z\\}\\par");
        assert_eq!(m.body, "<p>café Война —😀 éx—y{z}</p>");
        assert_eq!((m.title.as_str(), m.author.as_str()), ("My “book", "Ann"));
    }

    #[test]
    fn headings_lists_tables_and_notes() {
        let m = made(
            "{\\header page 1}\\pard\\s2 One\\tab 3\\par\\pard\\s1 One\\par\\pard\\qc Call {\\i m}{\\i\\b0 e}{\\super\\chftn}{\\footnote\\pard\\plain {\\super\\chftn} A \\b whaler\\b0 .\\par Second.} Ishmael.\\par\\pard\\par\\par\
             {\\listtext\\'b7\\tab}\\ls1 dot\\par{\\pntext 2.\\tab}two\\par\\pard\\trowd\\intbl a\\cell b\\par c\\cell\\row\\pard\\s1 Two\\par end",
        );
        assert_eq!(
            m.body,
            "<h1 id=\"fonema-h0\">One</h1><p class=\"c\">Call <i>me</i><sup><a epub:type=\"noteref\" id=\"fonema-r1\" href=\"#fonema-n1\">1</a></sup> Ishmael.</p><p class=\"gap\">\u{a0}</p><ul><li>dot</li></ul><ol start=\"2\"><li>two</li></ol>\
             <table><tr><td><p>a</p></td><td><p>b</p><p>c</p></td></tr></table><h1 id=\"fonema-h1\">Two</h1><h1 id=\"fonema-h2\">end</h1><aside epub:type=\"footnote\" id=\"fonema-n1\"><p><a href=\"#fonema-r1\">1</a>  A <b>whaler</b>.</p><p>Second.</p></aside>"
        );
        let t = text_of(&m);
        assert_eq!(t.words.join(" "), "One Call me Ishmael. dot two a b c Two end A whaler. Second.");
        assert_eq!((t.refs.len(), t.notes.iter().map(|n| n.1 - n.0).sum::<usize>()), (1, 3));
    }

    #[test]
    fn a_picture_and_a_file_cut_short() {
        let dot: String = super::super::unbase64(super::super::tests::DOT).iter().map(|b| format!("{b:02x}")).collect();
        let png = "89504e470d0a1a0a0000000d49484452";
        let m = made(&format!("{{\\*\\shppict{{\\pict\\pngblip\\picw1 {png}}}}}{{\\nonshppict{{\\pict\\wmetafile8 {dot}}}}}\\par{{\\b open"));
        assert_eq!((m.files.len(), m.files[0].0.as_str()), (1, "i0.png"));
        assert!(m.body.ends_with("<p><b>open</b></p>"), "{}", m.body);
        assert_eq!(read(b"not rtf").err().unwrap(), "This RTF file couldn’t be opened.");
    }
}
