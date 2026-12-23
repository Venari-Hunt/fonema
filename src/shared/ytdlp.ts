import { useEffect, useState } from 'react';
import { api, Tool } from './api';
import { plain } from './errors';

/** yt-dlp's state and the one-click download, for Settings › Sources and Add book. */
export function useYtdlp() {
  const [tool, setTool] = useState<Tool | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { api.ytdlpStatus().then(setTool, () => setTool({ version: '', own: false })); }, []);
  const get = async () => {
    setBusy(true);
    setErr('');
    try {
      const t = await api.getYtdlp();
      setTool(t);
      return true;
    } catch (e) {
      setErr(plain(e).text);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { tool, busy, err, get };
}

export const isYtdlpMissing = (err: string) => err.startsWith('yt-dlp is missing');
