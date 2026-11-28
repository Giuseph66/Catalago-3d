import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { FaCopy, FaFeatherAlt, FaFilm, FaMicrophone, FaCheck, FaMapMarkerAlt } from 'react-icons/fa';
import api from '../../../services/api';
import { Button } from '../../ui/Button';
import { apiError } from '../../../lib/printer';
import { cn } from '../../../lib/utils';

const TAREFAS = [
  { key: 'post', label: 'Post com Claude', icon: FaFeatherAlt, hint: 'Analisa as fotos e o timelapse, escreve título, legenda, hashtags, descrição e diz onde e como postar.' },
  { key: 'edicao', label: 'Editar vídeo', icon: FaFilm, hint: 'Escolhe o melhor trecho, acelera, recorta em 9:16 na peça e segura o final. O vídeo entra nas mídias.' },
  { key: 'narracao', label: 'Narrar', icon: FaMicrophone, hint: 'Edita o vídeo com legendas na tela e escreve o roteiro para você gravar a voz.' },
];

const ETAPAS = ['Preparando imagens', 'Claude analisando', 'Renderizando vídeo', 'Pronto'];

const copy = (text, label) =>
  navigator.clipboard
    .writeText(text || '')
    .then(() => toast.success(label))
    .catch(() => toast.error('Não consegui copiar'));

