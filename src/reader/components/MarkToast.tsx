import { useEffect } from 'react';
import { Icon } from '../../shared/ui';

export type MarkNews = { id: number; title: string; sub?: string; undo?: () => void; note?: () => void; back?: () => void; bad?: boolean };

/** What just happened to a mark, with Undo; it goes by itself after 8 s. */
export function MarkToast({ news, onClose }: { news: MarkNews; onClose: () => void }) {
  useEffect(() => { const t = setTimeout(onClose, 8000); return () => clearTimeout(t); }, [news.id, onClose]);
  return (
    <div className="toast flat ready-toast lib-toast" role="status">
      <Icon n={news.bad ? 'triangle-alert' : 'check'} />
      <div className="toast-body">
        <p className="toast-title">{news.title}</p>
        {news.sub && <p>{news.sub}</p>}
      </div>
      <div className="toast-side">
        {news.note && <button className="btn btn-sm" onClick={() => { onClose(); news.note!(); }}>Add note</button>}
        {news.back && <button className="btn btn-sm" onClick={() => { onClose(); news.back!(); }}>Go back</button>}
        {news.undo && <button className="btn btn-sm" onClick={() => { onClose(); news.undo!(); }}>Undo</button>}
        <button className="toast-close" aria-label="Close" onClick={onClose}><Icon n="x" /></button>
      </div>
    </div>
  );
}
