import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { FaSyncAlt, FaSearch, FaPlay, FaPlus, FaClock, FaWeightHanging } from 'react-icons/fa';
import api from '../../services/api';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { apiError, formatDuration, mediaUrl, prettyJobName, useMediaToken } from '../../lib/printer';
import { cn } from '../../lib/utils';

export const MARKET_STATUS = {
  NOVO: { label: 'Novo', tone: 'bg-filament text-white' },
  APROVADO: { label: 'Aprovado', tone: 'bg-info text-white' },
  PUBLICADO: { label: 'Publicado', tone: 'bg-success text-white' },
  DESCARTADO: { label: 'Descartado', tone: 'bg-ink/15 text-muted' },
};

const TABS = [
  { key: 'NOVO', label: 'Novos' },
  { key: 'APROVADO', label: 'Aprovados' },
  { key: 'PUBLICADO', label: 'Publicados' },
  { key: 'DESCARTADO', label: 'Descartados' },
  { key: '', label: 'Todos' },
];

const PAGE = 24;

function PostCard({ post, token }) {
  const weight = post.jobData?.metadata?.filament_weight_total;
  const date = post.printedAt ? new Date(post.printedAt) : null;
  const status = MARKET_STATUS[post.status] || MARKET_STATUS.NOVO;
  return (
    <Link
      to={`/admin/market/${post.id}`}
      className="group overflow-hidden rounded-card border border-border bg-white shadow-card transition-shadow hover:shadow-card-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
    >
      <div className="relative aspect-square bg-soft">
        {token && (
          <img
            src={mediaUrl(`/market/${post.id}/cover`, token)}
            alt=""
            loading="lazy"
            className="h-full w-full object-contain p-3 transition-transform duration-300 group-hover:scale-105"
            onError={(e) => {
              e.currentTarget.style.visibility = 'hidden';
            }}
          />
        )}
        <span className={cn('absolute left-2.5 top-2.5 rounded-full px-2.5 py-0.5 text-xs font-semibold', status.tone)}>{status.label}</span>
        {post.timelapseFile && (
          <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1.5 rounded-full bg-night/75 px-2.5 py-1 text-xs font-semibold text-on-night backdrop-blur">
            <FaPlay size={8} /> timelapse
          </span>
        )}
      </div>
      <div className="p-3">
        <div className="truncate font-semibold" title={post.gcodeFile}>
          {post.titulo || post.produtoNome || prettyJobName(post.gcodeFile) || 'Post sem título'}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {date && <span>{date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: '2-digit' })}</span>}
          {post.jobData?.printDuration ? (
            <span className="inline-flex items-center gap-1">
              <FaClock size={9} /> {formatDuration(post.jobData.printDuration)}
            </span>
          ) : (
            <span>post manual</span>
          )}
          {weight ? (
            <span className="inline-flex items-center gap-1">
              <FaWeightHanging size={9} /> {Math.round(weight)} g
            </span>
          ) : null}
        </div>
        {post.produtoNome && <div className="mt-1.5 truncate text-xs font-medium text-ink/70">↳ {post.produtoNome}</div>}
      </div>
    </Link>
  );
}

