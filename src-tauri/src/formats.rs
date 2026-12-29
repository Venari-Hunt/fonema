//! Book files that are no EPUB, PDF or TXT. Each is made into an EPUB when it comes in, and the book keeps that one
//! (`book.epub`): the match, the Book page, footnotes, the phone and audio added later need to know of nothing else.
//! Each reader gives a `Made`: the whole text as one page of HTML, its headings, and its pictures.

mod docx;
mod fb2;
mod html;
mod mobi;
mod rtf;

use encoding_rs::Encoding;
use std::io::Write;
use std::path::Path;

/// The files made into an EPUB. The window's lists of file endings (src/shared/files.ts) go with this one.
const EXTS: [&str; 11] = ["azw", "azw3", "docx", "fb2", "fbz", "htm", "html", "mobi", "prc", "rtf", "xhtml"];

pub fn known(ext: &str) -> bool {
    EXTS.contains(&ext)
}

fn ext_of(path: &Path) -> String {
    path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

/// The file as an EPUB.
pub fn epub_of(path: &Path) -> Result<Vec<u8>, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("Couldn’t read the book text: {e}"))?;
    let made = match ext_of(path).as_str() {
        "docx" => docx::read(&bytes),
        "fb2" | "fbz" => fb2::read(&bytes),
        "rtf" => rtf::read(&bytes),
        "azw" | "azw3" | "mobi" | "prc" => mobi::read(&bytes),
        _ => html::read(&bytes, path.parent().unwrap_or(Path::new(""))),
    }?;
    made.epub()
}

/// Puts a book's file into its folder, as an EPUB when it is a kind that is made into one; returns its name there.
pub fn bring(from: &Path, dir: &Path) -> Result<String, String> {
    let ext = Some(ext_of(from)).filter(|e| !e.is_empty()).unwrap_or_else(|| "txt".into());
    if known(&ext) {
        let bytes = epub_of(from)?;
        std::fs::write(dir.join("book.epub"), bytes).map_err(|e| format!("Couldn’t copy the book text: {e}"))?;
        return Ok("book.epub".into());
    }
    let name = format!("book.{ext}");
    let to = dir.join(&name);
    // the same file picked again (to match it again) is not copied onto itself
    let same = to.exists() && std::fs::canonicalize(from).ok() == std::fs::canonicalize(&to).ok();
    if !same {
        std::fs::copy(from, &to).map_err(|e| format!("Couldn’t copy the book text: {e}"))?;
    }
    Ok(name)
}

/// A book read from its file.
#[derive(Default)]
struct Made {
    title: String,
    author: String,
    lang: String,
    css: String,
    /// What stands in the page's body.
    body: String,
    /// Headings: how deep (1 is the top), the id in the body, the title.
    heads: Vec<(u8, String, String)>,
    /// Pictures and fonts: name and bytes. The body and the style sheet call them by these names.
    files: Vec<(String, Vec<u8>)>,
    /// The name of the one that is the cover.
    cover: String,
}

/// The look every made book starts from; the reader adds the owner's font, size and colors.
const CSS: &str = "\
h1, h2, h3, h4, h5, h6 { text-align: center; margin: 2em 0 1em; }
p { margin: 0; text-indent: 1.5em; }
p.c, div.c { text-align: center; text-indent: 0; }
p.r, p.by { text-align: right; text-indent: 0; }
p.gap, p.v, td p, li p, h1 + p, h2 + p, h3 + p { text-indent: 0; }
p.sub { text-align: center; text-indent: 0; font-weight: bold; margin: 1.5em 0 1em; }
blockquote { margin: 1em 2em; }
blockquote.epi { margin: 1em 0 1em 40%; font-style: italic; }
.poem { margin: 1em 2em; }
.stanza { margin: 0 0 1em; }
.pic { text-align: center; margin: 1em 0; }
td, th { padding: 0.2em 0.6em; vertical-align: top; }
.lv1 { margin-left: 2em; }
.lv2 { margin-left: 4em; }
.sc { font-variant: small-caps; }
";

