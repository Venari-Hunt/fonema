//! Offline dictionaries (docs/dictionary.md): Wiktionary's words in one sorted text file per language, downloaded when the
//! reader asks for the first meaning. A lookup reads about twenty short pieces of the file and loads nothing.

use crate::{media, setup};
use serde::Serialize;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The release the files come from. Newer files: a new tag (.github/workflows/dictionary.yml), then its number here.
const VERSION: &str = "1";
const LANGS: [&str; 2] = ["pt", "en"];

fn folder() -> PathBuf {
    setup::root().join("dictionary")
}

fn file(lang: &str) -> Result<PathBuf, String> {
    if !LANGS.contains(&lang) {
        return Err("There is no dictionary for this language.".into());
    }
    Ok(folder().join(format!("{lang}-{VERSION}.txt")))
}

#[derive(Serialize)]
pub struct Dictionary {
    lang: &'static str,
    /// its size on this PC, 0 = not downloaded
    bytes: u64,
}

#[tauri::command]
pub fn dictionaries() -> Vec<Dictionary> {
    LANGS.iter().map(|lang| Dictionary { lang, bytes: file(lang).map(|p| setup::size(&p)).unwrap_or(0) }).collect()
}

/// Downloads a dictionary; an older version of it goes.
#[tauri::command]
pub async fn get_dictionary(lang: String) -> Result<Vec<Dictionary>, String> {
    tauri::async_runtime::spawn_blocking(move || get(&lang)).await.map_err(|e| e.to_string())??;
    Ok(dictionaries())
}

#[tauri::command]
pub fn drop_dictionary(lang: String) -> Result<Vec<Dictionary>, String> {
    let f = file(&lang)?;
    if f.exists() {
        std::fs::remove_file(f).map_err(|_| "Couldn’t remove the dictionary. Try again in a moment.".to_string())?;
    }
    Ok(dictionaries())
}

/// One at a time: two clicks must not write the same file.
static GETTING: Mutex<()> = Mutex::new(());

fn get(lang: &str) -> Result<(), String> {
    let to = file(lang)?;
    let _one = GETTING.lock().unwrap_or_else(|e| e.into_inner());
    if to.exists() {
        return Ok(());
    }
    let dir = folder();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let zip = dir.join(format!("{lang}.zip"));
    media::download_file(&format!("https://github.com/Venari-Hunt/fonema/releases/download/dictionary-{VERSION}/dictionary-{lang}.zip"), &zip)?;
    let name = format!("{lang}.txt");
    let r = setup::unzip(&zip, &dir, &[&name]);
    let _ = std::fs::remove_file(&zip);
    r?;
    std::fs::rename(dir.join(&name), &to).map_err(|e| e.to_string())?;
    for old in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
        let n = old.file_name().to_string_lossy().to_string();
        if n.starts_with(&format!("{lang}-")) && old.path() != to {
            let _ = std::fs::remove_file(old.path());
        }
    }
    Ok(())
}

/// What a dictionary says of each of these words (in lowercase) that it has, as [word, entries].
#[tauri::command]
pub async fn look_up(lang: String, words: Vec<String>) -> Result<Vec<(String, serde_json::Value)>, String> {
    let path = file(&lang)?;
    tauri::async_runtime::spawn_blocking(move || find(&path, &words)).await.map_err(|e| e.to_string())?
}

fn find(path: &Path, words: &[String]) -> Result<Vec<(String, serde_json::Value)>, String> {
    let bad = |_| "The dictionary couldn’t be read. Remove it in Settings › Dictionaries and download it again.".to_string();
    let mut f = BufReader::with_capacity(4096, File::open(path).map_err(bad)?);
    let mut out = vec![];
    // no selection has more: a page must not turn into thousands of reads
    for w in words.iter().take(60) {
        if let Some(line) = line_of(&mut f, w.as_bytes()).map_err(bad)? {
            out.push((w.clone(), serde_json::from_slice(&line).map_err(|_| bad(std::io::Error::other("")))?));
        }
    }
    Ok(out)
}

/// The rest of the line that starts with `word` and a tab, in a file whose lines are sorted by the bytes of their word.
fn line_of<R: Read + Seek>(f: &mut BufReader<R>, word: &[u8]) -> std::io::Result<Option<Vec<u8>>> {
    let (mut lo, mut hi) = (0u64, f.seek(SeekFrom::End(0))?);
    let mut buf = vec![];
    // the line looked for, if there is one, starts in [lo, hi); lo is always the start of a line
    while lo < hi {
        let mid = (lo + hi) / 2;
        let mut start = lo;
        if mid > lo {
            f.seek(SeekFrom::Start(mid - 1))?;
            buf.clear();
            start = mid - 1 + f.read_until(b'\n', &mut buf)? as u64;
        }
        if start >= hi {
            hi = mid;
            continue;
        }
        f.seek(SeekFrom::Start(start))?;
        buf.clear();
        let len = f.read_until(b'\n', &mut buf)? as u64;
        let tab = buf.iter().position(|b| *b == b'\t').unwrap_or(buf.len());
        match buf[..tab].cmp(word) {
            std::cmp::Ordering::Equal => return Ok(Some(buf[(tab + 1).min(buf.len())..].to_vec())),
            std::cmp::Ordering::Less => lo = start + len,
            std::cmp::Ordering::Greater => hi = mid,
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn finds_every_word_and_no_other() {
        let mut words: Vec<String> = ["a", "aió", "à", "casa", "casa-grande", "casal", "seca", "secar", "z", "água", "êxodo"].iter().map(|w| w.to_string()).collect();
        words.extend((0..500).map(|i| format!("w{i}")));
        words.sort_by(|a, b| a.as_bytes().cmp(b.as_bytes()));
        let text: String = words.iter().enumerate().map(|(i, w)| format!("{w}\t[{}]\n", "1,".repeat(i % 40) + "0")).collect();
        let mut f = BufReader::with_capacity(16, Cursor::new(text.into_bytes()));
        for (i, w) in words.iter().enumerate() {
            let line = line_of(&mut f, w.as_bytes()).unwrap().unwrap_or_else(|| panic!("{w} not found"));
            assert_eq!(serde_json::from_slice::<Vec<u8>>(&line).unwrap().len(), i % 40 + 1, "{w}");
        }
        for w in ["", "0", "cas", "casab", "secas", "w500", "zz", "ü"] {
            assert!(line_of(&mut f, w.as_bytes()).unwrap().is_none(), "{w}");
        }
    }

    #[test]
    fn an_empty_file_has_nothing() {
        assert!(line_of(&mut BufReader::new(Cursor::new(vec![])), b"casa").unwrap().is_none());
    }

    #[test]
    fn only_the_languages_there_are() {
        assert!(file("../x").is_err() && file("fr").is_err());
    }

    /// Needs the internet: cargo test -- --ignored dictionary_release
    #[test]
    #[ignore]
    fn dictionary_release() {
        let home = std::env::temp_dir().join(format!("fonema-dictionary-{}", std::process::id()));
        setup::init(home.clone());
        get("pt").unwrap();
        let hits = find(&file("pt").unwrap(), &["retirante".into(), "xyzzyx".into(), "fundeado".into()]).unwrap();
        assert_eq!(hits.iter().map(|h| h.0.as_str()).collect::<Vec<_>>(), ["retirante", "fundeado"]);
        std::fs::remove_dir_all(home).ok();
    }
}