function CandidatesModal({ open, onClose }) {
  const navigate = useNavigate();
  const [jobs, setJobs] = useState(null);
  const [creating, setCreating] = useState(null);

  useEffect(() => {
    if (!open) return;
    setJobs(null);
    api
      .get('/market/candidates')
      .then((res) => setJobs(res.data))
      .catch((e) => {
        toast.error(apiError(e));
        setJobs([]);
      });
  }, [open]);

  const create = async (jobId) => {
    setCreating(jobId);
    try {
      const res = await api.post('/market', { jobId });
      navigate(`/admin/market/${res.data.id}`);
    } catch (e) {
      toast.error(apiError(e));
      setCreating(null);
    }
  };

  return (
    <Modal isOpen={open} onClose={onClose} title="Criar post de uma impressão sem timelapse" className="max-w-xl">
      <p className="mb-4 text-sm text-text-2">
        Impressões concluídas recentes que ainda não estão no Market. Sem vídeo, o post usa fotos (câmera da impressora ou enviadas por você).
      </p>
      {!jobs && <p className="text-sm text-muted">Carregando…</p>}
      {jobs && !jobs.length && <p className="text-sm text-muted">Nada novo por aqui.</p>}
      <ul className="-mx-2 max-h-[55vh] divide-y divide-border overflow-y-auto">
        {(jobs || []).map((j) => (
          <li key={j.jobId} className="flex items-center gap-3 px-2 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">{j.nome}</div>
              <div className="text-xs text-muted">
                {new Date(j.endTime * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} ·{' '}
                {formatDuration(j.printDuration)}
                {j.weight ? ` · ${Math.round(j.weight)} g` : ''}
              </div>
            </div>
            <Button size="sm" variant="outline" loading={creating === j.jobId} disabled={Boolean(creating)} onClick={() => create(j.jobId)}>
              Criar post
            </Button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export default function Market() {
  const token = useMediaToken();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);

  const createManual = async () => {
    setCreating(true);
    try {
      const res = await api.post('/market/manual', {});
      navigate(`/admin/market/${res.data.id}`);
    } catch (e) {
      toast.error(apiError(e));
      setCreating(false);
    }
  };
  const [status, setStatus] = useState('NOVO');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [candidatesOpen, setCandidatesOpen] = useState(false);

  const load = useCallback(
    (sync = false) => {
      setLoading(true);
      api
        .get('/market', { params: { status, sync: sync ? 1 : undefined } })
        .then((res) => setData(res.data))
        .catch((e) => toast.error(apiError(e, 'Erro ao carregar o Market')))
        .finally(() => setLoading(false));
    },
    [status]
  );

  useEffect(() => {
    setLimit(PAGE);
    load();
  }, [load]);

  const posts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = data?.posts || [];
    if (!q) return all;
    return all.filter((p) => `${p.titulo || ''} ${p.gcodeFile} ${p.produtoNome || ''}`.toLowerCase().includes(q));
  }, [data, query]);

  const counts = data?.counts || {};
  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-[3px] border-ink pb-4">
        <div>
          <h1>Market</h1>
          <p className="mt-2 font-serif text-lg text-ink/60">
            Impressões concluídas com timelapse, prontas para virar post.
            {data?.sync?.at && ` Sincronizado ${new Date(data.sync.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" leftIcon={<FaPlus size={11} />} loading={creating} onClick={createManual}>
            Novo post
          </Button>
          <Button variant="outline" size="sm" leftIcon={<FaPlus size={11} />} onClick={() => setCandidatesOpen(true)}>
            Sem timelapse
          </Button>
          <Button variant="outline" size="sm" leftIcon={<FaSyncAlt size={11} className={loading ? 'animate-spin' : ''} />} onClick={() => load(true)} disabled={loading}>
            Buscar na impressora
          </Button>
        </div>
      </div>

      {data?.timelapseEnabled === false && (
        <div className="mt-4 rounded-card border border-warning bg-warning-soft px-4 py-3 text-sm text-ink">
          <strong>O timelapse está desligado nas impressões atuais.</strong> Peças novas só aparecem aqui com vídeo se ele for ligado ao
          iniciar a impressão: na aba <Link to="/admin/impressora" className="font-semibold underline">Impressora</Link> (“Gravar timelapse”
          já vem marcado), no Snapmaker Orca ou na tela da U1. Para impressões sem vídeo, use{' '}
          <button type="button" className="font-semibold underline" onClick={() => setCandidatesOpen(true)}>
            criar post sem timelapse
          </button>
          .
        </div>
      )}
      {data?.syncError && (
        <div className="mt-4 rounded-card border border-border bg-soft px-4 py-3 text-sm text-text-2">{data.syncError}</div>
      )}
      {data && data.printerOnline === false && (
        <div className="mt-4 rounded-card border border-border bg-soft px-4 py-3 text-sm text-text-2">
          Impressora offline: mostrando o que já foi sincronizado. Vídeos ainda não aprovados ficam indisponíveis até ela voltar.
        </div>
      )}

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
          {TABS.map((t) => (
            <button
              key={t.key || 'all'}
              type="button"
              onClick={() => setStatus(t.key)}
              className={cn(
                'shrink-0 rounded-full px-3.5 py-2 text-sm font-semibold transition-colors',
                status === t.key ? 'bg-ink text-paper' : 'text-muted hover:bg-ink/5 hover:text-ink'
              )}
            >
              {t.label}
              <span className="ml-1.5 tabular-nums opacity-60">{t.key ? counts[t.key] ?? 0 : total}</span>
            </button>
          ))}
        </div>
        <div className="relative sm:w-64">
          <FaSearch size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input className="input-base !py-2 !pl-8 text-sm" placeholder="Buscar peça" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {loading && !data ? (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="aspect-[4/5] animate-pulse rounded-card bg-soft" />
          ))}
        </div>
      ) : posts.length ? (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
            {posts.slice(0, limit).map((p) => (
              <PostCard key={p.id} post={p} token={token} />
            ))}
          </div>
          {posts.length > limit && (
            <div className="mt-6 text-center">
              <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
                Mostrar mais ({posts.length - limit})
              </Button>
            </div>
          )}
        </>
      ) : (
        <div className="mt-10 rounded-card border border-dashed border-border px-6 py-14 text-center">
          <p className="font-semibold">{query ? 'Nada encontrado.' : 'Nenhuma peça nesta lista.'}</p>
          <p className="mt-1 text-sm text-muted">
            {status === 'NOVO' ? 'Quando uma impressão com timelapse terminar, ela aparece aqui sozinha.' : 'Mude de aba para ver as outras peças.'}
          </p>
        </div>
      )}

      <CandidatesModal open={candidatesOpen} onClose={() => setCandidatesOpen(false)} />
    </div>
  );
}
