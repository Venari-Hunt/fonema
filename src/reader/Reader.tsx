import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { save } from '@tauri-apps/plugin-dialog';
import { api, fileUrl, on, type Book, type Now, type RawWord } from '../shared/api';
import { clock, dec, hms, num, span, speedOf, textMatch, voiceName } from '../shared/format';
import { Lit } from '../shared/Lit';
import { rateOf, SPEEDS } from '../shared/rate';
import { findWords, flatten, hitText } from './domain/findBook';
import { percentAt, whereIn } from '../shared/where';
import { Cover, useBookColor } from '../shared/cover';
import { getLabels } from '../shared/labels';
import { bedPatch, getLook, isBig, patchLook, setLook, sizeKey, stepSize, onSide, useLook } from '../shared/look';
import { Arc, Icon, Nav, TitleBar, Top } from '../shared/ui';
import { draw, Engine, settle, topIn } from './engine';
import { audioOnly, shape, type Shaped } from './domain/shape';
import { useMarks } from './useMarks';
import { BACK_FOR } from './components/MarkToast';
import { sectionsOf, type Group } from './domain/markList';
import { fileName, marksMarkdown } from './domain/markdown';
import { bookCss } from './bookCss';
import { drawPart, heardOf, pageAt, type Doc } from './domain/page';
import { BookPage } from './components/BookPage';
import { Lines, SaidLabel } from './components/Lines';
import { MarksPanel } from './components/MarksPanel';
import { EditionPanel } from './components/EditionPanel';
import type { End } from './domain/links';
import { PageNo } from './components/PageNo';
import { NotePop, type OpenNote } from './components/NotePop';
import { MeaningPop, type OpenMeaning } from './components/MeaningPop';
import { bare, dictOf, MOST_WORDS } from './domain/meaning';
import { LookPanel } from './components/LookPanel';
import { PhoneTop } from './components/PhoneTop';
import { reportProblem } from '../shared/bug';
import { Rail, type Chap, type Part } from './components/Rail';
import { VoiceEdit } from './components/VoiceEdit';
import { namesFor, suggestNames } from './domain/names';
import { cast, mainVoice } from './domain/characters';

/** Character tones: the voice colors not taken by a real voice first. */
const CHAR_COLORS = ['violet', 'teal', 'warning', 'positive', 'negative', 'accent', 'info'];
import { Menu, pickBookText, type MenuItem } from '../shared/Menu';
import { setPlaying as tellPlaying, setReader, type ReaderPlace } from '../shared/updates';
import { isPhone, PhoneSound, useLying, type Sound } from '../shared/phone';
import { phoneSleeping, setSleepPlayer, useSleep } from '../shared/sleep';
import { SleepPanel, leftText } from './components/SleepPanel';
import { SleepWarning } from './components/SleepWarning';
import { StillThere } from './components/StillThere';
import { SyncPanel } from './components/SyncPanel';
import { presencePlaying, setPresencePlayer } from '../shared/presence';
import { plain } from '../shared/errors';
import { Retry } from '../shared/FailNote';
import { ReviewDialog } from '../diary/ReviewDialog';
import { ReviewKey, Yours } from '../diary/Stars';
import { T } from '../text';

type Props = {
  book: Book; now: Now; ahead?: Book; booksDir: string;
  /** start playing as soon as the audio is ready (the library's Resume and Play) */
  autoplay?: boolean;
  /** open here instead of at the book's place: a mark found from the library */
  at?: number;
  /** after an update: the mode, speed and volume the reader had (its place is already saved on the book) */
  resume?: ReaderPlace;
  /** the other books of its collection */
  mates: Book[];
  /** the whole library: marks can be linked across books */
  books: Book[];
  onOpen: (id: string, at?: number) => void;
  onLibrary: () => void; onDiary: () => void; onSettings: (playing: boolean) => void; onFirstOpen: () => void;
  /** its audio came in while it was being read: the page stays in Read mode, on the same line */
  turned?: boolean;
};

/** how many found places the search shows at a time */
const HITS = 100;
const PART = 1800;
/** Read mode's place this far past the audio (seconds) counts as read ahead: Listen offers to go on from it. */
const AHEAD = 15;
/** A jump over more than this many seconds says where you were, with the way back: one wrong tap is then no lost place. */
const FAR = 120;

