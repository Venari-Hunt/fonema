/** Who made what Fonema is built on. THIRD_PARTY_NOTICES.md is the full list; a new part goes in both. */
export type Credit = { name: string; url: string; use: string; license: string };

export const MODELS: Credit[] = [
  { name: 'NVIDIA Parakeet-TDT-0.6B-v3', url: 'https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3', use: 'Words and their timing', license: '© NVIDIA, CC-BY-4.0' },
  { name: 'pyannote speaker-diarization-community-1', url: 'https://huggingface.co/pyannote/speaker-diarization-community-1', use: 'Telling voices apart', license: '© pyannoteAI (Hervé Bredin and the pyannote.audio team), CC-BY-4.0' },
];

export const PARTS: Credit[] = [
  { name: 'dialogrs, scriptrs, speakrs', url: 'https://github.com/avencera/dialogrs', use: 'Running the models', license: 'Apache-2.0' },
  { name: 'yt-dlp', url: 'https://github.com/yt-dlp/yt-dlp', use: 'Getting audio from links', license: 'Unlicense' },
  { name: 'Deno', url: 'https://github.com/denoland/deno', use: 'Runs the scripts yt-dlp needs for YouTube', license: 'MIT' },
  { name: 'FFmpeg', url: 'https://ffmpeg.org', use: 'Reading and cutting audio', license: 'GPL-3.0 (gyan.dev build)' },
  { name: 'uv and Python 3.12', url: 'https://github.com/astral-sh/uv', use: 'Setting up the engine', license: 'MIT or Apache-2.0; PSF License' },
  { name: 'NVIDIA CUDA libraries', url: 'https://developer.nvidia.com/cuda-toolkit', use: 'Using the graphics card', license: 'NVIDIA Software License' },
  { name: 'Tauri 2', url: 'https://tauri.app', use: 'App window, dialogs, updates', license: 'MIT or Apache-2.0' },
  { name: 'React', url: 'https://react.dev', use: 'Interface', license: 'MIT' },
  { name: 'serde, serde_json', url: 'https://serde.rs', use: 'Saving books and settings', license: 'MIT or Apache-2.0' },
  { name: 'sysinfo', url: 'https://github.com/GuillaumeGomez/sysinfo', use: 'Seeing when a game runs', license: 'MIT' },
  { name: 'zip', url: 'https://github.com/zip-rs/zip2', use: 'Reading EPUB files', license: 'MIT' },
  { name: 'pdf-extract', url: 'https://github.com/jrmuizel/pdf-extract', use: 'Reading PDF book text', license: 'MIT' },
  { name: 'The Time Machine, read by Mark Nelson', url: 'https://archive.org/details/timemachine_sjm_librivox', use: 'The intro’s sample', license: 'LibriVox, public domain' },
];
