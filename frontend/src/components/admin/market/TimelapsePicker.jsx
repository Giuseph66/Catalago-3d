import { useEffect, useMemo, useState } from 'react';
import { FaSearch, FaPlay } from 'react-icons/fa';
import api from '../../../services/api';
import { Modal } from '../../ui/Modal';
import { formatDuration, mediaUrl, prettyJobName } from '../../../lib/printer';

// Escolhe um timelapse de qualquer impressão do Market para anexar ao post
export function TimelapsePicker({ open, excludeId, token, onClose, onPick }) {
  const [posts, setPosts] = useState(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(24);

  useEffect(() => {
    if (!open || posts) return;
    api
      .get('/market', { params: { status: '' } })
      .then((res) => setPosts(res.data.posts.filter((p) => p.timelapseFile || p.timelapseUrl)))
      .catch(() => setPosts([]));
  }, [open, posts]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (posts || [])
      .filter((p) => p.id !== excludeId)
      .filter((p) => !q || `${p.titulo || ''} ${p.gcodeFile}`.toLowerCase().includes(q));
  }, [posts, query, excludeId]);

  return (
    <Modal isOpen={open} onClose={onClose} title="Anexar timelapse" className="max-w-3xl">
      <div className="relative mb-4">
        <FaSearch size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input className="input-base !py-2 !pl-8 text-sm" placeholder="Buscar peça" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      </div>
      {!posts && <p className="text-sm text-muted">Carregando…</p>}
      {posts && !list.length && <p className="text-sm text-muted">Nenhum timelapse encontrado.</p>}
      <div className="grid max-h-[60vh] grid-cols-2 gap-3 overflow-y-auto sm:grid-cols-3 md:grid-cols-4">
        {list.slice(0, limit).map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onPick(p.id)}
            className="group overflow-hidden rounded-xl border border-border text-left hover:border-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            <div className="relative aspect-square bg-soft">
              {token && (
                <img
                  src={mediaUrl(`/market/${p.id}/cover`, token)}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-contain p-2"
                  onError={(e) => {
                    e.currentTarget.style.visibility = 'hidden';
                  }}
                />
              )}
              <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-night/75 px-2 py-0.5 text-[11px] font-semibold text-on-night">
                <FaPlay size={7} /> {p.timelapseUrl ? 'salvo' : 'na impressora'}
              </span>
            </div>
            <div className="p-2">
              <div className="truncate text-sm font-semibold">{p.titulo || prettyJobName(p.gcodeFile)}</div>
              <div className="text-xs text-muted">
                {p.printedAt ? new Date(p.printedAt).toLocaleDateString('pt-BR') : ''} · {formatDuration(p.jobData?.printDuration)}
              </div>
            </div>
          </button>
        ))}
      </div>
      {list.length > limit && (
        <button type="button" onClick={() => setLimit((l) => l + 24)} className="mt-3 w-full py-2 text-sm font-semibold text-muted hover:text-ink">
          Mostrar mais ({list.length - limit})
        </button>
      )}
      <p className="mt-3 text-xs text-muted">Se o vídeo ainda estiver só na impressora, ele é copiado para o servidor ao anexar.</p>
    </Modal>
  );
}