export function Reader({ book, now, ahead, booksDir, autoplay, at, resume, mates, books, onOpen, onLibrary, onDiary, onSettings, onFirstOpen, turned }: Props) {
  const color = useBookColor(booksDir, book);
  const findRef = useRef<HTMLInputElement>(null);
  const look = useLook();
  /** a book without audio: always in Read mode, its place kept as the book's own (`position`) */
  const textOnly = !!book.textOnly;
  const [mode, setMode] = useState<'listen' | 'read'>(textOnly || turned ? 'read' : resume?.mode ?? 'listen');
  // before the first drawing, or the upright layout flashes by
  const lying = useLying() && mode === 'listen';
  useLayoutEffect(() => { onSide(lying); return () => onSide(false); }, [lying]);
  const [raw, setRaw] = useState<RawWord[]>([]);
  const [src, setSrc] = useState('');
  const [pop, setPop] = useState<'' | 'look' | 'find' | 'sleep'>('');
  /** the phone's chapter list, a sheet over the text (docs/phone.md) */
  const [chapters, setChapters] = useState(false);
  const [left, setLeft] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(() => resume?.speed ?? rateOf(book, books));
  // the speed is the book's own from its first opening on, so another book's new speed does not change it later
  const pickSpeed = (s: number) => { setSpeed(s); api.updateBook(book.id, { rate: s }).catch(() => {}); };
  useEffect(() => { if (!textOnly && !book.rate) api.updateBook(book.id, { rate: speed }).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [vol, setVol] = useState(resume?.vol ?? (isPhone ? 100 : 70));
  const [savedAgo, setSavedAgo] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [place, setPlace] = useState(0);
  const [heardPage, setHeardPage] = useState('');
  // Listen and Read share one place (Dudu, 2026-12-22: he starts listening and ends up just reading): where Read mode
  // left off is kept on the book, and Listen offers to go on from it while it is ahead of the audio
  const [readAt, setReadAt] = useState((textOnly ? book.position : book.readAt) ?? 0);
  const readSave = useRef<{ t: number; id: ReturnType<typeof setTimeout> } | null>(null);
  const readNow = useRef(readAt);
  const saveRead = (t: number) => api.updateBook(book.id, { ...(textOnly ? { position: t } : { readAt: t }), textClock: textOnly }).then(() => { if (textOnly) setSavedAgo(Date.now()); }, () => {});
  const keepRead = (t: number) => {
    // an unmoved place is not written again, or it would beat a newer one from the phone
    if (textOnly && Math.abs(t - readNow.current) < 0.05) return;
    readNow.current = t;
    setReadAt(t);
    if (readSave.current) clearTimeout(readSave.current.id);
    readSave.current = { t, id: setTimeout(() => { readSave.current = null; saveRead(t); }, 600) };
  };
  useEffect(() => () => { const r = readSave.current; if (r) { clearTimeout(r.id); saveRead(r.t); } }, [book.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Read mode is placed on its line once per visit; until then scrolling must not move the saved place */
  const readPlaced = useRef(false);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [vEdit, setVEdit] = useState<{ v: number; x: number; y: number } | null>(null);
  const [syncAt, setSyncAt] = useState<{ a: number; b: number; x: number; y: number } | null>(null);
  const [note, setNote] = useState('');
  /** the review window is open: where the reader was then */
  const [reviewAt, setReviewAt] = useState<number | null>(null);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 8000); return () => clearTimeout(t); }, [note]);
  const closeMenu = useCallback(() => setMenu(null), []);
  const closeVEdit = useCallback(() => setVEdit(null), []);

  const appRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLElement>(null);
  // on the phone a service plays (shared/phone.ts), on the PC the <audio> below
  const [far] = useState(() => (isPhone ? new PhoneSound() : null));
  const audioRef = useRef<Sound | null>(far);
  const audioTag = useCallback((el: HTMLAudioElement | null) => { audioRef.current = el; }, []);
  /** the place as it was last read or written: an unmoved one is not written again, or it would beat a newer one from the phone */
  const savedAt = useRef(-1);
  const eng = useRef<Engine | null>(null);
  const placed = useRef('');
  const count = useRef(0);

  // words: load once, then append as pieces arrive. What the book text match knows (guessed timing, the book's paragraphs)
  // comes with the first ones, so the text is laid out once
  const [guessed, setGuessed] = useState<Awaited<ReturnType<typeof api.guessed>>>(null);
  /** the words that are there have come: only then does an empty page mean that there are none */
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    let live = true, text = 0;
    count.current = 0;
    setRaw([]);
    setGuessed(null);
    setArrived(false);
    const pull = async () => {
      const from = count.current, first = from === 0, asked = text;
      const [got, g] = await Promise.all([api.words(book.id, from), first ? api.guessed(book.id).catch(() => null) : null]);
      // the text was replaced while this answer was on its way: its words are the old ones
      if (!live || asked !== text) return;
      setArrived(true);
      // another piece can arrive while the first ones are read: both answers start at the same word
      const more = count.current < from ? [] : got.slice(count.current - from);
      if (!more.length) return;
      if (first) setGuessed(g);
      count.current += more.length;
      setRaw((r) => r.concat(more));
    };
    pull();
    const un = on.words((id) => { if (id === book.id) pull(); });
    const unReset = on.wordsReset((id) => { if (id === book.id) { text++; count.current = 0; setRaw([]); setArrived(false); pull(); } });
    // the phone hears nothing from the folder: it looks again when you come back to a book whose text was still on its way
    const late = () => { if (isPhone && !document.hidden && !count.current) pull(); };
    document.addEventListener('visibilitychange', late);
    return () => { live = false; un.then((f) => f()); unReset.then((f) => f()); document.removeEventListener('visibilitychange', late); };
  }, [book.id]);

  // updates (shared/updates.ts): never install while this plays; before one does, hand over the exact place
  useEffect(() => { tellPlaying(playing); }, [playing]);
  useEffect(() => () => tellPlaying(false), []);
  const handNow = useRef({ mode, speed, vol });
  handNow.current = { mode, speed, vol };
  useEffect(() => {
    setReader({
      take: async () => {
        const audio = audioRef.current;
        if (textOnly) {
          await api.updateBook(book.id, { position: readNow.current, textClock: true });
          return { book: book.id, position: readNow.current, playing: false, ...handNow.current };
        }
        if (!audio) return null;
        const wasPlaying = !audio.paused;
        audio.pause();
        // the audio's own time only once it has jumped to the saved place; before that the book's saved place stands
        const ok = placed.current === book.id;
        const position = ok ? audio.currentTime : book.position || book.startAt;
        if (ok && Math.abs(position - savedAt.current) > 0.05) await api.updateBook(book.id, { position });
        return { book: book.id, position, playing: wasPlaying, ...handNow.current };
      },
      resume: () => { audioRef.current?.play().catch(() => {}); },
    });
    return () => setReader(null);
  }, [book.id, book.position, book.startAt]);

  // sleep timer (shared/sleep.ts): it acts on this reader's audio; the chapter it can end with is the one playing
  const sleep = useSleep();
  const volRef = useRef(vol);
  volRef.current = vol;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    setSleepPlayer({ audio, volume: () => volRef.current / 100 });
    setPresencePlayer({ audio, volume: () => volRef.current / 100, seek: (t) => eng.current?.seek(t) });
    return () => { setSleepPlayer(null); setPresencePlayer(null); };
  }, [book.id]);
  useEffect(() => { presencePlaying(playing); }, [playing]);
  const chapterAt = () => { const t = audioRef.current?.currentTime ?? 0; return Math.max(0, chaps.findLastIndex((c) => c.start <= t + 0.01)); };
  const chapterEnd = () => chaps[chapterAt()]?.end ?? book.duration;
  const chapterNow = () => (chaps.length > 1 ? chaps[chapterAt()]?.title ?? T.read.thisChapter : T.read.theBook);

  // keep screen on: only while playing with the SCREEN key on; let go when paused or the reader closes
  const awake = playing && look.screenon;
  useEffect(() => { if (!awake) return; api.keepAwake(true); return () => { api.keepAwake(false); }; }, [awake]);

  // a paused reader shows a new Glow timing at once (playing, the next frame does)
  useEffect(() => { const e = eng.current; if (e?.audio.paused) e.paint(true); }, [look.syncms]);

  const hasAudio = !!book.audio;
  // book.audio changes when Smaller audio swaps the file (compress.rs): the open reader moves to it at the same second
  useEffect(() => {
    if (!hasAudio) return;
    if (far) {
      let live = true;
      Promise.all([api.audioPath(book.id), api.playerFile(book.id)]).then(([path, [placeFile, after]]) => {
        if (!live) return;
        const position = placed.current === book.id ? far.currentTime : at ?? (book.position || book.startAt);
        return far.load({ path, title: book.title, author: book.author || book.site, cover: book.cover ? `${booksDir}/${book.id}/${book.cover}` : '', position, speed, volume: vol / 100, placeFile, after }).then(() => { if (live) setSrc(path); });
      }).catch((e) => { if (live) setNote(plain(e).text); });
      return () => { live = false; };
    }
    api.audioUrl(book.id).then((url) => {
      const a = audioRef.current as HTMLAudioElement | null;
      if (a && a.currentSrc && placed.current === book.id && !a.currentSrc.endsWith(encodeURI(book.audio))) {
        const t = a.currentTime, play = !a.paused;
        a.addEventListener('loadedmetadata', () => { a.currentTime = t; if (play) a.play().catch(() => {}); }, { once: true });
      }
      setSrc(url);
    });
  }, [book.id, hasAudio, book.audio]);

  // a landed piece only appends to raw: shape just the new words (a reset starts raw over, from [])
  // Characters from quotes: once the book's text is matched, a quoted line read by the narrator is shown as the person who
  // says it ("said Paul"), as extra voices after the real ones. Display only: nothing is saved.
  const nvoices = book.voices.length;
  const castOn = look.characters && book.status === 'ready' && book.textShare > 0 && nvoices > 0;
  const people = useMemo(() => {
    if (!castOn || !raw.length) return null;
    const spk = raw.map((w) => w[3]);
    return cast(raw.map((w) => w[0]), spk, mainVoice(spk));
  }, [castOn, raw]);
  // a character the owner already named as a real voice ("Jessica") keeps that voice
  const realNames = book.voices.map((v) => v.name.trim().toLowerCase()).join('\u0001');
  const shown = useMemo(() => {
    if (!people || !people.names.length) return raw;
    const real = realNames.split('\u0001');
    const to = people.names.map((n, k) => { const r = real.indexOf(n.toLowerCase()); return r >= 0 ? r : nvoices + k; });
    return raw.map((w, i): RawWord => (people.of[i] >= 0 ? [w[0], w[1], w[2], to[people.of[i]]] : w));
  }, [raw, people, nvoices, realNames]);
  // more than one voice, counting the characters from quotes: only then do words take their voice's color
  const many = useMemo(() => shown.some((w) => w[3] !== shown[0][3]), [shown]);
  const paras = useMemo(() => (guessed?.paras?.length && guessed.n === raw.length ? new Set(guessed.paras) : undefined), [guessed, raw]);
  const said = useMemo(() => (guessed?.n === raw.length ? audioOnly(guessed.runs, raw.length) : undefined), [guessed, raw]);
  const last = useRef<{ raw: RawWord[]; paras?: Set<number>; said?: [number, number][]; out: Shaped } | null>(null);
  const shaped = useMemo(() => {
    const p = last.current;
    const grew = !!p && p.paras === paras && p.said === said && p.raw.length > 0 && p.raw.length <= shown.length && shown[p.raw.length - 1] === p.raw[p.raw.length - 1];
    const out = shape(shown, grew ? p!.out : undefined, paras, said);
    last.current = { raw: shown, paras, said, out };
    return out;
  }, [shown, paras, said]);
  // names read from "said X" in the text, offered in the voice editor (only worked out while it is open)
  const suggested = useMemo(() => (vEdit ? suggestNames(shaped.words) : new Map()), [shaped, !!vEdit]); // eslint-disable-line react-hooks/exhaustive-deps
  const chaps: Chap[] = useMemo(() => {
    const list = book.chapters.length ? book.chapters : [{ title: book.title, start: 0 }];
    return list.map((c, i) => ({ title: c.title || T.read.chapter(i + 1), start: c.start, end: list[i + 1]?.start ?? book.duration }));
  }, [book.chapters, book.title, book.duration]);
  // A long chapter is shown in parts of at most PART seconds (owner, 2026-12-21: the app lagged): a 21 h book in one chapter
  // put 175k words on the page, and every style change (waking from asleep, a setting) restyled all of them.
  const parts: Part[] = useMemo(() => chaps.flatMap((c, ci) => {
    const n = Math.max(1, Math.ceil((c.end - c.start - 1) / PART));
    return Array.from({ length: n }, (_, k) => ({ ci, k, n, start: c.start + k * PART, end: k === n - 1 ? c.end : c.start + (k + 1) * PART }));
  }), [chaps]);
  const modeNow = useRef(mode);
  modeNow.current = mode;
  const partAt = useCallback((t: number) => Math.max(0, parts.findLastIndex((x) => x.start <= t + 0.01)), [parts]);
  const [part, setPart] = useState(() => partAt(at ?? (book.position || book.startAt)));
  const pt = parts[part] ?? parts[0];
  const chap = pt.ci;
  const ch = chaps[chap] ?? chaps[0];
  const lineFrom = useMemo(() => shaped.lines.findIndex((l) => l.t0 >= pt.start - 0.01), [shaped, pt]);
  const lineTo = useMemo(() => { const k = shaped.lines.findIndex((l) => l.t0 >= pt.end - 0.01); return k < 0 ? shaped.lines.length : k; }, [shaped, pt]);

  const dict = useMemo(() => dictOf(book.language, shaped.words), [book.language, shaped]);
  /** What the dictionary can be asked about these words; null when it has nothing to say of them. */
  const meaningAt = (from: number, to: number) => {
    const text = shaped.words.slice(from, to).map((w) => w.w).join(' ');
    if (!dict || to - from > MOST_WORDS || !/\p{L}/u.test(bare(text))) return null;
    return { text: text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), open: () => openMeaning(text, from, to) };
  };

  // the printed book's pages; none without an EPUB, or when the words changed since the match
  const prints = guessed?.pages?.length && guessed.n === raw.length ? guessed.pages : undefined;
  /** How a place is said here: its time, or without audio its page. Made anew only when the text comes, as every line on the page takes it. */
  const say = useMemo(() => {
    if (!textOnly) return clock;
    // the clock gives every word the same time
    return (t: number) => (prints ? T.read.p(pageAt(prints, Math.min(raw.length - 1, Math.round((t / book.duration) * raw.length)))) : whereIn(book, t));
  }, [textOnly, textOnly && prints, textOnly && raw.length, textOnly && book.duration]); // eslint-disable-line react-hooks/exhaustive-deps

  const mk = useMarks({ book, say, raw, shaped, lineFrom, lineTo, mode, look, page: pageRef, eng, play: (t) => listenFrom(t), books, openEnd: (to) => openEnd(to), meaning: (from, to) => meaningAt(from, to) });

  // the other edition: open wherever a book has one, once opened; asked for on a book without, it says how to add one
  const [edAsked, setEdAsked] = useState(false), edOn = !isBig(look) && (edAsked || (look.edition && !!book.edition)) && !mk.panel;
  const openEdition = (on: boolean) => { setPop(''); setEdAsked(on); setLook('edition', on); if (on) mk.setPanel(null); };
  const edTell = useRef<((word: number) => void) | null>(null), edPlace = useRef(-1);
  const edFollow = useCallback((tell: (word: number) => void) => { edTell.current = tell; tell(modeNow.current === 'read' ? edPlace.current : eng.current?.cur ?? -1); return () => { edTell.current = null; }; }, []);
  useEffect(() => { const e = eng.current; if (e) e.onWord = (i) => { if (modeNow.current === 'listen') edTell.current?.(i); }; });


  // Book page: the EPUB's own pages, read once the layout asks for them; null = none (no EPUB, or a match from before)
  const [doc, setDoc] = useState<Doc | null | undefined>(undefined);
  const wantsPage = look.layout === 'page';
  // the pages also hold the notes: read when the first one is opened, in any layout
  const [wantsNotes, setWantsNotes] = useState(false);
  const wantsDoc = wantsPage || wantsNotes;
  const runs = guessed?.look && guessed.n === raw.length ? guessed.runs : undefined;
  useEffect(() => {
    if (!wantsDoc) return;
    setDoc(undefined);
    if (!runs) { setDoc(null); return; }
    let live = true;
    api.bookPage(book.id).then((d) => { if (live) setDoc(d); }, () => { if (live) setDoc(null); });
    return () => { live = false; };
  }, [wantsDoc, runs, book.id]);
  const file = useCallback((name: string) => fileUrl(booksDir, book.id, name), [booksDir, book.id]);
  const css = useMemo(() => (doc && wantsPage ? bookCss(doc, file) : null), [doc, wantsPage, file]);
  useLayoutEffect(() => {
    if (!css) return;
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, css.sheet];
    return () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== css.sheet); };
  }, [css]);
  const heard = useMemo(() => (doc && runs ? heardOf(doc, runs) : null), [doc, runs]);
  const bookPart = useMemo(() => (wantsPage && doc && heard && lineFrom >= 0 && lineTo > lineFrom ? drawPart(doc, heard, shaped.lines[lineFrom].from, shaped.lines[lineTo - 1].to) : null), [wantsPage, doc, heard, shaped, lineFrom, lineTo]);
  const picture = useCallback((path: string) => (doc?.files[path] ? file(doc.files[path]) : ''), [doc, file]);
  // the numbers of the book's notes, for the layouts of our own; the Book page draws the book's
  const numbers = guessed?.notes?.length && guessed.n === raw.length ? guessed.notes : undefined;
  const refs = useMemo(() => {
    if (!numbers) return undefined;
    const by = new Map<number, [number, string][]>();
    for (const [i, n, label] of numbers) by.set(i, [...(by.get(i) ?? []), [n, label]]);
    return by;
  }, [numbers]);
  const inkMoved = useRef(mk.settled);
  inkMoved.current = mk.settled;
  /** drop caps and fonts moved the text: the page goes back to the word being read */
  const settled = useCallback(() => { const e = eng.current; if (e && e.cur >= 0 && e.follow) e.paint(true); inkMoved.current(); }, []);

  // keyed on names and colors only: every saved place sends a new book object, and a new `voice` re-rendered all the
  // chapter's words (66 ms every 5 s while playing)
  const vkey = book.voices.map((v) => `${v.name}\u0001${v.color}`).join('\u0002') + '\u0003' + (people?.names.join('\u0001') ?? '');
  const voice = useMemo(() => {
    const [real, who] = vkey.split('\u0003');
    const vs = real.split('\u0002').map((x) => x.split('\u0001'));
    const names = who ? who.split('\u0001') : [];
    const used = vs.map((x) => x[1]);
    const free = CHAR_COLORS.filter((c) => !used.includes(c));
    const tones = free.length ? free : CHAR_COLORS;
    return (v: number): [string, string] => v >= vs.length && names[v - vs.length] !== undefined
      ? [names[v - vs.length], tones[(v - vs.length) % tones.length]]
      : [voiceName(vs[v]?.[0] ?? '', v), vs[v]?.[1] || 'info'];
  }, [vkey]);

  // engine: one per mounted reader; layout effects so it exists before the first bind below
  useLayoutEffect(() => {
    const app = appRef.current, page = pageRef.current, audio = audioRef.current;
    if (!app || !page || !audio) return;
    const e = new Engine(app, page, audio);
    e.onLeave = setLeft;
    e.onPlaying = setPlaying;
    e.onPage = setHeardPage;
    // never before the audio has jumped to the saved place: an audio that has not loaded reads 0 and would wipe it
    e.saves = !far;
    e.onSave = (t) => { if (placed.current !== book.id || !audio.readyState || Math.abs(t - savedAt.current) < 0.05) return; savedAt.current = t; api.updateBook(book.id, { position: t }).then(() => setSavedAgo(Date.now())); };
    eng.current = e;
    return () => { e.onSave(audio.currentTime); e.destroy(); eng.current = null; };
  }, [book.id]);

  // a panel that closes, or Focus mode switched, can leave only the text on screen
  useEffect(() => { eng.current?.hush(); }, [pop, look.focus, look.chrome]);

  useLayoutEffect(() => {
    const e = eng.current;
    if (!e) return;
    e.voices = voice;
    e.duration = book.duration;
    e.readyTo = book.status === 'ready' ? book.duration : book.transcribedTo;
    e.chapter = [chaps[pt.ci]?.start ?? 0, chaps.length > 1];
    e.onChapterNeeded = (t) => {
      // reading goes where you go: a chapter picked in Read mode must not jump back to the one the audio is in
      if (modeNow.current === 'read') return;
      const k = partAt(t);
      if (k !== part) setPart(k);
    };
  }, [voice, book.duration, book.transcribedTo, book.status, partAt, part, chaps, pt.ci]);

  useLayoutEffect(() => {
    const e = eng.current;
    if (!e) return;
    e.setData(shaped.words, shaped.lines);
    e.many = many;
    e.pageOf = (i) => pageAt(prints, i);
    e.notes = numbers ?? [];
    // ranges from another version of the words (a re-transcribe since) would mark the wrong words
    e.guessed = guessed && guessed.n === shaped.words.length ? guessed.ranges : [];
    // reading scrolls by hand: a piece landing (a new bind) must not pull the page back to the audio
    if (mode === 'read') e.follow = false;
    e.bind();
  }, [shaped, many, part, mode, book.showNames, guessed, mk.drawn, bookPart, wantsPage && doc === null]);

  // start where the reader left off
  const started = useRef(''), bookNow = useRef(book);
  bookNow.current = book;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !src || started.current === book.id) return;
    const go = () => {
      const was = bookNow.current.position || bookNow.current.startAt, to = at ?? was;
      // the phone's player opened there already
      if (Math.abs(audio.currentTime - to) > 0.05) audio.currentTime = to;
      savedAt.current = was; placed.current = book.id; eng.current?.paint(true);
      if (autoplay && !(book.waitAll && book.status !== 'ready')) audio.play().catch(() => {});
      // going to a mark moves the place: the way back is one click
      if (at !== undefined && Math.abs(was - at) > AHEAD) marksNow.current.say({ title: T.read.atMark(clock(at)), sub: T.read.wereAt(clock(was)), back: () => eng.current?.seek(was) });
    };
    started.current = book.id;
    if (audio.readyState >= 1) go(); else audio.addEventListener('loadedmetadata', go, { once: true });
  }, [src, book.id, book.position, book.startAt]);
  // "Start from" is picked over the open reader (FirstOpen), whose audio already stands at the beginning, or plays from there
  const startWas = useRef(book.startAt);
  useEffect(() => {
    if (startWas.current === book.startAt) return;
    startWas.current = book.startAt;
    if (placed.current === book.id && (audioRef.current?.currentTime ?? 0) < book.startAt) eng.current?.seek(book.startAt);
  }, [book.id, book.startAt]);

  // the phone's player: gone with the reader, and its sleep timer goes on without this page
  useEffect(() => {
    if (!far) return;
    far.onSleeping = phoneSleeping;
    // the text of a book can come through the shared folder long before its audio
    far.addEventListener('error', () => setNote(T.phone.noAudio));
    far.addEventListener('play', () => setNote(''));
    return () => far.close();
  }, [far]);

  // the other device went on in this book meanwhile (docs/phone.md): coming back to a paused reader goes there, one click back
  const elsewhere = useRef(() => {});
  elsewhere.current = () => {
    const a = audioRef.current;
    if (textOnly) {
      if (!readPlaced.current) return;
      const was = readNow.current;
      api.placeElsewhere(book.id).then((p) => {
        if (!p || readNow.current !== was || Math.abs(p.position - was) < AHEAD) return;
        jumpNow.current(p.position);
        marksNow.current.say({ title: T.read.from[p.device](say(p.position)), sub: T.read.wereAt(say(was)), back: () => jumpNow.current(was) });
      }).catch(() => {});
      return;
    }
    if (!a?.paused || placed.current !== book.id || modeNow.current !== 'listen') return;
    api.placeElsewhere(book.id).then((p) => {
      const was = a.currentTime;
      if (!p || !a.paused || Math.abs(p.position - was) < AHEAD) return;
      savedAt.current = p.position;
      jumpNow.current(p.position);
      marksNow.current.say({ title: T.read.from[p.device](clock(p.position)), sub: T.read.wereAt(clock(was)), back: () => jumpNow.current(was) });
    }).catch(() => {});
  };
  useEffect(() => {
    const back = () => { if (!document.hidden) elsewhere.current(); };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, []);

  // the default too: an audio that loads another file goes back to it
  useEffect(() => { const a = audioRef.current; if (!a) return; if (a instanceof HTMLMediaElement) a.defaultPlaybackRate = speed; a.playbackRate = speed; }, [speed]);
  useEffect(() => { if (audioRef.current) audioRef.current.volume = vol / 100; }, [vol]);

  // a note of the book: a click or a key on its number opens it, and the audio waits until it closes (owner, 2026-12-24)
  // the meaning of a word opens in the same way, beside the word
  const [fn, setFn] = useState<OpenNote | OpenMeaning | null>(null);
  const fnNow = useRef(fn), waiting = useRef(false);
  fnNow.current = fn;
  /** `play`: go on with the audio if it was waiting; `focus`: the keyboard goes back to the number */
  const closeNote = useCallback((play: boolean, focus: boolean) => {
    const o = fnNow.current;
    if (!o) return;
    fnNow.current = null;
    setFn(null);
    if (eng.current) eng.current.still = false;
    if (waiting.current && play) eng.current?.goOn();
    waiting.current = false;
    if (focus) { if (o.byKey && 'n' in o && o.el.isConnected) o.el.focus({ preventScroll: true }); else focusPage(); }
  }, []);
  const openNote = (el: HTMLElement, byKey: boolean) => {
    if (fnNow.current?.el === el) { closeNote(true, true); return; }
    mk.close();
    setPop('');
    waiting.current = !!eng.current?.wait() || waiting.current;
    if (eng.current) eng.current.still = true;
    setWantsNotes(true);
    setFn({ n: +el.dataset.n!, label: el.dataset.label ?? '', el, byKey });
  };
  const openMeaning = (text: string, from: number, to: number) => {
    const app = appRef.current!, el = app.querySelector<HTMLElement>(look.layout === 'word' && mode === 'listen' ? '.rsvp-word' : `.lines .w[data-i="${from}"]`);
    if (!el) return;
    // the click on the bar's or the menu's row: one made with Enter counts no presses
    const byKey = (window.event as UIEvent | null)?.detail === 0;
    mk.close();
    getSelection()?.removeAllRanges();
    setPop('');
    waiting.current = !!eng.current?.wait() || waiting.current;
    if (eng.current) eng.current.still = true;
    setFn({ look: text, from, to, el, byKey });
  };
  const fnEl = fn?.el, asked = fn && 'look' in fn ? fn : null;
  useLayoutEffect(() => {
    if (asked) {
      // by hand, as the outline of an open mark: drawing the part again would touch every word
      const els = Array.from({ length: asked.to - asked.from }, (_, k) => pageRef.current?.querySelector(`.lines .w[data-i="${asked.from + k}"]`));
      els.forEach((x) => x?.classList.add('asked'));
      return () => els.forEach((x) => x?.classList.remove('asked'));
    }
    if (!fnEl) return;
    fnEl.setAttribute('aria-expanded', 'true');
    return () => fnEl.setAttribute('aria-expanded', 'false');
  }, [fnEl, asked]);
  useEffect(() => {
    if (!fnEl) return;
    const page = pageRef.current, top = page?.scrollTop ?? 0;
    // a click on the text only closes the note; one on a button does what it says too
    const click = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('.fn-pop, [data-n]')) return;
      closeNote(!t.closest('.s-key.go'), false);
      if (t.closest('.page-r, .rsvp')) { e.stopPropagation(); e.preventDefault(); }
    };
    // before fullscreen.ts and the reader hear the key: Esc closes only the note, Space plays on
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === 'Escape') { e.stopPropagation(); closeNote(true, true); }
      else if (e.key === ' ' && !t.closest('input, button, textarea, select, .fn-pop, [role="button"]')) closeNote(false, false);
    };
    const away = () => closeNote(true, false);
    const scroll = () => { if (page && Math.abs(page.scrollTop - top) > 24) away(); };
    window.addEventListener('click', click, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', away);
    page?.addEventListener('scroll', scroll, { passive: true });
    return () => {
      window.removeEventListener('click', click, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', away);
      page?.removeEventListener('scroll', scroll);
    };
  }, [fnEl, closeNote]);
  useEffect(() => () => closeNote(false, false), [mode, lineFrom, book.id, look.layout, closeNote]);

  const popNow = useRef(pop), marksNow = useRef(mk), chaptersNow = useRef(chapters);
  chaptersNow.current = chapters;
  // the find box counts only with results under it: just passing through it with Tab opens nothing
  popNow.current = pop === 'find' && query.trim().length < 2 && !isPhone ? '' : pop;
  marksNow.current = mk;
  const sections = useMemo(() => sectionsOf(chaps, parts, say), [chaps, parts, say]);
  // closed by the keyboard: the focus goes back to the button that opened it
  const closePop = () => {
    const wrap = document.activeElement?.closest('.look-wrap, .s-sleep-wrap');
    if (wrap?.querySelector(':focus-visible')) wrap.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
    setPop('');
  };
  // the page takes the keys as the book opens: Space plays, arrows scroll
  const focusPage = () => { const p = pageRef.current; if (p) { p.dataset.quiet = '1'; p.focus({ preventScroll: true }); } };
  useEffect(focusPage, []);

  // close popovers on Esc or a click outside
  useEffect(() => {
    const close = () => setPop('');
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('[aria-modal="true"]')) return;
      // the Marks panel stays open while you go from mark to mark: Esc closes it once nothing stands over it
      if (e.key === 'Escape') { if (chaptersNow.current) setChapters(false); else if (popNow.current) closePop(); else marksNow.current.setPanel(null); }
      if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); findRef.current?.focus(); }
      // Ctrl + / Ctrl −: the text size of the layout on screen (owner, 2026-12-22: bigger text in every mode)
      if (e.ctrlKey && ['+', '=', '-', '_'].includes(e.key)) {
        e.preventDefault();
        const l = getLook(), up = e.key === '+' || e.key === '=';
        patchLook(stepSize(l, l.layout === 'word' && mode === 'listen', up));
      }
      if (e.key.toLowerCase() === 'b' && !e.repeat && !e.ctrlKey && !e.altKey && !e.metaKey && !(e.target as HTMLElement).closest('input, textarea, select, .menu')) patchLook(bedPatch(getLook()));
      if (e.key === ' ' && mode === 'listen' && !(e.target as HTMLElement).closest('input, button, textarea, select, .fn-pop, [role="button"]')) { e.preventDefault(); eng.current?.togglePlay(); }
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('click', close); document.removeEventListener('keydown', key); };
  }, [mode]);

  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 5000); return () => clearInterval(i); }, []);

  useEffect(() => { edPlace.current = shaped.lines[place]?.from ?? -1; if (mode === 'read') edTell.current?.(edPlace.current); else edTell.current?.(eng.current?.cur ?? -1); }, [place, mode, shaped]);

  // read mode: your place is the line at the top of the view
  const onScroll = () => {
    if (mode !== 'read' || !pageRef.current) return;
    const page = pageRef.current, li = eng.current?.lineAt(page.scrollTop + page.clientHeight * 0.3) ?? -1;
    // without audio, the bottom of the last part is the end of the book: nothing else says that it was read
    const end = textOnly && readPlaced.current && part === parts.length - 1 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
    setEnded(end);
    if (end) setPlace(shaped.lines.length - 1); else if (li >= 0) setPlace(li);
  };
  const [ended, setEnded] = useState(false);
  const placeTime = (li: number) => (ended && li === shaped.lines.length - 1 ? book.duration : shaped.lines[li].t0);
  useEffect(() => { if (mode === 'read' && readPlaced.current && shaped.lines[place]) keepRead(placeTime(place)); }, [place, mode, ended]); // eslint-disable-line react-hooks/exhaustive-deps

  const heardAt = () => (placed.current === book.id && audioRef.current ? audioRef.current.currentTime : book.position || book.startAt);
  /** where you are: Read mode's place, or the one heard */
  const hereAt = () => (mode === 'read' ? shaped.lines[place]?.t0 ?? 0 : heardAt());
  /** Puts the line at time t where Read mode takes its place from (30% down the view). */
  const placing = useRef(0);
  const placeAt = (t: number) => {
    const page = pageRef.current;
    if (!page) return;
    const li = Math.max(0, shaped.lines.findLastIndex((l) => l.t0 <= t + 0.01));
    const turn = ++placing.current;
    settle(page, () => {
      const el = eng.current?.lineEl(li);
      if (el) { draw(el); page.scrollTo({ top: Math.max(0, topIn(el, page) - page.clientHeight * 0.3 + 1) }); }
      return turn === placing.current;
    });
    readPlaced.current = true;
    setPlace(li);
    if (shaped.lines[li]) keepRead(placeTime(li));
  };
  // another text size (Bed, Ctrl +, the slider), layout, font or width moves every line: keep the one you are on in view
  const px = [look[sizeKey(look)], look.layout, look.font, look.lh, look.colw, look.density, look.pageFont, look.pageLh].join(), shownPx = useRef(px);
  useLayoutEffect(() => {
    if (shownPx.current === px) return;
    shownPx.current = px;
    if (mode === 'listen') eng.current?.paint(true);
    else if (shaped.lines[place]) placeAt(shaped.lines[place].t0);
  }, [px]); // eslint-disable-line react-hooks/exhaustive-deps
  // so does another window size, full screen, or the other edition opening beside the text
  const keep = useRef(() => {});
  keep.current = () => { if (mode === 'listen') eng.current?.paint(true); else if (readPlaced.current && shaped.lines[place]) placeAt(shaped.lines[place].t0); };
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    let was = `${page.clientWidth} ${page.clientHeight}`, t = 0, back: (() => void) | null = null;
    const ro = new ResizeObserver(() => {
      const now = `${page.clientWidth} ${page.clientHeight}`;
      if (now === was || !page.clientHeight) return;
      was = now;
      back ??= keep.current; // the place before the lines moved
      clearTimeout(t);
      t = window.setTimeout(() => { back?.(); back = null; }, 60);
    });
    ro.observe(page);
    return () => { clearTimeout(t); ro.disconnect(); };
  }, [book.id]);
  // entering Read: the page opens where you were, the place you read to if it is ahead of the audio, else what was heard
  useEffect(() => {
    if (mode !== 'read' || readPlaced.current || !shaped.lines.length || (wantsPage && doc === undefined)) return;
    const heard = heardAt(), was = readAt;
    const t = textOnly ? at ?? was : was > heard + AHEAD ? was : heard;
    const k = partAt(t);
    if (k !== part) { setPart(k); return; }
    const id = requestAnimationFrame(() => {
      placeAt(t);
      // as with audio: going to a mark moves the place, and the way back is one click
      if (textOnly && at !== undefined && Math.abs(was - at) > AHEAD) marksNow.current.say({ title: T.read.atMark(say(at)), sub: T.read.wereAt(say(was)), back: () => jumpNow.current(was) });
    });
    return () => cancelAnimationFrame(id);
  }, [mode, shaped, part, bookPart]); // eslint-disable-line react-hooks/exhaustive-deps
  const toRead = () => {
    if (mode === 'read') return;
    audioRef.current?.pause();
    readPlaced.current = false;
    setMode('read');
  };
  const toListen = () => {
    if (mode === 'listen') return;
    setMode('listen');
    requestAnimationFrame(() => eng.current?.backToNow());
  };
  const readAhead = mode === 'listen' && readAt > heardAt() + AHEAD;
  // listening caught up with the place you read to (or it was behind): nothing left to offer
  useEffect(() => { if (mode === 'listen' && readAt > 0 && !readAhead) keepRead(0); }, [mode, readAt, readAhead]); // eslint-disable-line react-hooks/exhaustive-deps
  const continueRead = () => { const t = readAt; keepRead(0); eng.current?.seek(t); audioRef.current?.play().catch(() => {}); };
  const readLine = useMemo(() => {
    const L = shaped.lines[Math.max(0, shaped.lines.findLastIndex((l) => l.t0 <= readAt + 0.01))];
    return L ? shaped.words.slice(L.from, Math.min(L.to, L.from + 6)).map((w) => w.w).join(' ') : '';
  }, [shaped, readAt]);

  const bedKey = { 'aria-label': T.read.bed, 'aria-pressed': look.bed, title: T.read.bedLong, onClick: () => patchLook(bedPatch(look)) };

  const editVoiceAt = (el: HTMLElement) => {
    // names and colors are in the book, which only the PC changes
    if (isPhone) return;
    const r = el.getBoundingClientRect();
    const v = +(el.dataset.vi ?? 0);
    // a character from quotes is no real voice: nothing to rename
    if (v >= book.voices.length) { setNote(T.read.fromText(voice(v)[0])); return; }
    setVEdit({ v, x: r.left, y: r.bottom });
  };

  const pageClick = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    const num = t.closest<HTMLElement>('[data-n]');
    if (num) { openNote(num, e.detail === 0); return; }
    if (mk.onClick(e)) return;
    const vn = t.closest<HTMLElement>('[data-vi]');
    if (vn) { editVoiceAt(vn); return; }
    const w = t.closest<HTMLElement>('.w[data-i]');
    const g = t.closest<HTMLElement>('.gut');
    const x = w ? shaped.words[+w.dataset.i!]?.t : g ? +(g.closest<HTMLElement>('.ln')!.dataset.t!) : null;
    if (x == null) return;
    if (mode === 'read') { const li = w ? shaped.words[+w.dataset.i!].line : +(t.closest<HTMLElement>('.ln')?.dataset.l ?? -1); if (li >= 0) setPlace(li); return; }
    leap(x, () => eng.current?.seek(x));
  };

  // the Book page's numbers are the book's own elements, not buttons: they take the keys of one here
  const pageKey = (e: React.KeyboardEvent) => {
    const num = e.target as HTMLElement;
    if (num.matches('[role="button"][data-n]') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openNote(num, true); }
  };

  const listenFrom = (t: number) => {
    keepRead(0);
    setMode('listen');
    requestAnimationFrame(() => { eng.current?.seek(t); audioRef.current?.play(); });
  };

  /** Goes to time `to` with `go`. A far one can be undone, to where the first of several in a row began. */
  const leapt = useRef({ from: 0, until: 0 });
  const leap = (to: number, go: () => void) => {
    const now = Date.now(), here = hereAt(), from = now < leapt.current.until ? leapt.current.from : here;
    go();
    if (Math.abs(to - here) <= FAR || Math.abs(to - from) <= FAR) return;
    leapt.current = { from, until: now + BACK_FOR };
    mk.say({ title: T.read.nowAt(say(to)), sub: T.read.wereAt(say(from)), back: () => { leapt.current.until = 0; jumpNow.current(from); }, stay: BACK_FOR });
  };

  /** Read mode at the top of a new part: the place goes along, also when the page was at its top and nothing scrolls. */
  const toTop = () => requestAnimationFrame(() => { pageRef.current?.scrollTo({ top: 0 }); onScroll(); });
  const goPart = (k: number) => {
    leap(parts[k].start, () => {
      setPart(k);
      if (mode === 'listen') eng.current?.seek(parts[k].start);
      else toTop();
    });
  };

  const goChapter = (i: number) => {
    leap(chaps[i].start, () => {
      setPart(Math.max(0, parts.findIndex((x) => x.ci === i)));
      if (mode === 'listen') eng.current?.seek(chaps[i].start);
      else toTop();
    });
  };

  const lineText = (li: number) => { const L = shaped.lines[li]; return L ? shaped.words.slice(L.from, L.to).map((w) => w.w).join(' ') : ''; };
  /** the line you are on: the one heard, or Read mode's place */
  const lineHere = () => (mode === 'read' ? place : shaped.words[Math.max(0, eng.current?.cur ?? 0)]?.line ?? 0);

  const exportMarks = async (groups: Group[], to: 'copy' | 'file') => {
    const text = marksMarkdown(book, groups, getLabels().list, mk.linksOf, say), n = groups.reduce((s, g) => s + g.marks.length, 0), what = T.read.marksN(n);
    try {
      if (to === 'copy') { await navigator.clipboard.writeText(text); mk.say({ title: T.read.copied(what), sub: T.read.copiedSub }); return; }
      const f = await save({ defaultPath: fileName(book.title), filters: [{ name: 'Markdown', extensions: ['md'] }] });
      if (!f) return;
      await api.saveText(f, text);
      mk.say({ title: T.read.savedMarks(what), sub: f });
    } catch (e) { mk.say({ title: T.read.noExport, sub: plain(e).text, bad: true }); }
  };
  const addBookText = async () => {
    const f = await pickBookText();
    if (f) api.setBookText(book.id, f).then(() => setNote(T.read.textAdded), (e) => setNote(plain(e).text));
  };

  // Right-click menu (owner, 2026-12-21): what you can do with the word, line and voice under the pointer, then the book
  const contextMenu = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, .menu, .look, .sleep-pop, .mk-bar, .mk-panel, .fn-pop')) return;
    e.preventDefault();
    // held on the phone, the MARK key highlights: Android calls that a long press too
    if (t.closest('.mk-key')) return;
    closeNote(true, false);
    const picked = mk.sel();
    const over = t.closest('.page-r') && picked ? [picked.from, picked.to] as [number, number] : null;
    const sel = window.getSelection()?.toString().trim() ?? '';
    const wEl = t.closest<HTMLElement>('.w[data-i]');
    // the Menu key or Shift+F10 on the page: the menu of the line you are on
    const byKey = e.button !== 2 && t === pageRef.current;
    const keyLine = byKey ? (mode === 'read' ? place : shaped.words[Math.max(0, eng.current?.cur ?? 0)]?.line ?? -1) : -1;
    const lnEl = byKey ? eng.current?.lineEl(keyLine) : t.closest<HTMLElement>('.ln[data-l]');
    const box = byKey ? pageRef.current!.getBoundingClientRect() : null, ln = byKey ? lnEl?.getBoundingClientRect() : null;
    const x = box ? (ln?.left ?? box.left) + 72 : e.clientX;
    const y = box ? Math.min(box.bottom - 40, Math.max(box.top, ln?.bottom ?? box.top)) : e.clientY;
    const vEl = t.closest<HTMLElement>('[data-vi]');
    const wi = wEl ? +wEl.dataset.i! : -1;
    const li = byKey ? keyLine : lnEl ? +lnEl.dataset.l! : wi >= 0 ? shaped.words[wi]?.line ?? -1 : -1;
    const L = li >= 0 ? shaped.lines[li] : undefined;
    const v = vEl ? +(vEl.dataset.vi ?? 0) : L ? L.v : -1;
    const items: MenuItem[] = [];
    if (textOnly) { /* nothing to play */ }
    else if (wi >= 0) items.push({ icon: 'play', label: T.read.playWord, onClick: () => listenFrom(shaped.words[wi].t) });
    else if (L) items.push({ icon: 'play', label: T.read.playLine, onClick: () => listenFrom(L.t0) });
    const ink = t.closest<HTMLElement>('.ink')?.dataset.m;
    if (ink) items.push(...mk.inkItems(ink));
    else if (L) items.push(...mk.menuItems(wi, li, over));
    if (sel) items.push({ icon: 'copy', label: T.read.copy, onClick: () => navigator.clipboard.writeText(sel) });
    else if (L) items.push({ icon: 'copy', label: T.read.copyLine, onClick: () => navigator.clipboard.writeText(lineText(li)) });
    // Fix sync here (docs/sync-fix.md): the selected words, else the line; only once the book is transcribed
    if (L && book.status === 'ready' && !isPhone && !textOnly) {
      const range = window.getSelection();
      const idx = (n: Node | null | undefined) => { const el = (n instanceof HTMLElement ? n : n?.parentElement)?.closest<HTMLElement>('.w[data-i]'); return el ? +el.dataset.i! : -1; };
      const s0 = sel ? idx(range?.anchorNode) : -1, s1 = sel ? idx(range?.focusNode) : -1;
      const [a, b] = s0 >= 0 && s1 >= 0 ? [Math.min(s0, s1), Math.max(s0, s1) + 1] : [L.from, L.to];
      if (b > a) items.push({ icon: 'clock', label: sel ? T.read.fixWords : T.read.fixSync, onClick: () => setSyncAt({ a, b, x, y }) });
    }
    // One word shows no lines: the word it stands on; with the keys, the word being heard
    const word = wi >= 0 ? wi : (byKey || t.closest('.rsvp')) && mode === 'listen' ? eng.current?.cur ?? -1 : -1;
    const means = over ? meaningAt(...over) : word >= 0 ? meaningAt(word, word + 1) : null;
    if (means) items.push({ icon: 'book-open-text', label: T.meaning.of(means.text.length > 24 ? means.text.slice(0, 24) + '…' : means.text), onClick: means.open });
    if (wi >= 0 || sel) {
      const q = sel || shaped.words[wi].w.replace(/[^\p{L}\p{N}'’-]/gu, '');
      items.push({ icon: 'search', label: T.read.findIt(q.length > 24 ? q.slice(0, 24) + '…' : q), onClick: () => { setQuery(q); setPop('find'); } });
    }
    if (v >= 0 && book.voices[v] && !isPhone) {
      if (items.length) items.push('sep');
      items.push({ icon: 'user', label: T.read.renameIt(voiceName(book.voices[v].name, v)), onClick: () => setVEdit({ v, x, y }) });
    }
    if (items.length) items.push('sep');
    if (!isPhone && !textOnly) items.push({ icon: 'upload', label: book.textFile ? T.library.changeText : T.library.addText, onClick: addBookText });
    items.push({ icon: 'sliders-horizontal', label: T.read.look, onClick: () => setPop('look') });
    setMenu({ x, y, items });
  };

  const finding = query.trim().length >= 2;
  const flat = useMemo(() => (finding ? flatten(shaped.words) : null), [finding, shaped]);
  const places = useMemo(() => (flat ? findWords(flat, shaped.lines, query) : []), [flat, query]); // eslint-disable-line react-hooks/exhaustive-deps
  const [hitsShown, setHitsShown] = useState(HITS);
  useEffect(() => setHitsShown(HITS), [query]);
  const hits = useMemo(() => places.slice(0, hitsShown).map((p) => ({ t: shaped.lines[p.line].t0, text: hitText(shaped.words, shaped.lines, p) })), [places, hitsShown]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Goes to time t: in Listen the audio does, in Read mode its line comes to where your place is taken from. */
  const jump = (t: number) => {
    setPop('');
    focusPage();
    setPart(partAt(t));
    requestAnimationFrame(() => { if (mode === 'listen') eng.current?.seek(t); else placeAt(t); });
  };

  // the way back is clicked some seconds later: by then the part, or the mode, can be another
  const jumpNow = useRef(jump);
  jumpNow.current = jump;
  const first = () => { if (hits[0]) leap(hits[0].t, () => jump(hits[0].t)); };
  /** To a linked passage: in this book like any jump, else its own book opens there. */
  const openEnd = ({ book: b, mark }: End) => {
    if (b.id !== book.id) { onOpen(b.id, mark.t0); return; }
    const was = hereAt(), t = mk.timeOf(mark);
    jump(t);
    mk.say({ title: T.read.atMark(say(t)), sub: T.read.wereAt(say(was)), back: () => jumpNow.current(was) });
  };
  const toPage = (k: number, typed: string) => {
    if (!prints) return;
    const [word, name] = prints[k], was = hereAt(), wasPage = page;
    // Read mode's place is a line: one the page starts in the middle of still belongs to the page before
    const line = mode === 'read' ? shaped.lines.find((l) => l.from >= word) : undefined;
    jump(line?.t0 ?? raw[word][1]);
    const none = /^\d+$/.test(typed) && +typed !== +name ? (textOnly ? T.read.noPageText : T.read.noPage)(typed) : '';
    mk.say({ title: T.read.atPage(name), sub: none + (wasPage ? T.read.wereAtPage(wasPage) : T.read.wereAt(say(was))), back: () => jumpNow.current(was) });
  };

  // states before the text exists
  const pct = book.duration ? Math.floor((book.transcribedTo / book.duration) * 100) : 0;
  const waitingAll = book.waitAll && book.status !== 'ready';
  const empty = !raw.length || waitingAll;
  const none = isPhone ? T.phone.noText : T.read.noWords;
  const chapterDone = book.status === 'ready' || book.transcribedTo >= pt.end - 0.5;
  const toPart = (k: number) => { setPart(k); toTop(); };
  const placeLine = shaped.lines[place];
  const placeText = placeLine ? shaped.words.slice(placeLine.from, Math.min(placeLine.to, placeLine.from + 5)).map((w) => w.w).join(' ') : '';
  // the side panel tells where you are: in Listen the engine keeps it on the audio
  const placeT = textOnly ? readAt : mode === 'read' ? placeLine?.t0 ?? 0 : book.position;
  const page = mode === 'read' ? pageAt(prints, placeLine?.from ?? -1) : heardPage;
  const readyPct = book.duration ? ((book.status === 'ready' ? book.duration : book.transcribedTo) / book.duration) * 100 : 0;
  const nowVoice = voice(0);
  /** how many pages start in a stretch: what a chapter's length is without audio */
  const pagesIn = (from: number, to: number) => { const at = (t: number) => (t / book.duration) * raw.length; return (prints ?? []).filter(([w]) => w >= at(from) - 0.5 && w < at(to) - 0.5).length; };
  // share of the words each voice speaks in the part on screen, biggest first
  const here = useMemo(() => {
    if (lineFrom < 0) return [] as [number, number][];
    const n = new Map<number, number>();
    let all = 0;
    for (let k = lineFrom; k < lineTo; k++) { const L = shaped.lines[k]; const c = L.to - L.from; n.set(L.v, (n.get(L.v) ?? 0) + c); all += c; }
    return [...n].sort((a, b) => b[1] - a[1]).map(([v, c]) => [v, Math.round((c / (all || 1)) * 100)] as [number, number]).filter(([, s]) => s > 0).slice(0, 4);
  }, [shaped, lineFrom, lineTo]);

  useEffect(() => { if (!book.firstOpened && book.voices.length && raw.length && !waitingAll) onFirstOpen(); }, [book.firstOpened, book.voices.length, raw.length, waitingAll, onFirstOpen]);

  const edPart: [number, number] = lineFrom >= 0 && lineTo > lineFrom ? [shaped.lines[lineFrom].from, shaped.lines[lineTo - 1].to] : [0, 0];

  const found = pop === 'find' && finding && (
  <div className="sleep-pop look find" role="dialog" aria-label={T.read.found}>
      <div className="look-body">
        <div className="hits thin-scroll">
          <p className="muted hit-none" role="status">{places.length ? T.read.foundN(places.length, num(places.length)) : book.status === 'ready' ? T.read.noneAll : T.read.none}</p>
          {hits.map((h, i) => <button key={i} className="hit" onClick={() => leap(h.t, () => jump(h.t))}><span className="tnum muted">{say(h.t)}</span><span><Lit s={h.text} find={query.replace(/\s+/g, ' ')} /></span></button>)}
          {places.length > hitsShown && <button className="btn btn-sm hit-more" onClick={() => setHitsShown(hitsShown + HITS)}><Icon n="chevron-down" c="icon-sm" /> {T.read.foundMore(Math.min(HITS, places.length - hitsShown))}</button>}
        </div>
      </div>
    </div>
  );
  const lookPanel = <LookPanel noPage={doc === null ? (book.textFile.endsWith('.epub') ? 'match' : 'epub') : ''} many={many} reading={mode === 'read'} textOnly={textOnly} onClose={closePop} />;
  const markKey = <button {...mk.markKey} aria-label={T.read.markKey} title={T.read.markKeyLong} disabled={!raw.length}><Icon n="bookmark" /><small>{T.read.MARK}</small></button>;
  const chapterK = `${chaps.length > 1 && !/\d/.test(ch.title) ? `${T.read.chapter(chap + 1)} · ` : ''}${ch.title}`;
  const review = () => setReviewAt(mode === 'read' ? placeT : audioRef.current?.currentTime || placeT);
  /** the phone's More menu: what the PC has in its top row */
  const moreItems = (): MenuItem[] => [
    { icon: 'list', label: chaps.length === 1 && parts.length > 1 ? T.rail.parts : T.rail.chapters, onClick: () => setChapters(true) },
    { icon: 'bookmark', label: T.marks.h, onClick: () => mk.setPanel({ labels: false }) },
    { icon: 'pen', label: T.diary.log, onClick: review },
    { icon: look.bed ? 'check' : 'bed', label: T.read.bed, onClick: () => bedKey.onClick() },
    { icon: look.turn ? 'check' : 'refresh-cw', label: T.phone.set.turn[0], onClick: () => setLook('turn', !look.turn) },
    ...(book.edition ? [{ icon: 'columns', label: T.editions.h, disabled: isBig(look), onClick: () => openEdition(!edOn) } satisfies MenuItem] : []),
    ...(mates.length ? ['sep' as const, ...mates.map((b) => ({ icon: 'file-text', label: b.title, onClick: () => onOpen(b.id) } satisfies MenuItem))] : []),
    'sep',
    { icon: 'settings', label: T.common.settings, onClick: () => onSettings(playing) },
    { icon: 'bug', label: T.bug.name, onClick: () => reportProblem() },
  ];

  return (
    <div className="app stark s-reader" data-screen={mode} ref={appRef} onContextMenu={contextMenu} style={{ '--book': color, ...mk.vars } as React.CSSProperties}>
      <TitleBar />
      {isPhone ? (
        <PhoneTop title={textOnly ? book.title : undefined} mode={mode} onListen={toListen} onRead={toRead} onLibrary={onLibrary} finding={pop === 'find'} field={findRef} query={query} onQuery={setQuery}
          onFind={(on) => { setPop(on ? 'find' : ''); if (!on) setQuery(''); }} onFirst={first}
          look={pop === 'look'} onLook={() => setPop(pop === 'look' ? '' : 'look')}
          onMore={(r) => { setPop(''); setMenu({ x: r.right, y: r.bottom + 4, items: moreItems() }); }}>{found}</PhoneTop>
      ) : (
        <Top nav={[{ label: T.common.library, onClick: onLibrary }, { label: book.title, on: true, title: [book.author, book.site].filter(Boolean).join(' · ') }, { label: T.diary.name, onClick: onDiary }]} after={mates.length > 0 && <button className="btn btn-ghost btn-sm btn-icon s-mates" aria-label={T.collections.mates(book.collection!)} title={T.collections.mates(book.collection!)} aria-haspopup="menu" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4, items: mates.map((b) => ({ icon: 'file-text', label: b.title, onClick: () => onOpen(b.id) })) }); }}><Icon n="chevron-down" c="icon-sm" /></button>}>
          {!textOnly && <Nav label={T.read.mode} items={[
            { label: T.read.listen, on: mode === 'listen', onClick: toListen },
            { label: T.read.read, on: mode === 'read', onClick: toRead },
          ]} />}
          <div className="bar-tools" onClick={(e) => e.stopPropagation()}>
            <div className="look-wrap">
              <label className="s-find s-find-book">
                <Icon n="search" c="icon-sm" />
                <input ref={findRef} placeholder={T.read.find} aria-label={T.read.find} value={query}
                  onFocus={() => setPop('find')} onChange={(e) => { setQuery(e.target.value); setPop('find'); }}
                  onKeyDown={(e) => { if (e.key === 'Escape') { setPop(''); focusPage(); } if (e.key === 'Enter') first(); }} />
                <kbd>CTRL F</kbd>
              </label>
              {found}
            </div>
            <div className="look-wrap">
              <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.panel.h} aria-expanded={pop === 'look'} onClick={() => setPop(pop === 'look' ? '' : 'look')}><Icon n="sliders-horizontal" /></button>
              {pop === 'look' && lookPanel}
            </div>
            <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.ink.draw} title={mk.canDraw ? T.ink.drawLong : T.ink.noWord} aria-pressed={mk.drawing} disabled={!mk.canDraw} onClick={() => { setPop(''); mk.togglePen(); }}><Icon n="pen" /></button>
            <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.editions.h} title={isBig(look) ? T.editions.bed : T.editions.h} aria-pressed={edOn} disabled={isBig(look)} onClick={() => openEdition(!edOn)}><Icon n="columns" /></button>
            <div className="look-wrap">
              <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.marks.h} title={T.marks.h} aria-expanded={!!mk.panel} onClick={() => { setPop(''); mk.setPanel(mk.panel ? null : { labels: false }); }}><Icon n="bookmark" /></button>
            </div>
            <button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.settings} onClick={() => onSettings(playing)}><Icon n="settings" /></button>
          </div>
        </Top>
      )}
      {isPhone && pop === 'look' && lookPanel}

      <div className="work">
        {(!isPhone || chapters) && <Rail book={book} say={say} pages={textOnly ? pagesIn : undefined} now={now} chaps={chaps} cur={chap} parts={parts} part={part} ahead={ahead}
          onChapter={(i) => { setChapters(false); goChapter(i); }} onPart={(k) => { setChapters(false); goPart(k); }} onClose={isPhone ? () => setChapters(false) : undefined} />}
        <div className="reader-cell">
          <section className="page-r thin-scroll" ref={pageRef} aria-label={T.read.text} tabIndex={0} onBlur={(e) => { if (e.target === e.currentTarget) delete e.currentTarget.dataset.quiet; }} onClick={pageClick} onKeyDown={pageKey} onScroll={onScroll}>
            <div className="col">
              {!bookPart && <p className="ch-label">{[chaps.length > 1 ? T.read.chapter(chap + 1) : book.author, pt.n > 1 ? T.read.partOf(pt.k + 1, pt.n) : ''].filter(Boolean).join(' · ') || ' '}</p>}
              {pt.k > 0 && mode === 'read' && <button className="btn btn-sm part-nav" onClick={() => toPart(part - 1)}><Icon n="chevron-up" c="icon-sm" /> {T.read.earlier(say(parts[part - 1].start))}</button>}
              {!bookPart && <h2 className="ch-title">{ch.title}</h2>}
              {empty && !arrived ? <div className="catch start soon" role="status"><Arc /><span><b>{T.read.opening}</b></span></div> : empty && book.status === 'ready' ? (
                <div className="catch start"><Icon n="circle-alert" /><span><b>{none[0]}</b><small>{none[1]}</small></span></div>
              ) : empty ? (
                <div className="catch start">
                  {book.status === 'failed' ? <Icon n="triangle-alert" /> : <Arc />}
                  <span>
                    <b>{book.status === 'failed' ? T.fail.stopped : book.status === 'downloading' ? T.read.getting : waitingAll ? T.read.whole : T.read.first}</b>
                    <small>{book.status === 'failed' ? plain(book.error).text
                      : book.status === 'downloading' ? T.read.gettingSub(Math.floor(book.progress * 100))
                        : waitingAll ? T.read.wholeSub(pct, span((book.duration - book.transcribedTo) / speedOf(book)))
                          : T.read.firstSub}</small>
                    {book.status === 'failed' && <Retry id={book.id} />}
                  </span>
                </div>
              ) : (
                <>
                  {bookPart && css && <BookPage sections={bookPart} css={css} words={shaped.words} lines={shaped.lines} drawn={mk.drawn} say={say} many={many} voice={voice} picture={picture} onSettled={settled} />}
                  {lineFrom >= 0 && !bookPart && !(wantsPage && doc === undefined) && <Lines words={shaped.words} lines={shaped.lines} from={lineFrom} to={lineTo} say={say} times={!textOnly} many={many} voice={voice} showNames={look.voices && !textOnly ? book.showNames : 'never'} drawn={mk.drawn} refs={refs} />}
                  {lineFrom < 0 && !chapterDone && <div className="more muted"><Icon n="ellipsis" /> {T.read.notYet(clock(ch.start))}</div>}
                  {mode === 'listen' && <div className="catch" data-caught hidden><Icon n="sparkles" /><span><b>{T.read.catching}</b><small>{T.read.catchingSub(Math.max(10, Math.round(1200 / speedOf(book) / 6)), chaps.length > 1 ? T.read.chapterIn(chaps.findLastIndex((c) => c.start <= book.transcribedTo) + 1) : clock(book.transcribedTo))}</small></span></div>}
                  {!chapterDone && lineFrom >= 0 && <div className="more muted"><Icon n="ellipsis" /> {T.read.goesOn(chaps.length > 1 ? T.read.chapter(chap + 1) : T.read.wholeBook, span(ch.end - Math.max(ch.start, book.transcribedTo)))}</div>}
                  {chapterDone && pt.k < pt.n - 1 && mode === 'read' && <button className="btn btn-sm part-nav" onClick={() => toPart(part + 1)}><Icon n="chevron-down" c="icon-sm" /> {T.read.nextPart(say(parts[part + 1].start))}</button>}
                  {/* the end of a chapter leads on to the next one (Dudu, 2026-12-27: the scroll just stopped) */}
                  {chapterDone && lineFrom >= 0 && pt.k === pt.n - 1 && chaps[chap + 1] && <button className="btn btn-sm part-nav" onClick={() => (mode === 'read' ? toPart(part + 1) : goPart(part + 1))}><Icon n="chevron-down" c="icon-sm" /> <span className="part-t">{T.read.nextChapter(chaps[chap + 1].title)}</span></button>}
                </>
              )}
            </div>
          </section>
          <div className="rsvp" aria-live="off">
            <div className="rsvp-top"><div className="recap" hidden><p className="recap-k">{T.read.justSaid}</p><div className="recap-lines"></div><div className="recap-foot"><span className="muted"><span data-foot>{T.read.again}</span><b className="tnum" data-left>3 s</b></span><button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); eng.current?.stayPaused(); }}><Icon n="pause" c="icon-sm" /> {T.read.stay}</button></div><div className="drain"><span data-drain></span></div></div></div>
            <div className="rsvp-word"><span className="pre"></span><span className="piv"></span><span className="post"></span></div>
            <div className="rsvp-bot"><button className="wvoice" data-vi="0" title={T.read.rename} onClick={(e) => { e.stopPropagation(); editVoiceAt(e.currentTarget); }}><span className="vdot"></span><span data-wvoice></span></button><span className="said-k said-word" title={T.read.said} hidden><SaidLabel /></span><button className="btn btn-sm fn-word" hidden aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); openNote(e.currentTarget, e.detail === 0); }}><Icon n="file-text" c="icon-sm" /> <span></span></button></div>
          </div>
          {mk.pen}
          {left && mode === 'listen' && !mk.drawing && <button className="btn btn-sm back-now" onClick={() => eng.current?.backToNow()}><Icon n="play" c="icon-sm" /> {T.read.backToNow}</button>}
        </div>
        <aside className="s-side">
          <Cover b={book} dir={booksDir} className="s-side-cover" />
          <div className="s-mine"><span className="s-k">{T.diary.yours}</span><Yours book={book} onErr={setNote} /><ReviewKey onClick={review}>{T.diary.logShort}</ReviewKey></div>
          {look.statChap && textOnly && chaps.length > 1 && <div><span className="s-k">{ch.title}</span><b className="tnum">{percentAt({ duration: ch.end - ch.start }, placeT - ch.start)}%</b></div>}
          {look.statChap && !textOnly && <div><span className="s-k">{chaps.length > 1 ? ch.title : T.read.book}</span><b className="tnum"><span key={mode} data-cpos={mode === 'listen' || undefined}>{clock(Math.max(0, placeT - ch.start))}</span> / {clock(ch.end - ch.start)}</b></div>}
          {look.statBook && (textOnly || chaps.length > 1) && <div><span className="s-k">{T.read.book}</span><b key={mode} className="tnum" data-bookpct={mode === 'listen' || undefined}>{percentAt(book, placeT)}%</b></div>}
          {look.statPage && prints && (
            <div className="s-side-page" title={guessed?.pagesEst ? T.read.pageGuess : T.read.pageLong}><span className="s-k">{guessed?.pagesEst ? T.read.aboutPage : T.read.page}</span><PageNo page={page} pages={prints} est={!!guessed?.pagesEst} onGo={toPage} /></div>
          )}
          {look.statVoices && !textOnly && here.length > 0 && (
            <div><span className="s-k">{T.read.voicesHere}</span>
              <div className="s-vc">{here.map(([v, share]) => (
                <button key={v} data-vi={v} style={{ '--c': `var(--color-${voice(v)[1]})` } as React.CSSProperties} title={T.read.rename} onClick={(e) => editVoiceAt(e.currentTarget)}>{voice(v)[0]}<em>{share}%</em></button>
              ))}</div>
            </div>
          )}
          {look.statMatch && !textOnly && (
            <div title={textMatch(book).long}><span className="s-k">{book.textFile ? T.read.match : T.read.words}</span><b>{textMatch(book).short}</b>
              {!book.textFile && <button className="btn btn-sm s-side-add" onClick={addBookText}><Icon n="upload" c="icon-sm" /> {T.read.addText}</button>}
            </div>
          )}
        </aside>
        {edOn && <EditionPanel key={book.id} book={book} raw={raw} paras={guessed?.n === raw.length ? guessed.paras : undefined} part={edPart} page={pageRef} follow={edFollow} at={mode === 'read' ? 0.3 : 0.5} onGo={(i) => { const w = shaped.words[i]; if (w) jump(w.t); }} onClose={() => openEdition(false)} />}
        {mk.panel && (
          <MarksPanel marks={mk.marks} linksOf={mk.linksOf} onOpen={openEnd} sections={sections} labels={mk.panel.labels} fresh={mk.panel.fresh}
            onLabels={(labels) => mk.setPanel({ labels })} onGo={(m) => leap(mk.timeOf(m), () => jump(mk.timeOf(m)))} onEdit={(m, at) => mk.edit(m.id, false, at)}
            onBookmark={raw.length ? () => mk.addBookmark(lineHere()) : null} onRemoveLabel={mk.dropLabel} onExport={exportMarks} say={say} onClose={() => mk.setPanel(null)} />
        )}
      </div>

      {syncAt && <SyncPanel bookId={book.id} words={shaped.words} a={syncAt.a} b={syncAt.b} x={syncAt.x} y={syncAt.y} audio={audioRef.current} glowTime={() => eng.current?.gt ?? 0} onClose={() => setSyncAt(null)} />}
      <SleepWarning />
      <StillThere />
      {!far && <audio ref={audioTag} src={src || undefined} preload="auto" />}
      {menu && <Menu x={menu.x} y={menu.y} items={menu.items} onClose={closeMenu} label={T.read.reader} />}
      {vEdit && <VoiceEdit book={book} v={vEdit.v} x={vEdit.x} y={vEdit.y} names={namesFor(suggested, vEdit.v)} onClose={closeVEdit} />}
      {reviewAt !== null && <ReviewDialog book={book} dir={booksDir} at={reviewAt} onClose={() => setReviewAt(null)} />}
      {mk.layer}
      {asked && dict && <MeaningPop key={`${asked.from}-${asked.to}`} {...asked} lang={dict} onClose={() => closeNote(true, true)} />}
      {fn && 'n' in fn && doc !== undefined && <NotePop {...fn} doc={doc} picture={picture} onOpen={(n, label, byKey) => setFn({ ...fn, n, label, byKey: fn.byKey || byKey })} onClose={() => closeNote(true, true)} />}
      {readAhead && !note && !mk.busy && (
        <div className="toast flat ready-toast lib-toast" role="status">
          <Icon n="bookmark" />
          <div className="toast-body">
            <p className="toast-title">{T.read.ahead(clock(readAt))}</p>
            {readLine && <p>“{readLine}…”</p>}
          </div>
          <div className="toast-side">
            <button className="btn btn-sm" onClick={continueRead}><Icon n="play" c="icon-sm" /> {T.read.goThere}</button>
            <button className="toast-close" aria-label={T.read.keepHere} title={T.read.keepHere} onClick={() => keepRead(0)}><Icon n="x" /></button>
          </div>
        </div>
      )}
      {note && !mk.busy && <div className="toast flat lib-toast" role="status"><Icon n="file-text" /><p>{note}</p><button className="btn btn-ghost btn-sm btn-icon" aria-label={T.common.close} onClick={() => setNote('')}><Icon n="x" /></button></div>}
      {mode === 'read' ? (
        <footer className="player read-foot">
          {isPhone ? <button className="ph-where" onClick={() => setChapters(true)}><Icon n="list" c="icon-sm" /><span>{chapterK}{page && ` · ${T.read.page.toLowerCase()} ${page}`}</span></button>
            : <div className="pl-side"><small><Icon n="bookmark" c="icon-sm" /><span>{T.read.place(page, !!guessed?.pagesEst, place + 1, placeText)}</span></small></div>}
          <div className="pl-mid">{!textOnly && <button className="btn btn-sm" disabled={!placeLine} onClick={() => placeLine && listenFrom(placeLine.t0)}><Icon n="play" c="icon-sm" /> {T.read.listenHere}</button>}<button className="btn btn-sm" {...bedKey}><Icon n="bed" c="icon-sm" /> {T.read.bedShort}</button></div>
          <div className="pl-side end"><Saved ago={savedAgo} /></div>
        </footer>
      ) : (
        <footer className="player s-player">
          {/* only shows the place (owner, 2026-12-27): a thumb on it skipped chapters. Chapters and Find move through the book */}
          <div className="scrub s-scrub" role="progressbar" aria-label={T.read.scrub} aria-valuemin={0} aria-valuemax={Math.round(book.duration)} aria-valuenow={Math.round(audioRef.current?.currentTime ?? book.position)} aria-valuetext={T.read.ofAll(clock(audioRef.current?.currentTime ?? book.position), clock(book.duration))}>{mk.ticks}<span className="ready" style={{ width: readyPct + '%' }}></span><span className="done" data-done></span></div>
          {isPhone ? <button className="ph-where" onClick={() => setChapters(true)}><Icon n="list" c="icon-sm" /><span>{chapterK}</span><b className="tnum" data-pos>{clock(book.position)}</b></button>
            : <div className="who"><button className="now-voice" data-vi="0" title={T.read.rename} onClick={(e) => editVoiceAt(e.currentTarget)}><span className="vdot" style={{ '--tone': `var(--color-${nowVoice[1]})` } as React.CSSProperties}></span><b data-voice>{nowVoice[0]}</b><Icon n="pencil" c="icon-sm ve-pen" /></button><span className="s-k">{chapterK} · <span className="tnum" data-pos>{clock(book.position)}</span></span></div>}
          <div className="s-keys">
            <button className="s-key" aria-label={T.read.back15} onClick={() => eng.current?.seek((audioRef.current?.currentTime ?? 0) - 15)}><Icon n="undo-2" /><small>-15S</small></button>
            <button className="s-key go" aria-label={playing ? T.read.pause : T.read.play} disabled={!src || waitingAll} onClick={(e) => { e.stopPropagation(); eng.current?.togglePlay(); }}><Icon n={playing ? 'pause' : 'play'} /><small>{playing ? T.read.PAUSE : T.read.PLAY}</small></button>
            <button className="s-key" aria-label={T.read.on15} onClick={() => eng.current?.seek((audioRef.current?.currentTime ?? 0) + 15)}><Icon n="redo-2" /><small>+15S</small></button>
            {!isPhone && markKey}
            <span className="s-sleep-wrap">
              <button className={`s-key led${sleep.running ? ' on' : ''}`} aria-label={T.read.sleep} aria-expanded={pop === 'sleep'} title={T.read.sleep} onClick={(e) => { e.stopPropagation(); setPop(pop === 'sleep' ? '' : 'sleep'); }}>
                {sleep.running && <svg className="sleep-ring" viewBox="0 0 48 48" aria-hidden="true" style={{ '--left': Math.max(0, Math.min(1, sleep.left / (sleep.total || 1))) } as React.CSSProperties}><rect x="1" y="1" width="46" height="46" rx="9" pathLength="100" /></svg>}
                <Icon n="moon" /><small className={sleep.running ? 'tnum' : ''}>{sleep.running ? leftText(sleep.left) : T.read.SLEEP}</small>
              </button>
              {pop === 'sleep' && <SleepPanel chapterEnd={chapterEnd} chapterName={chapterNow()} onClose={closePop} />}
            </span>
            {!isPhone && <button className={`s-key led${look.screenon ? ' on' : ''}`} aria-label={T.read.screen} aria-pressed={look.screenon} title={T.read.screen} onClick={() => setLook('screenon', !look.screenon)}><Icon n="sun" /><small>{T.read.SCREEN}</small></button>}
            {/* on the phone the last key, where the thumb is, is for what is done many times in a book; bed is in More */}
            {isPhone ? markKey : <button className={`s-key led${look.bed ? ' on' : ''}`} {...bedKey}><Icon n="bed" /><small>{T.read.BED}</small></button>}
          </div>
          <div className="s-r">
            <button className="s-read-btn" aria-label={T.read.speed} title={T.read.speedLong} onClick={() => pickSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}><span className="s-k">{T.read.speed}</span><b>{dec(speed.toFixed(speed % 0.5 ? 2 : 1))}×</b></button>
            <span><span className="s-k">{T.read.left}</span><b className="tnum" data-rest>{hms(Math.max(0, book.duration - book.position))}</b></span>
            <span className="vol"><span className="s-k">{T.read.volume}</span><input className="range" type="range" min={0} max={100} value={vol} aria-label={T.read.volume} onChange={(e) => setVol(+e.target.value)} /></span>
            <Saved ago={savedAgo} />
          </div>
        </footer>
      )}
    </div>
  );
}

/** The mock's "Synced" chip; until phone sync exists it says what is true: the place is saved in the books folder. */
function Saved({ ago }: { ago: number | null }) {
  const s = ago ? Math.round((Date.now() - ago) / 1000) : null;
  return <span className="sync" title={s == null ? T.read.savedLong : T.read.savedAgo(s)}><Icon n="refresh-cw" c="icon-sm" />{T.read.saved}</span>;
}
