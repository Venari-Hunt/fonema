/** The files Fonema opens, by their endings. The kinds of book file made into an EPUB are listed in src-tauri/src/formats.rs too. */
export const AUDIO_FILES = ['mp3', 'm4a', 'm4b', 'aac', 'wav', 'flac', 'ogg', 'opus', 'webm', 'mp4', 'mkv'];
export const BOOK_FILES = ['epub', 'pdf', 'txt', 'mobi', 'azw3', 'azw', 'prc', 'docx', 'rtf', 'fb2', 'fbz', 'html', 'htm', 'xhtml'];
export const ext = (path: string) => path.split('.').pop()?.toLowerCase() ?? '';
/** '' for a folder, or a file Fonema doesn't open. */
export const kindOf = (path: string) => (AUDIO_FILES.includes(ext(path)) ? 'audio' : BOOK_FILES.includes(ext(path)) ? 'text' : '');
