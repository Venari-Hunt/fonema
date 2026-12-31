/**
 * The messages the Rust side sends, in Portuguese. Rust speaks English only (the log and bug reports stay readable, and
 * errors.ts looks at the words), so they change language here, on the way to the screen. A key is the message as the Rust
 * source writes it, first line only; `{…}` holds what Rust fills in. rust.test.ts finds the ones missing.
 */
import { LANG } from '.';

const SAY: Record<string, string> = {
  // a book's details (details.rs)
  'This picture can’t be used. Pick a JPG, PNG or WebP.': 'Não dá para usar esta imagem. Escolha um JPG, PNG ou WebP.',
  'A book needs a title.': 'O livro precisa de um título.',
  // audio added to a book that had none (joining.rs)
  'This audio doesn’t match the book’s text, so it wasn’t added to it.': 'Este áudio não combina com o texto do livro, então não foi adicionado a ele.',
  'This audio has only {}% of the book’s text, so it wasn’t added to it.': 'Este áudio tem só {}% do texto do livro, então não foi adicionado a ele.',
  'This book’s audio is on its way. Add more once it is in.': 'O áudio deste livro está a caminho. Adicione mais quando ele chegar.',
  // the book text (align.rs, epub.rs, jobs.rs, lib.rs)
  'Couldn’t read the book text: {e}': 'Não deu para ler o texto do livro: {e}',
  'This book text format isn’t supported.': 'Este formato de texto não funciona aqui.',
  'Couldn’t read the PDF: {e}': 'Não deu para ler o PDF: {e}',
  'This PDF couldn’t be read; the transcript is kept.': 'Não deu para ler este PDF; a transcrição continua.',
  'This PDF has no text to read (it may be scanned pages); the transcript is kept.': 'Este PDF não tem texto para ler (talvez sejam páginas escaneadas); a transcrição continua.',
  'The book text didn’t match the audio; the transcript is kept.': 'O texto do livro não combinou com o áudio; a transcrição continua.',
  'Couldn’t copy the book text: {e}': 'Não deu para copiar o texto do livro: {e}',
  'Couldn’t open the EPUB: {e}': 'Não deu para abrir o EPUB: {e}',
  'This EPUB couldn’t be opened.': 'Não deu para abrir este EPUB.',
  'This EPUB has no container.': 'Este EPUB está incompleto (falta o container).',
  'This EPUB has no package file.': 'Este EPUB está incompleto (falta o arquivo do pacote).',
  'This EPUB’s package file is missing.': 'Este EPUB está incompleto (o arquivo do pacote sumiu).',
  'No text was found in this EPUB.': 'Nenhum texto foi encontrado neste EPUB.',
  'This EPUB is copy-protected (DRM): only the shop’s own app can open it.': 'Este EPUB tem proteção contra cópia (DRM): só o aplicativo da loja consegue abri-lo.',
  // the kinds of book file made into an EPUB (formats.rs)
  'This DOCX file couldn’t be opened.': 'Não deu para abrir este DOCX.',
  'This document is locked with a password. Save a copy without it, then add that one.': 'Este documento tem senha. Salve uma cópia sem ela e adicione essa.',
  'This FB2 file couldn’t be opened.': 'Não deu para abrir este FB2.',
  'This RTF file couldn’t be opened.': 'Não deu para abrir este RTF.',
  'This Kindle file couldn’t be opened.': 'Não deu para abrir este arquivo do Kindle.',
  'This Kindle book is copy-protected (DRM): only the shop’s own app can open it.': 'Este livro do Kindle tem proteção contra cópia (DRM): só o aplicativo da loja consegue abri-lo.',
  'This is a KFX, Amazon’s newest kind of file, which Fonema can’t open. An AZW3 or an EPUB of the book works.': 'Este é um KFX, o tipo de arquivo mais novo da Amazon, que o Fonema não abre. Um AZW3 ou um EPUB do livro serve.',
  'Couldn’t save the book’s pages: {e}': 'Não deu para salvar as páginas do livro: {e}',
  // files and folders (data.rs, jobs.rs, lib.rs, library.rs, marks.rs)
  'Couldn’t open the books folder. Check it in Settings › Sync.': 'Não deu para abrir a pasta dos livros. Confira em Configurações › Sincronização.',
  'Couldn’t open Explorer.': 'Não deu para abrir o Explorador de Arquivos.',
  'Couldn’t save the file there. Pick another folder.': 'Não deu para salvar o arquivo ali. Escolha outra pasta.',
  'Couldn’t open that file.': 'Não deu para abrir esse arquivo.',
  'This isn’t a Fonema settings file.': 'Este não é um arquivo de configurações do Fonema.',
  'Couldn’t write to the books folder, so nothing was deleted.': 'Não deu para gravar na pasta dos livros, então nada foi apagado.',
  'Windows couldn’t move your settings to the Recycle Bin, so nothing was deleted. Try again.': 'O Windows não conseguiu mover suas configurações para a Lixeira, então nada foi apagado. Tente de novo.',
  'Couldn’t copy the file: {e}': 'Não deu para copiar o arquivo: {e}',
  'Couldn’t read one of this book’s files: {file} {e}': 'Não deu para ler um dos arquivos deste livro: {file} {e}',
  'Couldn’t use that folder: {e}': 'Não deu para usar essa pasta: {e}',
  'A file is busy.': 'Um arquivo está em uso.',
  'This book was removed.': 'Este livro foi removido.',
  'This mark couldn\'t be saved.': 'Não deu para salvar esta marca.',
  'Fonema is getting ready to update. Try again after it restarts.': 'O Fonema está se preparando para atualizar. Tente de novo depois que ele reabrir.',
  'Windows didn\'t go to sleep.': 'O Windows não suspendeu o PC.',
  'This PDF couldn’t be read.': 'Não deu para ler este PDF.',
  'This PDF has no text to read (it may be scanned pages).': 'Este PDF não tem texto para ler (talvez sejam páginas escaneadas).',
  'No text was found in this file.': 'Nenhum texto foi encontrado neste arquivo.',
  'There is no dictionary for this language.': 'Não há dicionário para esta língua.',
  'Couldn’t remove the dictionary. Try again in a moment.': 'Não deu para remover o dicionário. Tente de novo daqui a pouco.',
  'The dictionary couldn’t be read. Remove it in Settings › Dictionaries and download it again.': 'Não deu para ler o dicionário. Remova em Configurações › Dicionários e baixe de novo.',
  'There is no log yet.': 'Ainda não há registro.',
  'Couldn’t read the log.': 'Não deu para ler o registro.',
  'Couldn’t open the logs folder.': 'Não deu para abrir a pasta do registro.',
  // new versions on the phone (Updates.kt)
  'Couldn’t look for a new version. Check the internet connection.': 'Não deu para procurar uma versão nova. Confira a internet.',
  'Couldn’t download the new version. Check the internet connection.': 'Não deu para baixar a versão nova. Confira a internet.',
  'The phone has no room for the new version.': 'O celular não tem espaço para a versão nova.',
  'Android blocked the new version.': 'O Android bloqueou a versão nova.',
  'Android didn’t install the new version.': 'O Android não instalou a versão nova.',
  'That isn’t a web link.': 'Isso não é um link da internet.',
  'Couldn’t open your browser.': 'Não deu para abrir seu navegador.',
  // sync and voices (lib.rs, voices.rs)
  'Nothing to fix there: no words in that stretch, or nothing was heard in it.': 'Nada para corrigir ali: o trecho não tem palavras, ou nada foi ouvido nele.',
  'Another stretch is being heard again. Try in a moment.': 'Outro trecho está sendo ouvido de novo. Tente em instantes.',
  'The engine is busy with a long piece. Try again when it finishes.': 'O motor está ocupado com um trecho longo. Tente de novo quando ele terminar.',
  'No words there.': 'Não há palavras ali.',
  'What the engine heard there doesn\'t match the book\'s words, so the timing was left as it was. Try Tap to sync.': 'O que o motor ouviu ali não combina com as palavras do livro, então o tempo ficou como estava. Tente com Toque.',
  'Nothing to fix there.': 'Nada para corrigir ali.',
  'The words changed since that fix, so it can\'t be taken back.': 'As palavras mudaram depois dessa correção, então não dá para desfazer.',
  'Pick two different voices.': 'Escolha duas vozes diferentes.',
  'This voice isn’t merged.': 'Esta voz não está junta com outra.',
  'This merge was made before Fonema kept merged words apart, so it can’t be split.': 'Estas vozes foram juntadas antes de o Fonema guardar as palavras de cada uma, então não dá para separar.',
  // links and downloads (direct.rs, feed.rs, links.rs, media.rs, parts.rs, ytdlp.rs)
  'This PC is offline. Connect to the internet and try again.': 'Este PC está sem internet. Conecte e tente de novo.',
  'There is nothing at this link. Check it, or try another one.': 'Não há nada neste link. Confira, ou tente outro.',
  'The site didn’t give Fonema this file. Try again, or download the audio yourself and pick it as a file.': 'O site não entregou este arquivo ao Fonema. Tente de novo, ou baixe o áudio você mesmo e escolha como arquivo.',
  'This link isn’t an audio file Fonema can read. Check it, or download the audio yourself and pick it as a file.': 'Este link não é um arquivo de áudio que o Fonema consiga ler. Confira, ou baixe o áudio você mesmo e escolha como arquivo.',
  'This link isn’t an audio file.': 'Este link não é um arquivo de áudio.',
  'The site didn’t send the whole file. Try again.': 'O site não mandou o arquivo inteiro. Tente de novo.',
  'Couldn’t save the audio: {e}': 'Não deu para salvar o áudio: {e}',
  'The list this show publishes is broken or empty. Try again later, or download the episode yourself and pick it as a file.': 'A lista que este podcast publica está quebrada ou vazia. Tente mais tarde, ou baixe o episódio você mesmo e escolha como arquivo.',
  'Apple’s podcast list says this PC asked too many times. Wait a minute, then try again.': 'A lista de podcasts da Apple diz que este PC perguntou vezes demais. Espere um minuto e tente de novo.',
  'Apple’s podcast list sent something Fonema can’t read. Try again in a few minutes.': 'A lista de podcasts da Apple mandou algo que o Fonema não consegue ler. Tente de novo em alguns minutos.',
  'This show is only inside Apple Podcasts. Try another show, or pick an audio file.': 'Este podcast só existe dentro do Apple Podcasts. Tente outro, ou escolha um arquivo de áudio.',
  'Spotify doesn’t let other apps get its audio. Most shows are also outside Spotify: type the show’s name here instead.': 'O Spotify não deixa outros apps pegarem o áudio dele. Quase todo podcast também está fora do Spotify: digite o nome dele aqui.',
  'Fonema can’t read this link. Download the audio yourself and pick it as a file.': 'O Fonema não consegue ler este link. Baixe o áudio você mesmo e escolha como arquivo.',
  'The site didn’t answer. Check the link, then try again.': 'O site não respondeu. Confira o link e tente de novo.',
  'The site says this PC asked too many times. Wait a few minutes, then try again.': 'O site diz que este PC perguntou vezes demais. Espere alguns minutos e tente de novo.',
  'The site is having trouble right now. Try again in a few minutes.': 'O site está com problemas agora. Tente de novo em alguns minutos.',
  'Windows’ curl is missing, so Fonema can’t download what it needs.': 'Falta o curl do Windows, então o Fonema não consegue baixar o que precisa.',
  'The download didn’t finish. Check the internet and try again.': 'O download não terminou. Confira a internet e tente de novo.',
  'FFmpeg is missing. Settings › Setup gets it.': 'Falta o FFmpeg. Baixe em Configurações › Instalação.',
  'This file has no audio Fonema can read.': 'Este arquivo não tem áudio que o Fonema consiga ler.',
  'This can be changed on the PC only.': 'Isso só pode ser mudado no PC.',
  'FFmpeg could not read this audio.': 'O FFmpeg não conseguiu ler este áudio.',
  'The look into the files was stopped. Try again.': 'A leitura dos arquivos foi interrompida. Tente de novo.',
  'These are more than {MOST} files. Pick fewer, or a folder with only your books.': 'São mais de {MOST} arquivos. Escolha menos, ou uma pasta só com os seus livros.',
  'the audio can’t be read. Try again to get it anew.': 'Não dá para ler o áudio. Tente de novo para baixar outra vez.',
  'Part {} of {n} is damaged. Try again to get it anew.': 'A parte {} de {n} está danificada. Tente de novo para baixar outra vez.',
  'Fonema couldn’t put the parts together. Check that the disk has free space, then try again.': 'O Fonema não conseguiu juntar as partes. Veja se há espaço livre no disco e tente de novo.',
  'yt-dlp is missing. Get it with one click: Get yt-dlp here or in Settings › Setup.': 'Falta o yt-dlp. Baixe com um clique: Baixar o yt-dlp aqui, ou em Configurações › Instalação.',
  'The download finished but no audio file was saved.': 'O download terminou, mas nenhum áudio foi salvo.',
  'yt-dlp is missing and Fonema couldn’t get it. {e}': 'Falta o yt-dlp e o Fonema não conseguiu baixar. {e}',
  'yt-dlp is busy getting a book. Try again when it’s done.': 'O yt-dlp está ocupado baixando um livro. Tente de novo quando terminar.',
  'yt-dlp downloaded but doesn’t run. Try again.': 'O yt-dlp baixou, mas não abre. Tente de novo.',
  'The link could not be read': 'Não deu para ler o link',
  'This video is private. Try another link, or download the audio yourself and pick it as a file.': 'Este vídeo é privado. Tente outro link, ou baixe o áudio você mesmo e escolha como arquivo.',
  'This site isn’t supported. Download the audio yourself and pick it as a file.': 'Este site não funciona aqui. Baixe o áudio você mesmo e escolha como arquivo.',
  'YouTube gave no audio for this video, even with a fresh yt-dlp. Try again later, or download the audio yourself and pick it as a file.': 'O YouTube não deu o áudio deste vídeo, nem com o yt-dlp mais novo. Tente mais tarde, ou baixe o áudio você mesmo e escolha como arquivo.',
  'This video isn’t available. Try another link, or download the audio yourself and pick it as a file.': 'Este vídeo não está disponível. Tente outro link, ou baixe o áudio você mesmo e escolha como arquivo.',
  'YouTube wants a signed-in account from this PC. In Settings › Sources, let Fonema use your browser’s YouTube login, or pick the audio as a file.': 'O YouTube pede que este PC entre em uma conta. Em Configurações › Fontes, deixe o Fonema usar o login do YouTube do seu navegador, ou escolha o áudio como arquivo.',
  'This video needs a signed-in account. Download the audio yourself and pick it as a file.': 'Este vídeo só abre com uma conta. Baixe o áudio você mesmo e escolha como arquivo.',
  'Fonema couldn’t get the audio from this link. Try again, update yt-dlp in Settings › Setup, or download the audio yourself and pick it as a file.': 'O Fonema não conseguiu pegar o áudio deste link. Tente de novo, atualize o yt-dlp em Configurações › Instalação, ou baixe o áudio você mesmo e escolha como arquivo.',
  // reading aloud (aloud.rs)
  'This voice isn’t on this PC anymore. Pick another one.': 'Esta voz não está mais neste PC. Escolha outra.',
  'Couldn’t save the voice: {e}': 'Não deu para salvar a voz: {e}',
  'Couldn’t remove the voice: {e}': 'Não deu para remover a voz: {e}',
  'A book is being read in this voice. Stop that first.': 'Um livro está sendo lido com esta voz. Pare isso primeiro.',
  'This recording is almost silent. Check that the right microphone is on, then try again.': 'Esta gravação está quase muda. Veja se o microfone certo está ligado e tente de novo.',
  'This recording has less than 4 seconds of speech. About 20 seconds are best.': 'Esta gravação tem menos de 4 segundos de fala. Cerca de 20 segundos são o ideal.',
  'The site with the voice engine is busy. Try again in an hour; what was downloaded is kept.': 'O site do motor de voz está ocupado. Tente de novo em uma hora; o que já baixou fica guardado.',
  'The voice engine didn’t download. Check the internet and try again.': 'O motor de voz não baixou. Veja a internet e tente de novo.',
  'The voice engine didn’t start. Try again.': 'O motor de voz não abriu. Tente de novo.',
  'The voice engine stopped (out of graphics memory?).': 'O motor de voz parou (acabou a memória da placa de vídeo?).',
  'The graphics card is busy. Close games and other heavy apps, or pick the light model, then try again.': 'A placa de vídeo está ocupada. Feche jogos e outros programas pesados, ou escolha o modelo leve, e tente de novo.',
  'Another sample was asked for.': 'Outra amostra foi pedida.',
  'A book is being read in this voice, so how it reads can’t change now.': 'Um livro está sendo lido com esta voz, então o jeito de ler não pode mudar agora.',
  'This book has audio already.': 'Este livro já tem áudio.',
  'The voice engine isn’t in the folder chosen in Settings. Choose it again, or use Fonema’s own.': 'O motor de voz não está na pasta escolhida nas Configurações. Escolha de novo, ou use o do Fonema.',
  'No speech could be heard in this voice’s recording. Pick another one.': 'Não deu para ouvir fala na gravação desta voz. Escolha outra.',
  // setup and the engine (setup.rs, transcribe.rs)
  'Transcribing needs an NVIDIA graphics card, and this PC has none': 'Transcrever exige uma placa de vídeo NVIDIA, e este PC não tem uma',
  'Waits for the engine': 'Espera o motor',
  '{gb:.1} of about {total} GB': '{gb:.1} de cerca de {total} GB',
  'The download was damaged. Try again.': 'O download veio danificado. Tente de novo.',
  '{name} is in use. Close what uses it and try again.': '{name} está em uso. Feche o que está usando e tente de novo.',
  'The download was missing files. Try again.': 'Faltaram arquivos no download. Tente de novo.',
  'uv didn’t start: {e}': 'O uv não abriu: {e}',
  'The engine didn’t install. {}': 'O motor não instalou. {}',
  'Couldn’t start the transcription engine ({}). Settings › Setup repairs it.': 'Não deu para abrir o motor de transcrição ({}). Configurações › Instalação conserta.',
  'The transcription engine failed to load: {e}': 'O motor de transcrição não abriu: {e}',
  'The transcription engine did not start.': 'O motor de transcrição não abriu.',
  'The transcription engine stopped (out of graphics memory?).': 'O motor de transcrição parou (acabou a memória da placa de vídeo?).',
};

const HOLE = /\{[^}]*\}/;
const shapes = Object.entries(SAY).filter(([k]) => HOLE.test(k))
  .map(([k, v]) => ({ re: new RegExp(`^${k.split(HOLE).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.*)')}$`), to: v.split(HOLE) }));

/** `text` in Portuguese, or null when no one has written it. */
export function inPortuguese(text: string): string | null {
  if (SAY[text]) return SAY[text];
  // "Couldn’t copy the file." is "Couldn’t copy the file: {e}" without its raw end (errors.ts)
  const lead = SAY[`${text.replace(/\.$/, '')}: {e}`];
  if (lead) return lead.replace(/: \{e\}$/, '.');
  for (const { re, to } of shapes) {
    const m = re.exec(text);
    if (m) return to.map((t, i) => t + (i < to.length - 1 ? part(m[i + 1]) : '')).join('').trim();
  }
  return null;
}
const part = (x: string) => inPortuguese(x) ?? (/^\d+\.\d+$/.test(x) ? x.replace('.', ',') : x);

export const fromRust = (text: string) => (LANG === 'pt' ? inPortuguese(text) ?? text : text);