impl Made {
    /// Keeps a picture or a font and gives the name it is called by. None for what the reader can't draw.
    fn picture(&mut self, bytes: Vec<u8>) -> Option<String> {
        let ext = match bytes.get(..12)? {
            [0, 1, 0, 0, ..] | [b't', b'r', b'u', b'e', ..] => "ttf",
            [b'O', b'T', b'T', b'O', ..] => "otf",
            [0xFF, 0xD8, 0xFF, ..] => "jpg",
            [0x89, b'P', b'N', b'G', ..] => "png",
            [b'G', b'I', b'F', b'8', ..] => "gif",
            [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P'] => "webp",
            _ => return None,
        };
        if let Some(f) = self.files.iter().find(|f| f.1 == bytes) {
            return Some(f.0.clone());
        }
        let name = format!("i{}.{ext}", self.files.len());
        self.files.push((name.clone(), bytes));
        Some(name)
    }

    /// A heading of the contents; returns its id.
    fn head(&mut self, level: u8, title: &str) -> String {
        let id = format!("fonema-h{}", self.heads.len());
        self.heads.push((level, id.clone(), title.split_whitespace().collect::<Vec<_>>().join(" ")));
        id
    }

    fn epub(&self) -> Result<Vec<u8>, String> {
        let fail = |e: std::io::Error| format!("Couldn’t save the book’s pages: {e}");
        let mut z = zip::ZipWriter::new(std::io::Cursor::new(vec![]));
        let mut put = |name: &str, bytes: &[u8]| -> std::io::Result<()> {
            // the kind of file first and as it is, as the standard asks; pictures are small already
            let flat = name == "mimetype" || [".jpg", ".png", ".gif", ".webp"].iter().any(|e| name.ends_with(e));
            let how = if flat { zip::CompressionMethod::Stored } else { zip::CompressionMethod::Deflated };
            z.start_file(name, zip::write::SimpleFileOptions::default().compression_method(how))?;
            z.write_all(bytes)
        };
        let lang = if self.lang.is_empty() { "und".to_string() } else { esc(&self.lang) };
        let page = |head: &str, body: &str| {
            format!("<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\" lang=\"{lang}\" xml:lang=\"{lang}\"><head><title>{}</title>{head}</head><body>{body}</body></html>", esc(&self.title))
        };
        // the three highest levels the file uses, whatever their numbers; deeper ones are no chapters
        let mut levels: Vec<u8> = self.heads.iter().filter(|h| !h.2.is_empty()).map(|h| h.0).collect();
        levels.sort_unstable();
        levels.dedup();
        levels.truncate(3);
        let nav: String = self.heads.iter().filter(|h| levels.contains(&h.0) && !h.2.is_empty()).map(|h| format!("<li><a href=\"book.xhtml#{}\">{}</a></li>", h.1, esc(&h.2))).collect();
        let kind = |f: &str| match f.rsplit('.').next() {
            Some("jpg") => "image/jpeg",
            Some("png") => "image/png",
            Some("gif") => "image/gif",
            Some("ttf") => "font/ttf",
            Some("otf") => "font/otf",
            _ => "image/webp",
        };
        let pictures: String = self
            .files
            .iter()
            .enumerate()
            .map(|(i, (f, _))| format!("<item id=\"i{i}\" href=\"{f}\" media-type=\"{}\"{}/>", kind(f), if *f == self.cover { " properties=\"cover-image\"" } else { "" }))
            .collect();
        // the same file is always the same book
        let id = {
            use sha1::{Digest, Sha1};
            Sha1::digest(self.body.as_bytes()).iter().map(|b| format!("{b:02x}")).collect::<String>()
        };
        let creator = if self.author.is_empty() { String::new() } else { format!("<dc:creator>{}</dc:creator>", esc(&self.author)) };
        let opf = format!(
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<package xmlns=\"http://www.idpf.org/2007/opf\" version=\"3.0\" unique-identifier=\"id\"><metadata xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:identifier id=\"id\">urn:sha1:{id}</dc:identifier><dc:title>{}</dc:title><dc:language>{lang}</dc:language>{creator}</metadata><manifest><item id=\"book\" href=\"book.xhtml\" media-type=\"application/xhtml+xml\"/><item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/><item id=\"css\" href=\"book.css\" media-type=\"text/css\"/>{pictures}</manifest><spine><itemref idref=\"book\"/></spine></package>",
            esc(&self.title)
        );
        let mut all = || -> std::io::Result<()> {
            put("mimetype", b"application/epub+zip")?;
            put("META-INF/container.xml", b"<?xml version=\"1.0\"?>\n<container version=\"1.0\" xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\"><rootfiles><rootfile full-path=\"book.opf\" media-type=\"application/oebps-package+xml\"/></rootfiles></container>")?;
            put("book.opf", opf.as_bytes())?;
            put("nav.xhtml", page("", &format!("<nav epub:type=\"toc\"><ol>{nav}</ol></nav>")).as_bytes())?;
            put("book.css", if self.css.is_empty() { CSS } else { &self.css }.as_bytes())?;
            put("book.xhtml", page("<link rel=\"stylesheet\" type=\"text/css\" href=\"book.css\"/>", &self.body).as_bytes())?;
            self.files.iter().try_for_each(|(f, bytes)| put(f, bytes))
        };
        all().map_err(fail)?;
        Ok(z.finish().map_err(|e| fail(e.into()))?.into_inner())
    }
}

/// Text as it stands in markup; what XML can't hold is left out.
fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\t' | '\n' | '\r' => out.push(c),
            c if c < ' ' || matches!(c, '\u{fffe}' | '\u{ffff}') => {}
            c => out.push(c),
        }
    }
    out
}

