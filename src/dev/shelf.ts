/** `?shelf` of mock mode: a made-up library of public-domain books, for the checks of the book list (scripts/order.mjs, scripts/many.mjs). */
import type { Book } from '../shared/api';

const DAY = 86400, NOW = Date.UTC(2026, 11, 27) / 1000;
// title, author, voices, seconds (0 = a text), % read, opened and added (days ago, 0 = never opened), collection, tags, color, finished
const BOOKS: [string, string, number, number, number, number, number, string, string[], string, true?][] = [
  ['Dom Casmurro', 'Machado de Assis', 1, 31270, 38, 0.1, 12, '', ['Portuguese', 'classics'], 'violet'],
  ['A Study in Scarlet', 'Arthur Conan Doyle', 6, 17342, 100, 3, 40, 'Sherlock Holmes', ['detective'], 'info', true],
  ['The Sign of the Four', 'Arthur Conan Doyle', 7, 16367, 100, 9, 39, 'Sherlock Holmes', ['detective'], 'positive', true],
  ['The Hound of the Baskervilles', 'Arthur Conan Doyle', 9, 22855, 12, 1, 30, 'Sherlock Holmes', ['detective', 'to sleep'], 'negative'],
  ['Memórias Póstumas de Brás Cubas', 'Machado de Assis', 0, 0, 71, 2, 21, '', ['Portuguese', 'classics'], 'warning'],
  ['Alice’s Adventures in Wonderland', 'Lewis Carroll', 12, 9991, 20, 15, 60, '', ['classics', 'to sleep'], 'info', true],
  ['Pride and Prejudice', 'Jane Austen', 14, 41709, 5, 5, 6, '', ['classics'], 'negative'],
  ['The Time Machine', 'H. G. Wells', 1, 12044, 0, 0, 1, '', ['science fiction'], 'violet'],
  ['The War of the Worlds', 'H. G. Wells', 1, 21673, 0, 0, 1.1, '', ['science fiction'], 'positive'],
  ['The Voyage of the Beagle', 'Charles Darwin', 0, 0, 24, 7, 25, '', ['nonfiction'], 'warning'],
  ['Frankenstein', 'Mary Shelley', 5, 30400, 100, 28, 80, '', ['classics', 'science fiction'], 'positive', true],
  ['The Prince', 'Niccolò Machiavelli', 0, 0, 0, 0, 4, '', ['nonfiction'], 'info'],
];

export const shelf = (n = BOOKS.length): Book[] => BOOKS.slice(0, n).map(([title, author, voices, secs, at, opened, added, collection, tags, tone, finished], i) => {
  const duration = secs || 28000;
  return {
    id: `shelf-${i}`, title, author, site: 'Local file', source: `C:\\mock\\${title}.mp3`, audio: secs ? 'audio.opus' : '', textFile: secs ? '' : 'book.epub', ...(!secs && { textOnly: true }),
    duration, chapters: [], language: 'auto', findSpeakers: true, waitAll: false, status: 'ready', error: '', progress: 1, transcribedTo: duration,
    voices: Array.from({ length: voices }, () => ({ name: '', color: '', secs: 60, sample: 0, mergedInto: null })), showNames: 'change', layout: '', firstOpened: true, startAt: 0,
    position: (duration * at) / 100, readAt: 0, marks: [], openedAt: opened ? NOW - opened * DAY : 0, createdAt: NOW - added * DAY, tone, collection, tags, ...(finished && { finished }),
    cover: '', textShare: 0, textNote: '', speed: 300, compressed: true, audioSaved: 0,
  };
});