function Guia({ guia }) {
  if (!guia) return null;
  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed">{guia.resumo}</p>
      <div className="space-y-3">
        {guia.plataformas?.map((p, i) => (
          <details key={i} className="group rounded-xl border border-border p-3" open={i === 0}>
            <summary className="flex cursor-pointer list-none items-start justify-between gap-2">
              <span className="flex items-center gap-2 font-semibold">
                <FaMapMarkerAlt size={11} className="shrink-0 text-filament" />
                {p.nome}
              </span>
              <span className="text-xs text-muted group-open:hidden">ver</span>
            </summary>
            <p className="mt-2 text-xs font-semibold text-filament">{p.melhorHorario}</p>
            <p className="mt-1.5 text-sm text-text-2">{p.formato}</p>
            <p className="mt-1 text-sm text-muted">{p.porque}</p>
            {p.dicas?.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm">
                {p.dicas.map((d, j) => (
                  <li key={j}>{d}</li>
                ))}
              </ul>
            )}
          </details>
        ))}
      </div>
      {guia.passos?.length > 0 && (
        <details className="rounded-xl bg-soft p-3">
          <summary className="cursor-pointer text-sm font-semibold">Passo a passo ({guia.passos.length})</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
            {guia.passos.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

// onApplyTexts({titulo, legenda, descricao, hashtags, preco}) ; onPostChanged() recarrega mídias
// ref.start(tarefa, { apply }) permite disparar de fora (botão "Gerar com Claude" dos textos)
export const ClaudeStudio = forwardRef(function ClaudeStudio({ postId, hasMedia, hasVideo, siteUrl, onApplyTexts, onApplyCover, onPostChanged }, ref) {
  const [job, setJob] = useState(null);
  const [pedido, setPedido] = useState('');
  const [starting, setStarting] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const lastStatus = useRef(null);
  const autoApply = useRef(false);
  const boxRef = useRef(null);

  const load = () =>
    api
      .get(`/market/${postId}/ai`)
      .then((res) => setJob(res.data))
      .catch(() => {});

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId]);

  // Acompanha enquanto roda
  useEffect(() => {
    if (job?.status !== 'running') return undefined;
    const poll = setInterval(load, 3000);
    const tick = setInterval(() => setElapsed(Math.round((Date.now() - Date.parse(job.startedAt)) / 1000)), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.status, job?.startedAt]);

  // Ao terminar: avisa e recarrega o post (o vídeo editado entra nas mídias)
  useEffect(() => {
    if (lastStatus.current === 'running' && job?.status === 'done') {
      toast.success('O Claude terminou');
      if (autoApply.current && job.tarefa === 'post' && job.result) {
        const r0 = job.result;
        onApplyTexts({ titulo: r0.titulo, legenda: r0.legenda, descricao: r0.descricao, hashtags: r0.hashtags, preco: r0.precoSugerido });
      }
      autoApply.current = false;
      if (job.tarefa !== 'post') onPostChanged?.();
    }
    if (lastStatus.current === 'running' && job?.status === 'error') toast.error('O Claude não conseguiu concluir');
    lastStatus.current = job?.status;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.status]);

  const start = async (tarefa, { apply = false } = {}) => {
    setStarting(tarefa);
    autoApply.current = apply;
    try {
      const res = await api.post(`/market/${postId}/ai`, { tarefa, pedido, siteUrl });
      setJob(res.data);
      setElapsed(0);
    } catch (e) {
      toast.error(apiError(e));
    } finally {
      setStarting(null);
    }
  };

  useImperativeHandle(ref, () => ({
    start: (tarefa, opts) => {
      boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return start(tarefa, opts);
    },
    get running() {
      return job?.status === 'running';
    },
  }));

  const running = job?.status === 'running';
  const r = job?.result;

  return (
    <section ref={boxRef} className="scroll-mt-4 overflow-hidden rounded-card border border-border bg-white shadow-card">
      <header className="flex items-center justify-between gap-3 bg-night px-4 py-3 text-on-night sm:px-5">
        <h2 className="!text-[15px] font-semibold !leading-tight text-on-night">Claude</h2>
        <span className="text-xs text-on-night/60">roda no servidor · analisa fotos e quadros do vídeo</span>
      </header>
      <div className="space-y-4 p-4 sm:p-5">
        <textarea
          className="input-base min-h-[72px] resize-y text-sm"
          placeholder="Opcional: diga o que você quer. Ex.: “foco em presente de Natal”, “tom divertido”, “vídeo de 10 segundos”."
          value={pedido}
          onChange={(e) => setPedido(e.target.value)}
          maxLength={1000}
          disabled={running}
        />
        <div className="grid gap-2 sm:grid-cols-3">
          {TAREFAS.map((t) => {
            const needsVideo = t.key !== 'post' && !hasVideo;
            return (
              <button
                key={t.key}
                type="button"
                title={needsVideo ? 'Precisa de um vídeo (timelapse ou enviado)' : t.hint}
                disabled={running || Boolean(starting) || !hasMedia || needsVideo}
                onClick={() => start(t.key)}
                className={cn(
                  'flex items-center justify-center gap-2 rounded-xl border-2 px-3 py-2.5 text-sm font-semibold transition-colors disabled:opacity-35',
                  job?.tarefa === t.key && running ? 'border-filament bg-filament/10' : 'border-ink hover:bg-ink hover:text-paper'
                )}
              >
                <t.icon size={12} className={starting === t.key ? 'animate-pulse' : ''} />
                {t.label}
              </button>
            );
          })}
        </div>
        {!hasMedia && <p className="text-xs text-muted">Anexe fotos ou vídeos para o Claude ter o que analisar.</p>}

        {running && (
          <div className="rounded-xl bg-soft p-4">
            <div className="flex items-center justify-between text-sm font-semibold">
              <span className="flex items-center gap-2">
                <span className="h-2 w-2 animate-pulse rounded-full bg-filament" />
                {job.etapa}…
              </span>
              <span className="tabular-nums text-muted">{elapsed}s</span>
            </div>
            <div className="mt-3 flex gap-1">
              {ETAPAS.filter((e) => job.tarefa !== 'post' || e !== 'Renderizando vídeo').map((e) => (
                <span
                  key={e}
                  className={cn('h-1 flex-1 rounded-full', ETAPAS.indexOf(e) <= ETAPAS.indexOf(job.etapa) ? 'bg-filament' : 'bg-border')}
                />
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">Costuma levar 1 a 2 minutos. Pode sair da página: o resultado fica salvo.</p>
          </div>
        )}

        {job?.status === 'error' && (
          <div className="rounded-xl border border-danger/40 bg-danger-soft p-3 text-sm text-danger">
            <p className="leading-relaxed">{job.error}</p>
            {job.errorCode === 'CLAUDE_AUTH' && (
              <a href="/admin/configuracoes" className="mt-2 inline-block font-semibold underline underline-offset-4">
                Abrir Configurações → Claude
              </a>
            )}
            {job.errorDetail && (
              <details className="mt-2 text-xs opacity-80">
                <summary className="cursor-pointer font-semibold">Detalhes técnicos</summary>
                <pre className="mt-1 whitespace-pre-wrap break-all font-mono">{job.errorDetail}</pre>
              </details>
            )}
          </div>
        )}

        {job?.status === 'done' && r && (
          <div className="space-y-5 border-t border-border pt-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted">
              Último resultado · {TAREFAS.find((t) => t.key === job.tarefa)?.label}
              {job.finishedAt ? ` · ${new Date(job.finishedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
            </div>

            {r.analise && (
              <details className="group rounded-xl bg-soft p-3 text-sm">
                <summary className="cursor-pointer font-semibold">O que o Claude viu</summary>
                <p className="mt-2 whitespace-pre-line leading-relaxed text-text-2">{r.analise}</p>
              </details>
            )}

            {job.tarefa === 'post' && (
              <>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button
                    size="sm"
                    leftIcon={<FaCheck size={11} />}
                    onClick={() => onApplyTexts({ titulo: r.titulo, legenda: r.legenda, descricao: r.descricao, hashtags: r.hashtags, preco: r.precoSugerido })}
                  >
                    Usar textos do Claude
                  </Button>
                  {r.capa > 0 && (
                    <Button size="sm" variant="outline" onClick={() => onApplyCover(r.capa)}>
                      Usar foto {r.capa} como capa
                    </Button>
                  )}
                </div>
                {r.precoSugerido ? (
                  <p className="text-sm">
                    Preço sugerido: <strong>{Number(r.precoSugerido).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</strong>{' '}
                    <span className="text-muted">(entra no campo de preço ao usar os textos)</span>
                  </p>
                ) : null}
                <div>
                  <div className="mb-2 text-sm font-semibold">Onde e como postar</div>
                  <Guia guia={r.guia} />
                </div>
              </>
            )}

            {job.tarefa !== 'post' && (
              <>
                {job.output?.url && (
                  <video src={job.output.url} controls playsInline preload="metadata" className="mx-auto max-h-[70vh] w-full rounded-xl bg-night object-contain" />
                )}
                <p className="text-xs text-muted">
                  {job.output ? `${job.output.format} · ${Math.round(job.output.duration)} s · já está nas mídias do post` : ''}
                </p>
                {r.explicacao && <p className="text-sm text-text-2">{r.explicacao}</p>}
                {r.roteiro && (
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-sm font-semibold">Roteiro para narrar</span>
                      <button type="button" onClick={() => copy(r.roteiro, 'Roteiro copiado')} className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink">
                        <FaCopy size={10} /> Copiar
                      </button>
                    </div>
                    <p className="whitespace-pre-line rounded-xl bg-soft p-3 text-sm leading-relaxed">{r.roteiro}</p>
                    <p className="mt-1.5 text-xs text-muted">
                      Grave a voz no Instagram/TikTok por cima do vídeo (as legendas já estão no vídeo, no mesmo ritmo).
                    </p>
                  </div>
                )}
                {r.musica && (
                  <p className="text-sm">
                    <span className="font-semibold">Música:</span> <span className="text-text-2">{r.musica}</span>
                  </p>
                )}
              </>
            )}
            {job.cost || job.model ? (
              <p className="text-right text-[11px] text-muted">
                {job.model ? `modelo ${job.model}` : ''}
                {job.model && job.cost ? ' · ' : ''}
                {job.cost ? `custo US$ ${job.cost.toFixed(3)}` : ''}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
});