/// A file's text: by its first bytes, else as UTF-8, else in the encoding it names, else in Windows' own.
pub fn decode(bytes: &[u8], named: Option<&str>) -> String {
    let known = |e: &'static Encoding| e.decode(bytes).0.into_owned();
    if let Some((e, _)) = Encoding::for_bom(bytes) {
        return known(e);
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        // a few bad bytes in a book of good ones: only those letters are lost, not every accent
        Err(_) if mostly_utf8(bytes) => String::from_utf8_lossy(bytes).into_owned(),
        Err(_) => known(named.and_then(|n| Encoding::for_label(n.trim().as_bytes())).filter(|e| *e != encoding_rs::UTF_8).unwrap_or(encoding_rs::WINDOWS_1252)),
    }
}

/// Letters of more than one byte that UTF-8 can read, many times those it can't: in another encoding hardly any come out right.
fn mostly_utf8(bytes: &[u8]) -> bool {
    let (good, bad) = bytes.utf8_chunks().fold((0, 0), |(g, b), c| (g + c.valid().chars().filter(|c| !c.is_ascii()).count(), b + usize::from(!c.invalid().is_empty())));
    good > 4 * bad
}

/// The encoding named near the start of a file, after one of these words: `charset=x`, `encoding="x"`.
pub fn named_encoding(bytes: &[u8]) -> Option<String> {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]).to_lowercase();
    let at = ["encoding=", "charset="].iter().filter_map(|k| Some(head.find(k)? + k.len())).min()?;
    let name: String = head[at..].trim_start_matches(['"', '\'', ' ']).chars().take_while(|c| c.is_ascii_alphanumeric() || "-_:".contains(*c)).collect();
    (!name.is_empty()).then_some(name)
}

/// Base64, spaces and line ends left out.
fn unbase64(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut n, mut bits) = (0u32, 0);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => break,
            _ => continue,
        };
        n = n << 6 | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((n >> bits) as u8);
            n &= (1 << bits) - 1;
        }
    }
    out
}

/// How letters look, as RTF and DOCX say it.
#[derive(Clone, Copy, Default, PartialEq)]
struct Look {
    bold: bool,
    italic: bool,
    under: bool,
    strike: bool,
    raised: bool,
    lowered: bool,
    small_caps: bool,
}

