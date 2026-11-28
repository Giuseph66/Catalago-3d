import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import {
  FaPause,
  FaPlay,
  FaStop,
  FaPowerOff,
  FaHome,
  FaLightbulb,
  FaSnowflake,
  FaTerminal,
  FaSearch,
  FaSyncAlt,
  FaCube,
  FaVideo,
  FaColumns,
  FaThermometerHalf,
  FaFan,
  FaTachometerAlt,
} from 'react-icons/fa';
import api from '../../services/api';
import { Button } from '../../components/ui/Button';
import { Switch } from '../../components/ui/Switch';
import { CameraFeed } from '../../components/admin/printer/CameraFeed';
// three.js só carrega quando a simulação é aberta
const PrintSimulation = lazy(() =>
  import('../../components/admin/printer/PrintSimulation').then((m) => ({ default: m.PrintSimulation }))
);
import { ConfirmDialog } from '../../components/admin/printer/ConfirmDialog';
import { StartPrintDialog } from '../../components/admin/printer/StartPrintDialog';
import {
  EXTRUDERS,
  HEATER_LABELS,
  STATE_LABELS,
  STATE_TONES,
  apiError,
  formatDuration,
  mediaUrl,
  objectLabel,
  prettyJobName,
  rgbaToHex,
  useMediaToken,
} from '../../lib/printer';
import { cn } from '../../lib/utils';

const POLL_MS = 1000;
const ACTIVE = ['printing', 'paused'];

