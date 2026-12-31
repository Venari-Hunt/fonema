// Reading aloud in mock mode (docs/aloud.md), with real keys and a pretend microphone in a headless Edge: the voices, adding one three
// ways, recording, and the book on its way. About 50 s.
// node scripts/aloud.mjs [folder for screenshots]   (needs `npm run mock` running on a folder with a book without audio; FONEMA_LANG=pt-BR in Portuguese)
import { openPage, PT, sleep } from './page.mjs';

const p = await openPage('aloud', process.argv[2], ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required']);
const { run, is, ok, press, key, shot, size, until, type } = p;
const names = `[...document.querySelectorAll('.vo-list .vo-pick .list-title')].map((e) => e.textContent)`;
const picked = `(document.querySelector('.vo-pick[aria-checked="true"] .list-title')?.textContent ?? '')`;
/** Of a row's buttons the last one plays; the first one says how it reads, and of one's own voice the next two rename and remove. */
const plays = `[...document.querySelectorAll('.vo-row > .btn:last-child')]`;
const playing = `${plays}.findIndex((e) => e.querySelector('use').getAttribute('href').endsWith('pause'))`;
const main = `document.querySelector('.dialog-foot .btn-primary')`;
const asked = `window.mockAloud ?? []`;
const icon = (css) => `(document.querySelector('${css} use')?.getAttribute('href') ?? '')`;
/** What sticks out of the window, or doesn't fit its line. */
const OUT = `(() => { const d = document.querySelector('.dlg'), w = d.getBoundingClientRect(), body = d.querySelector('.dlg-body'), foot = d.querySelector('.dialog-foot').getBoundingClientRect();
  const bad = [...d.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > w.right + 1 || r.left < w.left - 1); }).map((e) => e.className);
  const broken = [...d.querySelectorAll('.dialog-foot .btn')].filter((e) => e.getBoundingClientRect().height > 44).map((e) => e.textContent);
  return [...bad, ...broken, ...(body.scrollWidth > body.clientWidth ? ['body'] : []), ...(w.top < 0 || foot.bottom > innerHeight ? ['window'] : [])]; })()`;
const openIt = async (q = '') => {
  await p.go(`?fresh${q}`, `document.querySelectorAll('.s-bk').length > 0`);
  // the book without audio is the one that offers it
  const n = await run(`document.querySelectorAll('.s-bk').length`);
  for (let i = 0; i < n; i++) {
    await p.menuOf('.s-bk', i);
    if (await run(`!![...document.querySelectorAll('.menu-item use')].find((u) => u.getAttribute('href').endsWith('sparkles'))`)) { await p.item('sparkles'); await until(`!!document.querySelector('.dlg .vo-adds') && !document.querySelector('.dlg .arc')`); return; }
    await key('Escape');
  }
  throw new Error('no book without audio in this folder');
};

try {
  await openIt();
  await is('no voice comes with it: three ways to add one', `[document.querySelectorAll('.vo-pick').length, !!document.querySelector('.vo-none'), document.querySelectorAll('.vo-more').length, ${main}.disabled]`, [0, true, 3, true]);
  await shot('1-none'); await is('nothing sticks out', OUT, []);

  await press('.vo-more', 2);
  ok('the free ones come in', await until(`${names}.length === 6`));
  await is('those of the book’s language first, the first one picked, no more to get', `[${names}, ${picked}, document.querySelectorAll('.vo-more').length]`, [['Joe', 'Kathleen', 'Mike', 'Cadu', 'Faber', 'Jeff'], 'Joe', 2]);
  await is('a free one can’t be renamed or removed', `document.querySelectorAll('.vo-row').length * 3`, await run(`document.querySelectorAll('.vo-row button').length`));
  await run(`document.querySelector('.vo-pick[aria-checked="true"]').focus()`); await key('ArrowDown');
  await is('the arrows move the choice and the focus', `[${picked}, document.activeElement.querySelector('.list-title').textContent]`, ['Kathleen', 'Kathleen']);
  await press('.vo-row > .btn:last-child', 0); await is('one plays', playing, 0);
  await press('.vo-row > .btn:last-child', 2); await is('and another takes its place', playing, 2);
  ok('it ends by itself', await until(`${playing} === -1`, 6000));
  await shot('2-free');

  // a clip: dropped, or picked
  await run(`window.mockDrop(['D:\\\\Audio\\\\noisy_kitchen.m4a'])`);
  ok('a dropped clip is a voice, picked', await until(`${picked} === 'noisy kitchen'`));
  await is('and no second window opened', `document.querySelectorAll('.dlg').length`, 1);
  ok('its trouble is said', (await run(`document.querySelector('.vo-pick .vo-warn')?.textContent.length ?? 0`)) > 10);
  await run(`window.mockDrop(['D:\\\\Books\\\\Dune.epub'])`);
  ok('a book file is refused', await until(`!!document.querySelector('.vo-err')`)); await shot('3-clip');
  await press('.vo-row .btn', 1);
  await is('renaming takes the focus', `document.activeElement.matches('.vo-row input')`, true);
  await key('Escape'); await is('Esc leaves the name, not the window', `[!!document.querySelector('.dlg'), ${picked}]`, [true, 'noisy kitchen']);
  await press('.vo-row .btn', 1); await type('Aunt Rosa'); await key('Enter');
  ok('renamed', await until(`${names}.includes('Aunt Rosa')`));
  await press('.vo-row .btn', 2); ok('removed, and another is picked', await until(`!${names}.includes('Aunt Rosa') && ${picked} !== ''`));

  // a long recording: the part is picked
  await run(`window.mockDrop(['D:\\\\Video\\\\long_interview.mp4'])`);
  ok('a long one is listened to first, and says how far it is', await until(`/20|50|80/.test(document.querySelector('.vo-hearing .tnum')?.textContent ?? '')`));
  ok('then the part can be picked', await until(`!!document.querySelector('.vo-wave')`)); await sleep(150);
  await is('it starts at the clearest part, 20 seconds, with the focus on Use', `[document.querySelector('#vo-start').value, document.querySelector('.dlg .segmented [aria-pressed="true"]').textContent, document.querySelectorAll('.vo-parts .btn').length, document.activeElement === ${main}]`, ['21:34', '20 s', 5, true]);
  await shot('3b-part'); await is('nothing sticks out', OUT, []);
  await press('.vo-at .btn', 0); ok('it can be heard', await until(`${icon('.vo-at .btn')}.endsWith('pause')`));
  await press('.vo-parts .btn', 2); await is('another clear part is picked, and heard', `document.querySelector('#vo-start').value`, '4:12:00');
  ok('from its own start', await until(`(${asked}).at(-1)[0] === 'hear_part' && (${asked}).at(-1)[1].start === 15120`));
  await press('.dlg .segmented button', 3); await press('.vo-at .btn', 1); await is('5 seconds earlier', `document.querySelector('#vo-start').value`, '4:11:55');
  await run(`document.querySelector('#vo-start').focus()`); await type('9:00:00'); await key('Enter'); await is('a typed time past the end stops at the last part', `document.querySelector('#vo-start').value`, '8:14:30');
  await run(`document.querySelector('#vo-start').focus()`); await type('soon'); await key('Enter'); await is('and words change nothing', `document.querySelector('#vo-start').value`, '8:14:30');
  await run(`document.querySelector('.vo-wave input').focus()`); await key('ArrowLeft'); await is('the arrows move it a second', `document.querySelector('#vo-start').value`, '8:14:29');
  for (const [w, h] of [[960, 1032], [800, 600]]) { await size(w, h); await is(`nothing sticks out at ${w}`, OUT, []); await shot(`3c-${w}`); }
  await size(1440, 900);
  await press('.dialog-foot .btn-primary'); ok('the part is a voice, picked', await until(`${picked} === 'long interview'`));
  await is('of the part asked for', `(${asked}).findLast((x) => x[0] === 'add_voice')[1].part`, [29669, 30]);

  // how it reads
  await press('.vo-row .btn', 0); ok('how a voice reads can be set', await until(`document.querySelectorAll('.dlg .segmented').length === 2`)); await shot('3d-tune'); await is('nothing sticks out', OUT, []);
  await press('.dlg .segmented button', 2); await press('.vo-heard .btn');
  ok('and heard on this book', await until(`${icon('.vo-heard .btn')}.endsWith('pause')`));
  await is('in the way that is picked', `(${asked}).at(-1)[0] + (${asked}).at(-1)[1].style`, 'try_voicelively');
  await press('.dlg .segmented button', 0); await press('.dlg .segmented button', 2); await press('.vo-heard .btn'); ok('a sample that was made plays again at once', await until(`${icon('.vo-heard .btn')}.endsWith('pause')`));
  await is('without making it twice', `(${asked}).filter((x) => x[0] === 'try_voice').length`, 1);
  await press('.dialog-foot .btn-primary'); ok('Done keeps it, and the list says so', await until(`/Lively|Viva/.test(document.querySelector('.vo-pick small')?.textContent ?? '')`));
  await press('.vo-row .btn', 2); await until(`!${names}.includes('long interview')`);

  // the model
  await press('.vo-model summary'); await is('the model that fits the card is on, and recommended', `[document.querySelectorAll('.vo-model .radio-row').length, !!document.querySelector('.vo-model .radio-row[aria-checked="true"] .tag'), /4060 Ti, 8 GB/.test(document.querySelector('.vo-model summary').textContent)]`, [2, true, true]);
  await run(`document.querySelector('.vo-model').scrollIntoView()`); await shot('3e-model'); await is('nothing sticks out', OUT, []);
  await press('.vo-model .radio-row', 1); ok('the light one has to be downloaded first', await until(`/3 GB/.test(document.querySelector('.vo-first')?.textContent ?? '') && ${icon('.dialog-foot .btn-primary')}.endsWith('download')`));
  await press('.vo-model .radio-row', 0); ok('and the other is back', await until(`!document.querySelector('.vo-first')`));

  // recording
  await press('.vo-more', 0);
  ok('the recorder has a text to read', await until(`document.querySelector('.vo-read p')?.textContent.length > 120`));
  await is('in the book’s language, with the focus on Record', `[document.querySelector('.vo-read p').lang, document.activeElement === ${main}]`, ['en', true]);
  await press('.vo-read .segmented button', 1); await is('or the other', `document.querySelector('.vo-read p').lang`, 'pt-BR'); await press('.vo-read .segmented button', 0);
  await shot('4-recorder'); await is('nothing sticks out', OUT, []);
  await key('Enter');
  ok('it records', await until(`${icon('.dialog-foot .btn-primary')}.endsWith('square')`));
  ok('the meter moves with the sound', await until(`new DOMMatrix(getComputedStyle(document.querySelector('.vo-meter i')).transform).a > 0.2`, 5000));
  ok('the time counts', await until(`/0:0[1-9]/.test(document.querySelector('.vo-meter .tnum').textContent)`, 4000)); await shot('5-recording');
  await press('.dialog-foot .btn-primary');
  ok('then it can be heard and named', await until(`!!document.querySelector('.vo-heard') && !!document.querySelector('#vo-name')`)); await shot('6-heard'); await is('nothing sticks out', OUT, []);
  ok('real sound was sent', (await run(`(${asked}).findLast((x) => x[0] === 'add_recording')[1].sound`)) > 1000);
  await press('.dialog-foot .btn', 1);
  ok('Record again drops the first one', await until(`(${asked}).filter((x) => x[0] === 'remove_voice').length === 3 && ${icon('.dialog-foot .btn-primary')}.endsWith('square')`));
  await press('.dialog-foot .btn', 0);
  ok('Back in the middle of it keeps nothing', await until(`!!document.querySelector('.vo-list')`) && (await run(`${names}.length`)) === 6);
  await press('.vo-more', 0); await key('Enter'); await until(`${icon('.dialog-foot .btn-primary')}.endsWith('square')`); await until(`/0:0[1-9]/.test(document.querySelector('.vo-meter .tnum').textContent)`, 4000); await press('.dialog-foot .btn-primary'); await until(`!!document.querySelector('#vo-name')`);
  await run(`document.querySelector('#vo-name').select()`); await type('Me'); await press('.dialog-foot .btn-primary');
  ok('kept under its name, and picked', await until(`${picked} === 'Me'`)); await shot('7-mine');

  for (const [w, h] of [[960, 1032], [1280, 800], [1920, 1080], [800, 600]]) { await size(w, h); await is(`nothing sticks out at ${w}`, OUT, []); await shot(`8-${w}`); }
  await size(1440, 900);
  await press('.dialog-foot .btn-primary');
  ok('Read aloud closes the window', await until(`!document.querySelector('.dlg')`));
  await is('it asked for that voice', `(${asked}).at(-1)[0] + ' ' + /^own-/.test((${asked}).at(-1)[1].voice)`, 'read_aloud true');
  ok('the library says how far it is', await until(`/12%/.test(document.querySelector('.s-bk .m.y')?.textContent ?? '')`)); await shot('9-making');

  await openIt('&voices'); await is('the last voice is gone, so the first one is picked', picked, 'Aunt Rosa');
  await key('Escape'); await is('Esc closes', `!!document.querySelector('.dlg')`, false);
  await openIt('&voices=new'); await is('the first time, the download is said', `[${icon('.dialog-foot .btn-primary')}.endsWith('download'), /8 GB/.test(document.querySelector('.vo-first')?.textContent)]`, [true, true]); await shot('10-new'); await is('nothing sticks out', OUT, []);
  await openIt('&voices=small'); await is('a 6 GB card gets the light model', `/6 GB/.test(document.querySelector('.vo-model summary').textContent) && document.querySelectorAll('.vo-model .radio-row')[1].getAttribute('aria-checked') === 'true'`, true);
  await openIt('&voices=nogpu'); await is('without a card it says so', `[!!document.querySelector('.dlg .alert'), ${main}.disabled]`, [true, true]); await shot('11-nogpu');
  await openIt('&voices=fail'); await press('.dialog-foot .btn-primary'); ok('what goes wrong is said, and the window stays', await until(`!!document.querySelector('.dlg .vo-err')`)); await shot('12-fail');
  await press('.vo-more', 0); await key('Enter'); await until(`${icon('.dialog-foot .btn-primary')}.endsWith('square')`); await press('.dialog-foot .btn-primary');
  ok('also about a recording, which can be made again', await until(`!!document.querySelector('.dlg .vo-err') && !${main}.disabled`)); await shot('13-silent');
  // no microphone at all
  await run(`navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' }))`);
  await press('.dialog-foot .btn-primary'); ok('and about the microphone', await until(`/Microphone|Microfone/.test(document.querySelector('.dlg .vo-err')?.textContent ?? '')`)); await shot('14-blocked');
  if (PT) ok('in Portuguese', await run(`/Gravar/.test(document.querySelector('.dlg h2').textContent)`));
  await p.end();
} catch (e) { await p.end(e); }
