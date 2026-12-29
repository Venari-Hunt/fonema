/** Who made what Fonema is built on. THIRD_PARTY_NOTICES.md is the full list; a new part goes in both. */
import type { Text } from '../../text/en';

export const REPO = 'https://github.com/Venari-Hunt/fonema';

export type Credit = { name: string; url: string; use: keyof Text['help']['uses']; license: string };

export const MODELS: Credit[] = [
  { name: 'NVIDIA Parakeet-TDT-0.6B-v3', url: 'https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3', use: 'words', license: '© NVIDIA, CC-BY-4.0' },
  { name: 'pyannote speaker-diarization-community-1', url: 'https://huggingface.co/pyannote/speaker-diarization-community-1', use: 'apart', license: '© pyannoteAI (Hervé Bredin and the pyannote.audio team), CC-BY-4.0' },
];

export const PARTS: Credit[] = [
  { name: 'dialogrs, scriptrs, speakrs', url: 'https://github.com/avencera/dialogrs', use: 'run', license: 'Apache-2.0' },
  { name: 'yt-dlp', url: 'https://github.com/yt-dlp/yt-dlp', use: 'links', license: 'Unlicense' },
  { name: 'Deno', url: 'https://github.com/denoland/deno', use: 'scripts', license: 'MIT' },
  { name: 'FFmpeg', url: 'https://ffmpeg.org', use: 'cut', license: 'GPL-3.0 (gyan.dev build)' },
  { name: 'uv and Python 3.12', url: 'https://github.com/astral-sh/uv', use: 'engine', license: 'MIT or Apache-2.0; PSF License' },
  { name: 'NVIDIA CUDA libraries', url: 'https://developer.nvidia.com/cuda-toolkit', use: 'gpu', license: 'NVIDIA Software License' },
  { name: 'Wiktionary, through Wiktextract', url: 'https://kaikki.org', use: 'meaning', license: 'CC BY-SA 4.0' },
  { name: 'Tauri 2', url: 'https://tauri.app', use: 'window', license: 'MIT or Apache-2.0' },
  { name: 'React', url: 'https://react.dev', use: 'ui', license: 'MIT' },
  { name: 'serde, serde_json', url: 'https://serde.rs', use: 'saving', license: 'MIT or Apache-2.0' },
  { name: 'sysinfo', url: 'https://github.com/GuillaumeGomez/sysinfo', use: 'game', license: 'MIT' },
  { name: 'zip', url: 'https://github.com/zip-rs/zip2', use: 'epub', license: 'MIT' },
  { name: 'flate2', url: 'https://github.com/rust-lang/flate2-rs', use: 'epub', license: 'MIT or Apache-2.0' },
  { name: 'encoding_rs', url: 'https://github.com/hsivonen/encoding_rs', use: 'letters', license: '(Apache-2.0 or MIT) and BSD-3-Clause' },
  { name: 'pdf-extract', url: 'https://github.com/jrmuizel/pdf-extract', use: 'pdf', license: 'MIT' },
  { name: 'The Time Machine, read by Mark Nelson', url: 'https://archive.org/details/timemachine_sjm_librivox', use: 'sample', license: 'LibriVox, public domain' },
];