function Panel({ title, icon: Icon, action, children, className, bodyClassName }) {
  return (
    <section className={cn('rounded-card border border-border bg-white shadow-card', className)}>
      {title && (
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <h2 className="flex items-center gap-2 !text-[15px] font-semibold !leading-tight">
            {Icon && <Icon size={13} className="text-muted" />}
            {title}
          </h2>
          {action}
        </header>
      )}
      <div className={cn('p-4 sm:p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

function StateChip({ state, online }) {
  const key = online ? state || 'standby' : 'offline';
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold', STATE_TONES[key])}>
      {key === 'printing' && <span className="h-2 w-2 animate-pulse rounded-full bg-white" />}
      {online ? STATE_LABELS[state] || state || '—' : 'Offline'}
    </span>
  );
}

// ---------- Temperaturas ----------

function HeaterTile({ name, heater, active, onSet, disabled }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  if (!heater) return null;
  const heating = heater.target > 0;
  const submit = (e) => {
    e.preventDefault();
    onSet(name, Number(value)).then(() => setEditing(false)).catch(() => {});
  };
  return (
    <div className={cn('rounded-xl border p-3', active ? 'border-filament bg-filament/5' : 'border-border')}>
      <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-muted">
        <span>{HEATER_LABELS[name]}</span>
        {active && <span className="rounded-full bg-filament px-1.5 py-0.5 text-[10px] text-white">em uso</span>}
      </div>
      <div className="mt-1 font-display text-3xl font-black tabular-nums leading-none">
        {Math.round(heater.temperature)}°
      </div>
      {editing ? (
        <form onSubmit={submit} className="mt-2 flex gap-1">
          <input
            type="number"
            inputMode="numeric"
            className="input-base !px-2 !py-1 text-sm"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
            min={0}
            max={name === 'heater_bed' ? 110 : 300}
          />
          <button type="submit" className="rounded-lg bg-ink px-2 text-xs font-semibold text-paper">OK</button>
        </form>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setValue(String(Math.round(heater.target)));
            setEditing(true);
          }}
          className={cn('mt-1 text-sm tabular-nums hover:underline disabled:no-underline', heating ? 'text-filament' : 'text-muted')}
          title="Definir alvo"
        >
          alvo {Math.round(heater.target)}°
        </button>
      )}
    </div>
  );
}

// ---------- Slots de filamento ----------

function FilamentSlots({ status }) {
  const task = status?.print_task_config;
  const feed = { ...(status?.['filament_feed left'] || {}), ...(status?.['filament_feed right'] || {}) };
  const detect = status?.filament_detect?.info || [];
  const activeExtruder = status?.toolhead?.extruder;
  const printing = ACTIVE.includes(status?.print_stats?.state);
  return (
    <div className="grid grid-cols-2 gap-3">
      {[0, 1, 2, 3].map((i) => {
        const channel = feed[`extruder${i}`];
        const exists = task?.filament_exist?.[i];
        const type = task?.filament_type?.[i];
        const vendor = task?.filament_vendor?.[i];
        const sub = task?.filament_sub_type?.[i];
        const color = rgbaToHex(task?.filament_color_rgba?.[i]);
        const tag = detect[i];
        const hasTag = Boolean(tag?.CARD_UID);
        const used = Boolean(printing && task?.extruders_used?.[i]);
        const active = printing && activeExtruder === EXTRUDERS[i];
        const loaded = channel?.filament_detected;
        const error = channel && channel.channel_error && channel.channel_error !== 'ok';
        return (
          <div key={i} className={cn('rounded-xl border p-3', active ? 'border-filament' : 'border-border')}>
            <div className="flex items-start gap-3">
              <span
                className={cn('mt-0.5 h-9 w-9 shrink-0 rounded-full border-4 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.15)]', !exists && 'opacity-30')}
                style={{ background: exists ? color : 'repeating-linear-gradient(45deg,#ccc 0 4px,#eee 4px 8px)' }}
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted">T{i + 1}</div>
                <div className="truncate font-semibold">{exists && type !== 'NONE' ? `${type}${sub ? ` ${sub}` : ''}` : 'Vazio'}</div>
                <div className="truncate text-xs text-muted">{exists && vendor !== 'NONE' ? vendor : '—'}</div>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1 text-[11px] font-semibold">
              {active && <span className="rounded-full bg-filament px-2 py-0.5 text-white">imprimindo</span>}
              {used && !active && <span className="rounded-full bg-ink/10 px-2 py-0.5">usada no job</span>}
              {loaded === false && <span className="rounded-full bg-warning-soft px-2 py-0.5 text-ink">sem filamento</span>}
              {hasTag && <span className="rounded-full bg-info-soft px-2 py-0.5 text-info">NFC</span>}
              {error && <span className="rounded-full bg-danger-soft px-2 py-0.5 text-danger">{channel.channel_error}</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------- Arquivos ----------

function FilesPanel({ token, busy, onPrint, onPreview, previewFile }) {
  const [files, setFiles] = useState(null);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(12);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    api
      .get('/printer/files')
      .then((res) => setFiles(res.data))
      .catch((e) => toast.error(apiError(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  const filtered = useMemo(
    () => (files || []).filter((f) => f.path.toLowerCase().includes(query.toLowerCase())),
    [files, query]
  );

  return (
    <Panel
      title="Arquivos na impressora"
      icon={FaCube}
      action={
        <button type="button" onClick={load} className="rounded-full p-2 text-muted hover:bg-ink/5" aria-label="Atualizar">
          <FaSyncAlt size={12} className={loading ? 'animate-spin' : ''} />
        </button>
      }
      bodyClassName="p-0 sm:p-0"
    >
      <div className="border-b border-border p-3">
        <div className="relative">
          <FaSearch size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input className="input-base !py-2 !pl-8 text-sm" placeholder="Buscar arquivo" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>
      <ul className="divide-y divide-border">
        {filtered.slice(0, limit).map((f) => (
          <li key={f.path} className={cn('flex items-center gap-3 px-3 py-2.5', previewFile === f.path && 'bg-filament/5')}>
            <img
              src={token ? mediaUrl('/printer/thumb', token, { file: f.path, size: 96 }) : undefined}
              alt=""
              loading="lazy"
              className="h-11 w-11 shrink-0 rounded-lg bg-soft object-contain"
              onError={(e) => {
                e.currentTarget.style.visibility = 'hidden';
              }}
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold" title={f.path}>{prettyJobName(f.path)}</div>
              <div className="truncate text-xs text-muted">
                {new Date(f.modified * 1000).toLocaleDateString('pt-BR')} · {(f.size / 1e6).toFixed(1)} MB
              </div>
            </div>
            <button type="button" onClick={() => onPreview(f.path)} className="rounded-full px-2.5 py-1.5 text-xs font-semibold text-muted hover:bg-ink/5 hover:text-ink">
              3D
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onPrint(f.path)}
              className="rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-paper disabled:opacity-30"
            >
              Imprimir
            </button>
          </li>
        ))}
      </ul>
      {filtered.length > limit && (
        <button type="button" onClick={() => setLimit((l) => l + 20)} className="w-full border-t border-border py-3 text-sm font-semibold text-muted hover:text-ink">
          Mostrar mais ({filtered.length - limit})
        </button>
      )}
      {files && !filtered.length && <p className="p-4 text-sm text-muted">Nenhum arquivo.</p>}
    </Panel>
  );
}

// ---------- Histórico ----------

const HISTORY_TONES = {
  completed: 'bg-success-soft text-success',
  cancelled: 'bg-ink/10 text-muted',
  in_progress: 'bg-filament/15 text-filament',
  error: 'bg-danger-soft text-danger',
  klippy_shutdown: 'bg-danger-soft text-danger',
  interrupted: 'bg-warning-soft text-ink',
};
const HISTORY_LABELS = {
  completed: 'concluída',
  cancelled: 'cancelada',
  in_progress: 'em andamento',
  error: 'erro',
  klippy_shutdown: 'desligou',
  interrupted: 'interrompida',
};

function HistoryPanel({ token, refreshKey }) {
  const [jobs, setJobs] = useState(null);
  useEffect(() => {
    api
      .get('/printer/history', { params: { limit: 12 } })
      .then((res) => setJobs(res.data.jobs))
      .catch(() => setJobs([]));
  }, [refreshKey]);

  return (
    <Panel title="Últimas impressões" bodyClassName="p-0 sm:p-0">
      <ul className="divide-y divide-border">
        {(jobs || []).map((j) => (
          <li key={j.job_id} className="flex items-center gap-3 px-3 py-2.5">
            <img
              src={token && j.exists !== false ? mediaUrl('/printer/thumb', token, { file: j.filename, size: 96 }) : undefined}
              alt=""
              loading="lazy"
              className="h-10 w-10 shrink-0 rounded-lg bg-soft object-contain"
              onError={(e) => {
                e.currentTarget.style.visibility = 'hidden';
              }}
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold">{prettyJobName(j.filename)}</div>
              <div className="text-xs text-muted">
                {new Date(j.start_time * 1000).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                {' · '}
                {formatDuration(j.print_duration)}
              </div>
            </div>
            <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold', HISTORY_TONES[j.status] || 'bg-ink/10')}>
              {HISTORY_LABELS[j.status] || j.status}
            </span>
          </li>
        ))}
      </ul>
      {jobs && !jobs.length && <p className="p-4 text-sm text-muted">Sem histórico.</p>}
    </Panel>
  );
}

// ---------- Console ----------

function ConsolePanel({ onSend, disabled }) {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState([]);
  const [cmd, setCmd] = useState('');
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    const load = () =>
      api
        .get('/printer/console', { params: { count: 60 } })
        .then((res) => alive && setLines(res.data))
        .catch(() => {});
    load();
    const id = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [open]);

  useEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [lines]);

  const submit = (e) => {
    e.preventDefault();
    if (!cmd.trim()) return;
    onSend(cmd.trim()).then(() => setCmd('')).catch(() => {});
  };

  return (
    <Panel
      title="Console G-code"
      icon={FaTerminal}
      action={
        <button type="button" onClick={() => setOpen((o) => !o)} className="text-sm font-semibold text-muted hover:text-ink">
          {open ? 'Fechar' : 'Abrir'}
        </button>
      }
      bodyClassName={open ? 'p-0 sm:p-0' : 'hidden'}
    >
      {open && (
        <>
          <div ref={boxRef} className="h-56 overflow-y-auto bg-night p-3 font-mono text-[12px] leading-relaxed text-on-night/80">
            {lines.map((l, i) => (
              <div key={i} className={cn('whitespace-pre-wrap break-all', l.type === 'command' && 'text-filament')}>
                {l.type === 'command' ? '> ' : ''}
                {l.message}
              </div>
            ))}
          </div>
          <form onSubmit={submit} className="flex gap-2 p-3">
            <input
              className="input-base !py-2 font-mono text-sm"
              placeholder="Ex.: M115"
              value={cmd}
              onChange={(e) => setCmd(e.target.value)}
              disabled={disabled}
              autoCapitalize="characters"
              autoComplete="off"
            />
            <Button type="submit" size="sm" disabled={disabled || !cmd.trim()}>Enviar</Button>
          </form>
          <p className="px-3 pb-3 text-xs text-muted">Comandos vão direto para a máquina. Use com cuidado durante uma impressão.</p>
        </>
      )}
    </Panel>
  );
}

// ---------- Página ----------

export default function Printer() {
  const token = useMediaToken();
  const [snap, setSnap] = useState(null);
  const [info, setInfo] = useState(null);
  const [meta, setMeta] = useState(null);
  const [view, setView] = useState('camera');
  const [previewFile, setPreviewFile] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [speed, setSpeed] = useState(null);
  const [startFile, setStartFile] = useState(null);
  const lastState = useRef(null);

  // Estado ao vivo
  useEffect(() => {
    let alive = true;
    let timer;
    const tick = async () => {
      if (!document.hidden) {
        try {
          const res = await api.get('/printer/status');
          if (alive) setSnap(res.data);
        } catch {
          if (alive) setSnap((s) => (s ? { ...s, online: false } : { online: false }));
        }
      }
      if (alive) timer = setTimeout(tick, POLL_MS);
    };
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    api.get('/printer/info').then((res) => setInfo(res.data)).catch(() => {});
  }, []);

  const st = snap?.status;
  const ps = st?.print_stats;
  const state = ps?.state;
  const online = Boolean(snap?.online);
  const active = ACTIVE.includes(state);
  const filename = ps?.filename || null;

  // Avisa e atualiza histórico quando o estado muda
  useEffect(() => {
    if (!state) return;
    if (lastState.current && lastState.current !== state) {
      setHistoryKey((k) => k + 1);
      if (state === 'complete') toast.success('Impressão concluída!');
      if (state === 'error') toast.error('A impressora reportou erro');
    }
    lastState.current = state;
  }, [state]);

  // Metadados do arquivo atual (estimativa, camadas, byte inicial/final)
  useEffect(() => {
    setMeta(null);
    if (!filename) return;
    api.get('/printer/files/metadata', { params: { filename } }).then((res) => setMeta(res.data)).catch(() => {});
  }, [filename]);

  const vsd = st?.virtual_sdcard;
  const progress = useMemo(() => {
    if (!vsd) return 0;
    if (meta?.gcode_start_byte && meta?.gcode_end_byte && vsd.file_position) {
      const p = (vsd.file_position - meta.gcode_start_byte) / (meta.gcode_end_byte - meta.gcode_start_byte);
      return Math.min(1, Math.max(0, p));
    }
    return vsd.progress || 0;
  }, [vsd, meta]);

  const elapsed = ps?.print_duration || 0;
  const remaining = active
    ? progress > 0.03
      ? elapsed / progress - elapsed
      : meta?.estimated_time
        ? meta.estimated_time - elapsed
        : null
    : null;
  const finishAt = remaining ? new Date(Date.now() + remaining * 1000) : null;

  const run = useCallback(
    async (action, params = {}, successMsg = 'Comando enviado') => {
      try {
        const res = await api.post('/printer/action', { action, ...params });
        toast.success(res.data.dryRun ? `${successMsg} (simulado: U1_DRY_RUN)` : successMsg);
        return res.data;
      } catch (error) {
        toast.error(apiError(error));
        throw error;
      }
    },
    []
  );

  const ask = (opts) => setConfirm(opts);

  // Peças da mesa (exige gcode fatiado com "Excluir objetos" no Orca)
  const eo = st?.exclude_object;
  const plateObjects = active ? eo?.objects || [] : [];
  const excludedObjects = eo?.excluded_objects || [];
  const remainingObjects = plateObjects.filter((o) => !excludedObjects.includes(o.name));

  const askExclude = (name) => {
    if (excludedObjects.includes(name)) {
      toast(`${objectLabel(name)} já foi pulada`);
      return;
    }
    if (remainingObjects.length <= 1) {
      toast.error('É a última peça da mesa: use "Cancelar impressão"');
      return;
    }
    const index = plateObjects.findIndex((o) => o.name === name);
    ask({
      title: 'Pular esta peça?',
      description: (
        <>
          <strong>
            Peça {index + 1} · {objectLabel(name)}
          </strong>{' '}
          deixa de ser impressa a partir da próxima camada. As outras {remainingObjects.length - 1} continuam normalmente. Não dá para
          desfazer.
        </>
      ),
      confirmLabel: 'Pular peça',
      onConfirm: () => run('exclude', { name, confirm: true }, 'Peça cancelada'),
    });
  };

  const setTemp = (heater, target) => run('temperature', { heater, target }, `${HEATER_LABELS[heater]} → ${target}°`);

  const ledOn = (st?.['led cavity_led']?.color_data?.[0] || []).some((v) => v > 0);
  const fanPct = Math.round((st?.fan?.speed || 0) * 100);
  const speedPct = Math.round((st?.gcode_move?.speed_factor || 1) * 100);
  const flowPct = Math.round((st?.gcode_move?.extrude_factor || 1) * 100);

  const simFile = previewFile && !active ? previewFile : filename || previewFile;
  const simLive = active && simFile === filename;

  const viewerTabs = [
    { key: 'camera', label: 'Câmera', icon: FaVideo },
    { key: 'sim', label: 'Simulação 3D', icon: FaCube },
    { key: 'both', label: 'Lado a lado', icon: FaColumns, desktopOnly: true },
  ];

  return (
    <div>
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-[3px] border-ink pb-4">
        <div className="min-w-0">
          <h1>Impressora</h1>
          <p className="mt-2 font-serif text-lg text-ink/60">
            Snapmaker U1{info?.host ? ` · ${info.host}` : ''}
            {info?.product?.firmware_version ? ` · firmware ${info.product.firmware_version}` : ''}
          </p>
        </div>
        <StateChip state={state} online={online} />
      </div>

      {snap?.dryRun && (
        <div className="mt-4 rounded-card border border-warning bg-warning-soft px-4 py-3 text-sm text-ink">
          Modo simulação (<code>U1_DRY_RUN=true</code>): os comandos são registrados no servidor, mas não chegam à máquina.
        </div>
      )}
      {snap && !online && (
        <div className="mt-4 rounded-card border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">
          Sem contato com a impressora{snap.error ? `: ${snap.error}` : ''}. Verifique se ela está ligada e na mesma rede do servidor.
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        {/* Coluna principal */}
        <div className="min-w-0 space-y-6">
          <section className="overflow-hidden rounded-card border border-border bg-white shadow-card">
            <div className="flex items-center gap-1 border-b border-border p-2">
              {viewerTabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setView(t.key)}
                  className={cn(
                    'items-center gap-2 rounded-full px-3.5 py-2 text-sm font-semibold transition-colors',
                    t.desktopOnly ? 'hidden xl:inline-flex' : 'inline-flex',
                    view === t.key ? 'bg-ink text-paper' : 'text-muted hover:bg-ink/5 hover:text-ink'
                  )}
                >
                  <t.icon size={12} />
                  {t.label}
                </button>
              ))}
              {previewFile && !active && (
                <button type="button" onClick={() => setPreviewFile(null)} className="ml-auto truncate px-2 text-xs text-muted hover:text-ink">
                  limpar prévia
                </button>
              )}
            </div>
            <div className={cn(view === 'both' && 'grid gap-px bg-border xl:grid-cols-2')}>
              {(view === 'camera' || view === 'both') && <CameraFeed />}
              {(view === 'sim' || view === 'both') && (
                <Suspense fallback={<div className="aspect-video w-full animate-pulse bg-[#14161a]" />}>
                  <PrintSimulation
                    filename={simFile}
                    filePosition={vsd?.file_position}
                    position={st?.gcode_move?.gcode_position}
                    live={simLive}
                    objects={plateObjects}
                    excluded={excludedObjects}
                    currentObject={eo?.current_object}
                    onSkipObject={(name) => run('exclude', { name, confirm: true }, 'Peça pulada')}
                  />
                </Suspense>
              )}
            </div>
          </section>

          {/* Job atual */}
          <Panel>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
              {filename && token && (
                <img
                  src={mediaUrl('/printer/thumb', token, { file: filename, size: 300 })}
                  alt=""
                  className="h-28 w-28 shrink-0 self-center rounded-xl bg-soft object-contain sm:self-start"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold uppercase tracking-wide text-muted">
                  {active ? 'Imprimindo agora' : state === 'complete' ? 'Última impressão' : 'Nenhum job ativo'}
                </div>
                <div className="mt-0.5 truncate text-xl font-semibold" title={filename || ''}>
                  {filename ? prettyJobName(filename) : 'Impressora livre'}
                </div>
                {filename && (
                  <>
                    <div className="mt-3 flex items-end justify-between gap-3">
                      <span className="font-display text-5xl font-black tabular-nums leading-none">{Math.floor(progress * 100)}%</span>
                      <span className="text-right text-sm text-muted">
                        camada {ps?.info?.current_layer ?? '—'}/{ps?.info?.total_layer ?? meta?.layer_count ?? '—'}
                      </span>
                    </div>
                    <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-soft">
                      <div
                        className={cn('h-full rounded-full transition-[width] duration-700', state === 'paused' ? 'bg-warning' : 'bg-filament')}
                        style={{ width: `${progress * 100}%` }}
                      />
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4">
                      <div>
                        <dt className="text-muted">Decorrido</dt>
                        <dd className="font-semibold tabular-nums">{formatDuration(elapsed)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted">Restante</dt>
                        <dd className="font-semibold tabular-nums">{remaining ? formatDuration(remaining) : '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-muted">Termina</dt>
                        <dd className="font-semibold tabular-nums">
                          {finishAt ? finishAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted">Filamento</dt>
                        <dd className="font-semibold tabular-nums">{((ps?.filament_used || 0) / 1000).toFixed(1)} m</dd>
                      </div>
                    </dl>
                  </>
                )}
                {ps?.message && <p className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-sm">{ps.message}</p>}
              </div>
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              {state === 'paused' ? (
                <Button size="sm" leftIcon={<FaPlay size={11} />} disabled={!online} onClick={() => run('resume', {}, 'Retomando impressão')}>
                  Retomar
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<FaPause size={11} />}
                  disabled={!online || state !== 'printing'}
                  onClick={() =>
                    ask({
                      title: 'Pausar impressão?',
                      description: 'A U1 recolhe o filamento e afasta o bico da peça. Você pode retomar depois.',
                      confirmLabel: 'Pausar',
                      tone: 'primary',
                      onConfirm: () => run('pause', {}, 'Pausando impressão'),
                    })
                  }
                >
                  Pausar
                </Button>
              )}
              <Button
                size="sm"
                variant="danger"
                leftIcon={<FaStop size={11} />}
                disabled={!online || !active}
                onClick={() =>
                  ask({
                    title: 'Cancelar impressão?',
                    description: (
                      <>
                        <strong>{prettyJobName(filename)}</strong> será interrompida e não dá para retomar. A máquina sobe o bico, desliga
                        os aquecedores e encerra o job.
                      </>
                    ),
                    confirmLabel: 'Cancelar impressão',
                    typeToConfirm: 'CANCELAR',
                    onConfirm: () => run('cancel', { confirm: true }, 'Impressão cancelada'),
                  })
                }
              >
                Cancelar
              </Button>
            </div>
          </Panel>

          {plateObjects.length > 0 && (
            <Panel title={`Peças na mesa (${remainingObjects.length}/${plateObjects.length})`} icon={FaCube} bodyClassName="p-0 sm:p-0">
              <ul className="divide-y divide-border">
                {plateObjects.map((o, i) => {
                  const isExcluded = excludedObjects.includes(o.name);
                  const isCurrent = eo?.current_object === o.name;
                  return (
                    <li key={o.name} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                      <span
                        className={cn(
                          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                          isExcluded ? 'bg-danger-soft text-danger' : isCurrent ? 'bg-filament text-white' : 'bg-soft text-ink'
                        )}
                      >
                        {i + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className={cn('truncate text-sm font-semibold', isExcluded && 'text-muted line-through')} title={o.name}>
                          {objectLabel(o.name)}
                        </div>
                        <div className="text-xs text-muted">{isExcluded ? 'pulada' : isCurrent ? 'imprimindo agora' : 'na mesa'}</div>
                      </div>
                      {!isExcluded && (
                        <button
                          type="button"
                          disabled={!online || remainingObjects.length <= 1}
                          onClick={() => askExclude(o.name)}
                          title={remainingObjects.length <= 1 ? 'Última peça: use Cancelar impressão' : undefined}
                          className="shrink-0 rounded-full border border-danger/40 px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger hover:text-white disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-danger"
                        >
                          Pular peça
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              {plateObjects.length > 1 && (
                <p className="border-t border-border px-4 py-2.5 text-xs text-muted sm:px-5">
                  Na Simulação 3D, use “Pular peças” para escolher a peça tocando nela (funciona em tela cheia). Peças puladas ficam em vermelho.
                </p>
              )}
            </Panel>
          )}

          {/* Temperaturas */}
          <Panel
            title="Temperaturas"
            icon={FaThermometerHalf}
            action={
              st?.['temperature_sensor cavity'] && (
                <span className="text-sm text-muted">
                  Câmara <strong className="text-ink tabular-nums">{Math.round(st['temperature_sensor cavity'].temperature)}°</strong>
                </span>
              )
            }
          >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {['heater_bed', ...EXTRUDERS].map((name) => (
                <HeaterTile
                  key={name}
                  name={name}
                  heater={st?.[name]}
                  active={active && st?.toolhead?.extruder === name}
                  disabled={!online}
                  onSet={setTemp}
                />
              ))}
            </div>
          </Panel>

          <FilesPanel
            token={token}
            busy={!online || active}
            previewFile={previewFile}
            onPreview={(f) => {
              setPreviewFile(f);
              setView('sim');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onPrint={setStartFile}
          />
        </div>

        {/* Lateral */}
        <div className="min-w-0 space-y-6">
          <Panel title="Filamentos">
            <FilamentSlots status={st} />
          </Panel>

          <Panel title="Controles" icon={FaTachometerAlt}>
            <div className="space-y-5">
              <Switch
                checked={ledOn}
                disabled={!online}
                onChange={(on) => run('led', { on }, on ? 'Luz ligada' : 'Luz desligada')}
                label={
                  <span className="inline-flex items-center gap-2">
                    <FaLightbulb size={12} className="text-muted" /> Luz interna
                  </span>
                }
              />

              <div>
                <div className="flex items-center justify-between text-sm">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <FaFan size={12} className="text-muted" /> Ventoinha da peça
                  </span>
                  <span className="tabular-nums text-muted">{fanPct}%</span>
                </div>
                <div className="mt-2 grid grid-cols-4 gap-1.5">
                  {[0, 50, 80, 100].map((p) => (
                    <button
                      key={p}
                      type="button"
                      disabled={!online}
                      onClick={() => run('fan', { percent: p }, `Ventoinha ${p}%`)}
                      className={cn('rounded-lg border py-1.5 text-sm font-semibold disabled:opacity-40', fanPct === p ? 'border-ink bg-ink text-paper' : 'border-border hover:bg-ink/5')}
                    >
                      {p}%
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">Velocidade</span>
                  <span className="tabular-nums text-muted">
                    {speed ?? speedPct}% · fluxo {flowPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={200}
                  step={5}
                  disabled={!online || !active}
                  value={speed ?? speedPct}
                  onChange={(e) => setSpeed(Number(e.target.value))}
                  onPointerUp={() => speed !== null && run('speed', { percent: speed }, `Velocidade ${speed}%`).finally(() => setSpeed(null))}
                  onKeyUp={() => speed !== null && run('speed', { percent: speed }, `Velocidade ${speed}%`).finally(() => setSpeed(null))}
                  className="mt-2 w-full accent-[#ff5a1f] disabled:opacity-40"
                  aria-label="Velocidade"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Button size="sm" variant="outline" leftIcon={<FaHome size={12} />} disabled={!online || active} onClick={() => run('home', {}, 'Voltando à origem')}>
                  Home
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<FaSnowflake size={12} />}
                  disabled={!online || active}
                  onClick={() =>
                    ask({
                      title: 'Desligar aquecedores?',
                      description: 'Zera o alvo da mesa e dos quatro bicos.',
                      confirmLabel: 'Desligar',
                      tone: 'primary',
                      onConfirm: () => run('cooldown', { confirm: true }, 'Aquecedores desligados'),
                    })
                  }
                >
                  Esfriar
                </Button>
              </div>

              <button
                type="button"
                onClick={() =>
                  ask({
                    title: 'Parada de emergência',
                    description: (
                      <>
                        Corta motores e aquecedores na hora (M112). A impressão em andamento é perdida e a U1 pode precisar ser{' '}
                        <strong>desligada e religada</strong> para voltar. Use só em caso de risco.
                      </>
                    ),
                    confirmLabel: 'Parar agora',
                    typeToConfirm: 'PARAR',
                    onConfirm: (typed) => run('estop', { confirm: typed }, 'Parada de emergência enviada'),
                  })
                }
                className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-danger py-3 font-semibold text-danger hover:bg-danger hover:text-white"
              >
                <FaPowerOff size={13} /> Parada de emergência
              </button>
            </div>
          </Panel>

          <HistoryPanel token={token} refreshKey={historyKey} />

          <ConsolePanel disabled={!online} onSend={(script) => run('console', { script, confirm: true }, `Enviado: ${script}`)} />

          <Panel title="Sistema">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <div>
                <dt className="text-muted">Modelo</dt>
                <dd className="font-semibold">{info?.product?.machine_type || '—'}</dd>
              </div>
              <div>
                <dt className="text-muted">Firmware</dt>
                <dd className="font-semibold">{info?.product?.firmware_version || '—'}</dd>
              </div>
              <div>
                <dt className="text-muted">CPU</dt>
                <dd className="font-semibold tabular-nums">
                  {snap?.proc?.cpuTemp ? `${Math.round(snap.proc.cpuTemp)}°` : '—'}
                  {snap?.proc?.cpuUsage != null ? ` · ${Math.round(snap.proc.cpuUsage)}%` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Memória livre</dt>
                <dd className="font-semibold tabular-nums">
                  {snap?.proc?.memory ? `${Math.round(snap.proc.memory.available / 1024)} MB` : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Impressões</dt>
                <dd className="font-semibold tabular-nums">{info?.totals ? Math.round(info.totals.total_jobs) : '—'}</dd>
              </div>
              <div>
                <dt className="text-muted">Horas imprimindo</dt>
                <dd className="font-semibold tabular-nums">{info?.totals ? Math.round(info.totals.total_print_time / 3600) : '—'} h</dd>
              </div>
              <div>
                <dt className="text-muted">Filamento total</dt>
                <dd className="font-semibold tabular-nums">{info?.totals ? `${(info.totals.total_filament_used / 1e6).toFixed(1)} km` : '—'}</dd>
              </div>
              <div>
                <dt className="text-muted">Detecção de falhas</dt>
                <dd className="font-semibold">{st?.defect_detection?.main_enable ? 'Ligada' : 'Desligada'}</dd>
              </div>
            </dl>
            <p className="mt-4 text-xs text-muted">
              Timelapse nesta impressão:{' '}
              <strong>{st?.print_task_config?.time_lapse_camera ? 'ligado' : 'desligado'}</strong>. Sem ele, a peça não aparece no Market.
            </p>
          </Panel>
        </div>
      </div>

      <ConfirmDialog open={Boolean(confirm)} {...(confirm || {})} onClose={() => setConfirm(null)} />
      <StartPrintDialog
        filename={startFile}
        status={st}
        token={token}
        onClose={() => setStartFile(null)}
        onStart={(params) => run('start', params, 'Impressão iniciada')}
      />
    </div>
  );
}
