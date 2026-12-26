//! Fonts a publisher scrambled inside an EPUB, so they can't be lifted out of the file and installed. Only the start of the
//! font is mixed with a key made from the book's own id, so every reader can undo it (EPUB 3.3, "Font obfuscation").

use crate::xhtml::Node;
use sha1::{Digest, Sha1};
use std::collections::HashMap;

const IDPF: &str = "http://www.idpf.org/2008/embedding";
const ADOBE: &str = "http://ns.adobe.com/pdf/enc#RC";

/// Which files are scrambled, and how.
#[derive(Default)]
pub struct Scrambled(HashMap<String, Key>);

#[derive(Clone)]
struct Key {
    key: Vec<u8>,
    /// How many bytes at the start of the file are mixed.
    len: usize,
}

impl Scrambled {
    /// From the book's `META-INF/encryption.xml` and package file. Files locked any other way (a shop's DRM) are left out.
    pub fn of(encryption: &Node, opf: &Node, full_path: impl Fn(&str) -> String) -> Scrambled {
        let ids = ids(opf);
        let idpf = ids.first().map(|id| {
            let id: String = id.chars().filter(|c| !matches!(c, ' ' | '\t' | '\r' | '\n')).collect();
            Key { key: Sha1::digest(id.as_bytes()).to_vec(), len: 1040 }
        });
        let adobe = ids.iter().find_map(|id| uuid(id)).map(|key| Key { key, len: 1024 });
        let mut found = vec![];
        encryption.all("encrypteddata", &mut found);
        Scrambled(
            found
                .into_iter()
                .filter_map(|e| {
                    let key = match e.find("encryptionmethod")?.attr("algorithm")? {
                        IDPF => idpf.clone()?,
                        ADOBE => adobe.clone()?,
                        _ => return None,
                    };
                    Some((full_path(e.find("cipherreference")?.attr("uri")?), key))
                })
                .collect(),
        )
    }

    /// The file as its maker had it.
    pub fn restore(&self, file: &str, mut data: Vec<u8>) -> Vec<u8> {
        // some books list fonts that were never scrambled
        if let Some(k) = self.0.get(file).filter(|_| !is_font(&data)) {
            data.iter_mut().take(k.len).zip(k.key.iter().cycle()).for_each(|(b, k)| *b ^= k);
        }
        data
    }
}

/// The files a shop locked (DRM): mixed from start to end, in a way that is not one of the two for fonts.
pub fn locked(encryption: &Node, full_path: impl Fn(&str) -> String) -> Vec<String> {
    let mut found = vec![];
    encryption.all("encrypteddata", &mut found);
    let font = |e: &Node| e.find("encryptionmethod").and_then(|m| m.attr("algorithm")).is_some_and(|a| [IDPF, ADOBE].contains(&a));
    found.into_iter().filter(|e| !font(e)).filter_map(|e| Some(full_path(e.find("cipherreference")?.attr("uri")?))).collect()
}

/// The book's ids, the one its package file calls unique first.
fn ids(opf: &Node) -> Vec<String> {
    let mut all = vec![];
    opf.all("identifier", &mut all);
    let unique = opf.find("package").and_then(|p| p.attr("unique-identifier"));
    all.sort_by_key(|n| unique.is_none() || n.attr("id") != unique);
    all.into_iter().map(Node::text).collect()
}

/// The 16 bytes of a "urn:uuid:…" id.
fn uuid(id: &str) -> Option<Vec<u8>> {
    let id = id.trim().to_ascii_lowercase();
    let hex: Vec<u8> = id.strip_prefix("urn:uuid:").unwrap_or(&id).bytes().filter(|b| *b != b'-').collect();
    if hex.len() != 32 || !hex.iter().all(u8::is_ascii_hexdigit) {
        return None;
    }
    hex.chunks(2).map(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok()).collect()
}

fn is_font(data: &[u8]) -> bool {
    [b"\0\x01\0\0", b"OTTO", b"true", b"ttcf", b"wOFF", b"wOF2"].iter().any(|m| data.starts_with(*m))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::xhtml::parse;

    const OPF: &str = "<package unique-identifier='u'><metadata><dc:identifier>isbn 1</dc:identifier><dc:identifier id='u'> urn:uuid:00010203-0405-0607-0809-0A0B0C0D0E0F\n</dc:identifier></metadata></package>";

    fn listed(how: &str) -> Scrambled {
        let xml = format!("<encryption><enc:EncryptedData><enc:EncryptionMethod Algorithm=\"{how}\"/><enc:CipherData><enc:CipherReference URI=\"O/f/x.otf\"/></enc:CipherData></enc:EncryptedData></encryption>");
        Scrambled::of(&parse(&xml), &parse(OPF), str::to_string)
    }

    fn font() -> Vec<u8> {
        b"OTTO".iter().copied().chain((0..2000u32).map(|i| (i % 251) as u8)).collect()
    }

    fn mixed(key: &[u8], len: usize) -> Vec<u8> {
        font().iter().enumerate().map(|(i, b)| if i < len { b ^ key[i % key.len()] } else { *b }).collect()
    }

    #[test]
    fn both_ways_are_undone() {
        let sha = Sha1::digest(b"urn:uuid:00010203-0405-0607-0809-0A0B0C0D0E0F");
        assert!(listed("http://www.idpf.org/2008/embedding").restore("O/f/x.otf", mixed(&sha, 1040)) == font());
        let id: Vec<u8> = (0..16).collect();
        assert!(listed("http://ns.adobe.com/pdf/enc#RC").restore("O/f/x.otf", mixed(&id, 1024)) == font());
    }

    #[test]
    fn other_files_stay_as_they_are() {
        let idpf = listed("http://www.idpf.org/2008/embedding");
        assert_eq!(idpf.restore("O/f/y.otf", vec![1, 2, 3]), vec![1, 2, 3]);
        assert!(idpf.restore("O/f/x.otf", font()) == font(), "listed, but never scrambled");
        assert_eq!(listed("http://www.w3.org/2001/04/xmlenc#aes128-cbc").restore("O/f/x.otf", vec![1, 2, 3]), vec![1, 2, 3]);
    }

    #[test]
    fn an_id_that_is_no_uuid_has_no_adobe_key() {
        assert_eq!(uuid("isbn 9780000000000"), None);
        assert_eq!(uuid("00010203-0405-0607-0809-0a0b0c0d0e0f"), Some((0..16).collect()));
    }
}
