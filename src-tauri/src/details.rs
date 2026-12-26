//! A book's title, author and cover, changed by hand in the library. What was changed by hand is named in `edited`, so a book
//! text matched later leaves it alone. An own picture is a file beside the book's own cover, which stays to go back to.

use crate::{feed, jobs, library::{self, Book}, S};
use std::path::Path;
use tauri::AppHandle;

const OWN: &str = "cover-own-";
const MAX_PICTURE: u64 = 30_000_000;

/// What a book text brings to the book: everything but what the reader changed.
pub fn from_text(b: &mut Book, title: &str, author: &str, cover: &str) {
    for (what, new) in [("title", title), ("author", author), ("cover", cover)] {
        if new.is_empty() || b.edited.iter().any(|e| e == what) {
            continue;
        }
        match what {
            "title" => b.title = new.into(),
            "author" => b.author = new.into(),
            _ => b.cover = new.into(),
        }
    }
}

fn set(b: &mut Book, title: &str, author: &str) -> Result<(), String> {
    let clean = |t: &str| t.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(200).collect::<String>();
    let (title, author) = (clean(title), clean(author));
    if title.is_empty() {
        return Err("A book needs a title.".into());
    }
    if title != b.title {
        b.title = title;
        mark(b, "title", true);
    }
    if author != b.author {
        b.author = author;
        mark(b, "author", true);
    }
    Ok(())
}

fn mark(b: &mut Book, what: &str, own: bool) {
    b.edited.retain(|e| e != what);
    if own {
        b.edited.push(what.into());
    }
}

/// The cover the book came with: `cover.<ext>`, from its text or its podcast.
fn first_cover(dir: &Path) -> String {
    let mut all: Vec<(std::time::SystemTime, String)> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.file_name().to_string_lossy().into_owned())))
        .filter(|(_, n)| n.starts_with("cover."))
        .collect();
    all.sort();
    all.pop().map(|(_, n)| n).unwrap_or_default()
}

/// Copies a picture beside the book under a name of its own, so the window never shows the one before it from memory.
fn own_cover(dir: &Path, picture: &Path) -> Result<String, String> {
    let bad = "This picture can’t be used. Pick a JPG, PNG or WebP.";
    if std::fs::metadata(picture).map_err(|e| e.to_string())?.len() > MAX_PICTURE {
        return Err(bad.into());
    }
    let bytes = std::fs::read(picture).map_err(|e| e.to_string())?;
    let (bytes, ext) = feed::as_cover(bytes).ok_or(bad)?;
    let made = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let name = format!("{OWN}{made}.{ext}");
    std::fs::write(dir.join(&name), bytes).map_err(|e| e.to_string())?;
    Ok(name)
}

/// Own pictures the book no longer shows.
fn clean_up(dir: &Path, keep: &str) {
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let n = e.file_name().to_string_lossy().into_owned();
        if n.starts_with(OWN) && n != keep {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// `cover`: None leaves it, an empty text goes back to the book's own, anything else is a picture file.
#[tauri::command(async)]
pub fn edit_details(app: AppHandle, s: S, id: String, title: String, author: String, cover: Option<String>) -> Result<Book, String> {
    let dir = library::book_dir(&s.books_dir(), &id);
    // the picture first: when it can't be used, nothing else changes either
    let own = match cover.as_deref() {
        Some(p) if !p.is_empty() => Some(own_cover(&dir, Path::new(p))?),
        _ => None,
    };
    let mut done = Ok(());
    let b = jobs::update_book(&app, &s, &id, |b| {
        done = set(b, &title, &author);
        if done.is_err() || cover.is_none() {
            return;
        }
        b.cover = own.clone().unwrap_or_else(|| first_cover(&dir));
        mark(b, "cover", own.is_some());
    })?;
    clean_up(&dir, &b.cover);
    done.map(|_| b)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_book_text_leaves_what_was_changed_by_hand() {
        let mut b = Book { title: "sign-of-four".into(), ..Default::default() };
        set(&mut b, "  The Sign\nof the Four ", "").unwrap();
        assert_eq!((b.title.as_str(), b.edited.clone()), ("The Sign of the Four", vec!["title".to_string()]));
        from_text(&mut b, "SIGN OF FOUR", "Doyle", "cover.jpg");
        assert_eq!((b.title.as_str(), b.author.as_str(), b.cover.as_str()), ("The Sign of the Four", "Doyle", "cover.jpg"));
        // the same again changes nothing, and an author can be taken out for good
        set(&mut b, "The Sign of the Four", "Doyle").unwrap();
        assert_eq!(b.edited, ["title"]);
        set(&mut b, "The Sign of the Four", "").unwrap();
        from_text(&mut b, "", "Doyle", "");
        assert_eq!(b.author, "");
        assert!(set(&mut b, "  ", "x").is_err());
    }

    #[test]
    fn an_own_picture_stands_beside_the_first_one() {
        let dir = std::env::temp_dir().join(format!("fonema-details-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(first_cover(&dir), "");
        std::fs::write(dir.join("cover.jpg"), "x").unwrap();
        std::fs::write(dir.join("mine.txt"), "not a picture").unwrap();
        assert!(own_cover(&dir, &dir.join("mine.txt")).is_err());
        std::fs::write(dir.join("mine.png"), [0x89, b'P', b'N', b'G', 1, 2]).unwrap();
        let own = own_cover(&dir, &dir.join("mine.png")).unwrap();
        assert!(own.starts_with(OWN) && own.ends_with(".png") && dir.join(&own).exists());
        assert_eq!(first_cover(&dir), "cover.jpg");
        clean_up(&dir, "cover.jpg");
        assert!(!dir.join(&own).exists() && dir.join("cover.jpg").exists() && dir.join("mine.png").exists());
        std::fs::remove_dir_all(dir).ok();
    }
}