impl Look {
    fn tags(self) -> impl DoubleEndedIterator<Item = (&'static str, &'static str)> {
        [
            (self.bold, "<b>", "</b>"),
            (self.italic, "<i>", "</i>"),
            (self.under, "<u>", "</u>"),
            (self.strike, "<s>", "</s>"),
            (self.small_caps, "<span class=\"sc\">", "</span>"),
            (self.raised, "<sup>", "</sup>"),
            (self.lowered, "<sub>", "</sub>"),
        ]
        .into_iter()
        .filter(|t| t.0)
        .map(|t| (t.1, t.2))
    }
}

/// A paragraph as it is read, piece by piece. Pieces that look the same become one, so no word is cut by tags.
#[derive(Clone, Default)]
struct Line(Vec<(Look, String)>);

impl Line {
    fn text(&mut self, look: Look, text: &str) {
        self.html(look, &esc(text));
    }

    fn html(&mut self, look: Look, html: &str) {
        match self.0.last_mut() {
            Some(last) if last.0 == look => last.1.push_str(html),
            _ if html.is_empty() => {}
            _ => self.0.push((look, html.to_string())),
        }
    }

    /// Without tags, or nothing that can be seen.
    fn is_empty(&self) -> bool {
        self.0.iter().all(|p| p.1.trim().is_empty())
    }

    fn plain(&self) -> String {
        let html = self.0.iter().map(|p| p.1.as_str()).collect::<String>().replace("<br/>", " ");
        let mut seen = vec![];
        // a note's number is no part of a title
        fn walk(n: &crate::xhtml::Node, out: &mut Vec<String>) {
            match n {
                crate::xhtml::Node::Text(t) => out.push(t.clone()),
                n if n.attr("epub:type").is_some() => {}
                n => n.kids().iter().for_each(|k| walk(k, out)),
            }
        }
        walk(&crate::xhtml::parse(&html), &mut seen);
        seen.concat().split_whitespace().collect::<Vec<_>>().join(" ")
    }

    fn take(&mut self) -> String {
        std::mem::take(&mut self.0).into_iter().map(|(look, html)| {
            let open: String = look.tags().map(|t| t.0).collect();
            let shut: String = look.tags().rev().map(|t| t.1).collect();
            format!("{open}{html}{shut}")
        }).collect()
    }
}

/// Paragraphs, headings and list items as RTF and DOCX give them, one after another.
#[derive(Default)]
struct Blocks {
    html: String,
    /// The list that is open: its tag, how deep it is and the number that comes next.
    list: Option<(&'static str, usize, Option<i64>)>,
}

/// What a paragraph is, besides its words.
#[derive(Clone, Copy, PartialEq)]
enum Is {
    Plain,
    /// Its class: centered, right.
    Set(&'static str),
    Head(u8),
    /// In a list: the number it has (none: a dot), and how deep.
    Item(Option<i64>, usize),
}

impl Blocks {
    fn end_list(&mut self) {
        if let Some((tag, ..)) = self.list.take() {
            self.html.push_str(&format!("</{tag}>"));
        }
    }

    fn raw(&mut self, html: &str) {
        self.end_list();
        self.html.push_str(html);
    }

    fn add(&mut self, made: &mut Made, is: Is, line: &mut Line) {
        let empty = line.is_empty();
        let title = if matches!(is, Is::Head(_)) { line.plain() } else { String::new() };
        let html = line.take();
        if empty {
            // one empty line parts two scenes, as many do
            const GAP: &str = "<p class=\"gap\">\u{a0}</p>";
            if self.list.is_none() && !self.html.is_empty() && !self.html.ends_with(GAP) {
                self.html.push_str(GAP);
            }
            return;
        }
        match is {
            Is::Item(n, deep) => {
                let tag = if n.is_some() { "ol" } else { "ul" };
                if self.list != Some((tag, deep, n)) {
                    self.end_list();
                    let class = if deep > 0 { format!(" class=\"lv{}\"", deep.min(2)) } else { String::new() };
                    let start = n.filter(|&n| n != 1).map(|n| format!(" start=\"{n}\"")).unwrap_or_default();
                    self.html.push_str(&format!("<{tag}{class}{start}>"));
                }
                self.list = Some((tag, deep, n.map(|n| n + 1)));
                self.html.push_str(&format!("<li>{html}</li>"));
            }
            Is::Head(level) if !title.is_empty() => {
                let id = made.head(level, &title);
                let h = level.clamp(1, 6);
                self.raw(&format!("<h{h} id=\"{id}\">{html}</h{h}>"));
            }
            Is::Set(class) => self.raw(&format!("<p class=\"{class}\">{html}</p>")),
            _ => self.raw(&format!("<p>{html}</p>")),
        }
    }

    fn done(mut self) -> String {
        self.end_list();
        self.html
    }
}

/// A note's number in the text, and the note itself; `n` is the number, `body` its paragraphs.
fn note_ref(n: usize) -> String {
    format!("<sup><a epub:type=\"noteref\" id=\"fonema-r{n}\" href=\"#fonema-n{n}\">{n}</a></sup>")
}

fn note(n: usize, body: &str) -> String {
    let back = format!("<a href=\"#fonema-r{n}\">{n}</a> ");
    let body = match body.find("<p") {
        Some(0) => {
            let at = body.find('>').map_or(0, |i| i + 1);
            format!("{}{back}{}", &body[..at], &body[at..])
        }
        _ => format!("<p>{back}</p>{body}"),
    };
    format!("<aside epub:type=\"footnote\" id=\"fonema-n{n}\">{body}</aside>")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::align::BookText;

    pub fn text_of(made: &Made) -> BookText {
        crate::epub::read_from(std::io::Cursor::new(made.epub().unwrap())).unwrap()
    }

    /// Smallest picture there is: a GIF of one dot.
    pub const DOT: &str = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

    #[test]
    fn a_made_book_reads_as_an_epub() {
        let mut m = Made { title: "A & B".into(), author: "Ann <Lee>".into(), lang: "pt".into(), ..Default::default() };
        m.cover = m.picture(unbase64(DOT)).unwrap();
        let mut b = Blocks::default();
        let mut l = Line::default();
        let i = Look { italic: true, ..Default::default() };
        l.text(Look::default(), "One");
        b.add(&mut m, Is::Head(1), &mut l);
        l.text(Look::default(), "Call ");
        l.text(i, "me");
        l.text(Look::default(), "ow");
        l.html(Look::default(), &note_ref(1));
        l.text(Look::default(), " & go.");
        b.add(&mut m, Is::Plain, &mut l);
        b.add(&mut m, Is::Plain, &mut l);
        for (n, t) in [(3, "three"), (4, "four")] {
            l.text(Look::default(), t);
            b.add(&mut m, Is::Item(Some(n), 0), &mut l);
        }
        m.body = b.done() + &note(1, "<p>My note.</p>");
        assert!(m.body.contains("<ol start=\"3\"><li>three</li><li>four</li></ol>"), "{}", m.body);
        let t = text_of(&m);
        assert_eq!((t.title.as_str(), t.author.as_str(), t.marks.as_slice()), ("A & B", "Ann <Lee>", &[(0, "One".to_string())][..]));
        assert_eq!(t.words.join(" "), "One Call meow & go. three four My note.".replace(" & go", "& go"));
        assert_eq!((t.notes.as_slice(), t.refs[0].label.as_str()), (&[(6, 8)][..], "1"));
        assert_eq!(t.cover.unwrap().1, "gif");
    }

    #[test]
    fn the_contents_are_the_three_highest_levels_in_use() {
        let mut m = Made::default();
        for (level, title) in [(1, "Book"), (2, ""), (2, "Part"), (4, "Chapter"), (5, "Scene")] {
            let id = m.head(level, title);
            m.body.push_str(&format!("<h{level} id=\"{id}\">{title}</h{level}><p>word</p>"));
        }
        let marks: Vec<String> = text_of(&m).marks.into_iter().map(|t| t.1).collect();
        assert_eq!(marks, ["Book", "Part", "Chapter"]);
    }

    #[test]
    fn text_in_the_encoding_the_file_names() {
        let ru = encoding_rs::WINDOWS_1251.encode("<?xml encoding=\"windows-1251\"?>Война").0.into_owned();
        assert!(decode(&ru, named_encoding(&ru).as_deref()).ends_with("Война"));
        assert_eq!(decode(b"caf\xe9 \x93x\x94", None), "café “x”");
        assert_eq!(decode(b"\xff\xfea\0b\0", Some("utf-8")), "ab");
        assert_eq!(unbase64("Zm9v\n Yg=="), b"foob");
        // one bad byte among good letters, in a file that says it is UTF-8 and in one that says nothing
        let mut cut = "não é só você, irmão".as_bytes().to_vec();
        cut.push(0xE9);
        assert_eq!((decode(&cut, Some("utf-8")), decode(&cut, None)), ("não é só você, irmão\u{fffd}".into(), "não é só você, irmão\u{fffd}".into()));
        assert_eq!(decode(b"caf\xe9 s\xf3", Some("utf-8")), "café só");
    }

    /// FONEMA_TEXTS=<folder> cargo test the_same_words -- --ignored --nocapture   (each file against the EPUB of the same name in it)
    #[test]
    #[ignore]
    fn the_same_words() {
        let mut files: Vec<_> = std::fs::read_dir(std::env::var("FONEMA_TEXTS").unwrap()).unwrap().flatten().map(|f| f.path()).filter(|p| known(&ext_of(p))).collect();
        files.sort();
        for f in files {
            let stem = f.file_stem().unwrap().to_string_lossy().replace("-old", "");
            let (a, b) = (crate::align::book_text(&f), crate::align::book_text(&f.with_file_name(format!("{stem}.epub"))));
            let (Ok(a), Ok(b)) = (a, b) else { panic!("{f:?}") };
            let plain = |t: &BookText| t.words.iter().map(|w| crate::align::norm(w)).collect::<Vec<_>>();
            let (x, y) = (plain(&a), plain(&b));
            let same = x.iter().zip(&y).take_while(|(p, q)| p == q).count();
            let back = x.iter().rev().zip(y.iter().rev()).take_while(|(p, q)| p == q).count();
            let of = |t: &BookText| (t.words.len(), t.paras.len(), t.marks.len(), t.notes.len(), t.refs.len(), t.look.as_ref().map_or(0, |l| l.files.len()), t.cover.is_some());
            println!("## {:?}: words, paragraphs, contents, notes, their numbers, files, cover {:?}, the EPUB {:?}; the same for {same} words from the start and {back} from the end", f.file_name().unwrap(), of(&a), of(&b));
            if same < x.len().max(y.len()) {
                println!("   {:?}\n   {:?}", &a.words[same.saturating_sub(3)..(same + 9).min(x.len())], &b.words[same.saturating_sub(3)..(same + 9).min(y.len())]);
            }
        }
    }

    /// FONEMA_TEXTS=<folder of files> cargo test real_formats -- --ignored --nocapture   (what each file gives, for a look)
    #[test]
    #[ignore]
    fn real_formats() {
        let mut files: Vec<_> = std::fs::read_dir(std::env::var("FONEMA_TEXTS").unwrap()).unwrap().flatten().map(|f| f.path()).filter(|p| known(&ext_of(p))).collect();
        files.sort();
        for f in files {
            let from = std::time::Instant::now();
            let name = f.file_name().unwrap().to_string_lossy().into_owned();
            match crate::align::book_text(&f) {
                Ok(t) => {
                    let took = from.elapsed();
                    println!("## {name}: {:?} by {:?}, {} words, {} notes, {} pictures, {took:?}", t.title, t.author, t.words.len(), t.notes.len(), t.look.as_ref().map_or(0, |l| l.files.len()));
                    println!("   contents {:?}", t.marks.iter().take(12).collect::<Vec<_>>());
                    println!("   {}", t.words.iter().take(600).cloned().collect::<Vec<_>>().join(" "));
                }
                Err(e) => println!("## {name}: ERROR {e}"),
            }
        }
    }
}
