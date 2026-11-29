import { useEffect, useMemo, useState } from 'react';
import { Modal } from '../../ui/Modal';
import { Button } from '../../ui/Button';
import { Switch } from '../../ui/Switch';
import api from '../../../services/api';
import { apiError, formatDuration, mediaUrl, prettyJobName, rgbaToHex } from '../../../lib/printer';
import { FaArrowRight, FaCheck } from 'react-icons/fa';
import { cn } from '../../../lib/utils';

const hexToRgb = (hex) => {
  const n = parseInt(String(hex).replace('#', '').slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const colorDistance = (a, b) => {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  return (r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2;
};

// Nome aproximado da cor em português, para a tela ficar legível sem depender do hex
function colorName(hex) {
  if (!/^#?[0-9a-f]{6}/i.test(String(hex || ''))) return 'sem cor';
  const [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l < 0.13) return 'preto';
  // d pequeno = quase sem cor (a saturação HSL infla perto do branco: #F2F0EC daria "amarelo")
  if (s < 0.15 || d < 0.08) return l > 0.85 ? 'branco' : l > 0.6 ? 'cinza-claro' : l > 0.3 ? 'cinza' : 'cinza-escuro';
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h < 15 || h >= 345) return l > 0.7 ? 'rosa' : l < 0.3 ? 'vinho' : 'vermelho';
  if (h < 40) return l < 0.35 ? 'marrom' : l > 0.75 ? 'bege' : 'laranja';
  if (h < 70) return s < 0.7 && l < 0.6 ? 'dourado' : 'amarelo';
  if (h < 165) return 'verde';
  if (h < 200) return 'azul-claro';
  if (h < 255) return 'azul';
  if (h < 290) return l > 0.6 ? 'lilás' : 'roxo';
  if (h < 320) return l > 0.55 ? 'lilás' : 'roxo';
  return l > 0.6 ? 'rosa' : 'magenta';
}

// Quão perto a cor da cabeça está da cor do arquivo
function colorMatch(a, b) {
  if (!a || !b) return null;
  const dist = Math.sqrt(colorDistance(a, b));
  if (dist < 35) return 'igual';
  if (dist < 120) return 'parecida';
  return 'diferente';
}

function Dot({ color, size = 20, className }) {
  return (
    <span
      className={cn('block shrink-0 rounded-full shadow-[0_0_0_1px_rgba(127,127,127,0.45)]', className)}
      style={{ width: size, height: size, background: color || 'transparent' }}
    />
  );
}

const MATCH_BADGE = {
  igual: { cls: 'bg-success-soft text-success', text: 'Mesma cor' },
  parecida: { cls: 'bg-info-soft text-info', text: 'Cor parecida' },
  diferente: {
    cls: 'bg-warning-soft text-ink',
    text: 'Cor diferente da do arquivo',
  },
};

// Um cartão por cor do arquivo: "cor do arquivo → cabeça que vai imprimir" + troca de cabeça
function ToolRow({ tool, multi, slots, tools, heads, onChoose }) {
  const h = heads[tool.index];
  const chosen = h !== null && h !== undefined ? slots[h] : null;
  const typeMismatch = chosen && tool.type && chosen.type && chosen.type !== tool.type;
  const match = chosen ? colorMatch(tool.color, chosen.color) : null;
  const [open, setOpen] = useState(false);
  const showPicker = open || !chosen;
  return (
    <div className="rounded-2xl border border-border p-3.5">
      <div className="flex items-center gap-2 sm:gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
          <Dot color={tool.color || '#999'} size={30} />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">{multi ? `Arquivo · cor ${tool.index + 1}` : 'No arquivo'}</div>
            <div className="font-semibold leading-tight first-letter:uppercase">{colorName(tool.color)}</div>
            <div className="truncate text-xs text-muted">
              {tool.type || '—'}
              {multi && tool.weight > 0 ? ` · ${tool.weight < 1 ? '<1' : Math.round(tool.weight)} g` : ''}
            </div>
          </div>
        </div>

        <FaArrowRight className="shrink-0 text-muted" />

        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {chosen ? <Dot color={chosen.color} size={30} /> : <span className="block h-[30px] w-[30px] shrink-0 rounded-full border-2 border-dashed border-border" />}
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Imprime com</div>
            <div className="font-semibold leading-tight">
              {chosen ? (
                <>
                  T{h + 1} · <span className="inline-block first-letter:uppercase">{colorName(chosen.color)}</span>
                </>
              ) : (
                'Escolha abaixo'
              )}
            </div>
            <div className="truncate text-xs text-muted">
              {chosen ? `${chosen.type || '—'}${chosen.vendor && chosen.vendor !== 'NONE' ? ` · ${chosen.vendor}` : ''}` : 'nenhuma cabeça'}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap gap-1.5 text-xs font-semibold">
          {!chosen && <span className="rounded-full bg-danger-soft px-2.5 py-1 text-danger">Nenhuma cabeça livre com filamento</span>}
          {match && <span className={cn('rounded-full px-2.5 py-1', MATCH_BADGE[match].cls)}>{MATCH_BADGE[match].text}</span>}
          {typeMismatch && (
            <span className="rounded-full bg-danger-soft px-2.5 py-1 text-danger">
              Material diferente: arquivo em {tool.type}, cabeça com {chosen.type}
            </span>
          )}
        </div>
        {chosen && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="shrink-0 rounded-lg px-2.5 py-1 text-xs font-semibold text-muted hover:bg-soft hover:text-ink"
          >
            {open ? 'Fechar' : 'Trocar cabeça'}
          </button>
        )}
      </div>

      {showPicker && (
        <div className="mt-3 border-t border-border pt-3">
          <div className="mb-2 text-xs text-muted">{chosen ? 'Trocar a cabeça:' : 'Escolha a cabeça:'}</div>
          <div className="grid grid-cols-4 gap-2">
            {slots.map((s) => {
              const selected = h === s.index;
              const owner = tools.find((o) => o.index !== tool.index && heads[o.index] === s.index);
              return (
                <button
                  key={s.index}
                  type="button"
                  disabled={!s.exists}
                  onClick={() => {
                    onChoose(tool.index, s.index);
                    setOpen(false);
                  }}
                  title={s.exists ? `T${s.index + 1}: ${s.type || ''} ${colorName(s.color)}` : `T${s.index + 1}: vazia`}
                  className={cn(
                    'flex flex-col items-center gap-1 rounded-xl border-2 px-1 py-2 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-35',
                    selected ? 'border-ink bg-ink/5' : 'border-transparent bg-soft hover:border-ink/30'
                  )}
                >
                  <span className="relative">
                    {s.exists ? <Dot color={s.color} size={24} /> : <span className="block h-6 w-6 rounded-full border-2 border-dashed border-border" />}
                    {selected && (
                      <span className="absolute -bottom-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-ink text-white">
                        <FaCheck size={7} />
                      </span>
                    )}
                  </span>
                  <span className="text-xs font-semibold">T{s.index + 1}</span>
                  <span className="w-full truncate text-[11px] leading-tight text-muted">
                    {!s.exists ? 'vazia' : owner ? `na cor ${owner.index + 1}` : colorName(s.color)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// Escolhe a cabeça livre com o mesmo material e a cor mais parecida
function pickHead(slots, type, color, taken = new Set()) {
  const loaded = slots.filter((s) => s.exists && !taken.has(s.index));
  const sameType = loaded.filter((s) => s.type === type);
  const pool = sameType.length ? sameType : loaded;
  if (!pool.length) return null;
  if (!color) return pool[0].index;
  return pool.reduce((best, s) => (colorDistance(s.color, color) < colorDistance(best.color, color) ? s : best)).index;
}

// Sugestão inicial: uma cabeça diferente para cada cor do arquivo
function autoAssign(slots, tools) {
  const taken = new Set();
  const map = {};
  for (const t of tools) {
    const h = pickHead(slots, t.type, t.color, taken);
    map[t.index] = h;
    if (h !== null) taken.add(h);
  }
  return map;
}

export function StartPrintDialog({ filename, status, token, onClose, onStart }) {
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  const [heads, setHeads] = useState(null); // { [ferramenta do gcode]: cabeça física }
  const [timelapse, setTimelapse] = useState(true);
  const [bedLevel, setBedLevel] = useState(false);
  const [busy, setBusy] = useState(false);

  const task = status?.print_task_config;
  const slots = useMemo(
    () =>
      [0, 1, 2, 3].map((i) => ({
        index: i,
        exists: Boolean(task?.filament_exist?.[i]),
        type: task?.filament_type?.[i],
        vendor: task?.filament_vendor?.[i],
        color: rgbaToHex(task?.filament_color_rgba?.[i]),
      })),
    [task]
  );

  useEffect(() => {
    if (!filename) return;
    setMeta(null);
    setError('');
    setHeads(null);
    setBusy(false);
    api
      .get('/printer/files/metadata', { params: { filename } })
      .then((res) => setMeta(res.data))
      .catch((e) => setError(apiError(e)));
  }, [filename]);

  const tools = useMemo(() => {
    if (!meta) return [];
    const weights = Array.isArray(meta.filament_weight) ? meta.filament_weight : [];
    const types = String(meta.filament_type || '').split(';');
    const colors = String(meta.filament_colour || '').split(';');
    const used = weights.map((w, i) => (w > 0 ? i : -1)).filter((i) => i >= 0);
    const idx = used.length ? used : types.filter(Boolean).length <= 1 ? [0] : [];
    return idx.map((i) => ({
      index: i,
      type: types[i],
      color: (colors[i] || '').slice(0, 7),
      weight: weights[i],
    }));
  }, [meta]);

  const known = tools.length > 0;
  const multi = tools.length > 1;

  useEffect(() => {
    if (!known) return;
    // Refaz a sugestão se o status das cabeças chegou depois do arquivo
    const empty = heads === null || (Object.values(heads).every((h) => h === null) && slots.some((s) => s.exists));
    if (empty) setHeads(autoAssign(slots, tools));
  }, [known, tools, slots, heads]);

  // Escolher uma cabeça já usada por outra cor troca as duas de lugar
  const choose = (tool, head) =>
    setHeads((prev) => {
      const next = { ...prev };
      const other = Object.keys(next).find((k) => Number(k) !== tool && next[k] === head);
      if (other !== undefined) next[other] = prev[tool] ?? null;
      next[tool] = head;
      return next;
    });

  const assigned = heads ? tools.map((t) => heads[t.index]) : [];
  const ready =
    known &&
    assigned.length === tools.length &&
    assigned.every((h) => h !== null && h !== undefined && slots[h]?.exists) &&
    new Set(assigned).size === assigned.length;

  const start = async () => {
    setBusy(true);
    try {
      await onStart({
        filename,
        map: heads,
        timelapse,
        bedLevel,
        confirm: true,
      });
      onClose();
    } catch {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={Boolean(filename)} onClose={busy ? () => {} : onClose} title="Iniciar impressão" className="max-w-xl">
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          {token && (
            <img
              src={mediaUrl('/printer/thumb', token, {
                file: filename,
                size: 300,
              })}
              alt=""
              className="h-16 w-16 shrink-0 rounded-xl bg-soft object-contain"
            />
          )}
          <div className="min-w-0">
            <div className="truncate font-semibold">{prettyJobName(filename)}</div>
            <div className="text-sm text-muted">
              {meta
                ? `${formatDuration(meta.estimated_time)} · ${Math.round(meta.filament_weight_total || 0)} g · ${meta.layer_count || '?'} camadas`
                : error || 'Lendo arquivo…'}
            </div>
          </div>
        </div>

        {meta && !known && (
          <p className="rounded-xl bg-warning-soft px-4 py-3 text-sm">
            Não foi possível identificar as cores usadas neste arquivo. Inicie pelo Snapmaker Orca ou pela tela da U1.
          </p>
        )}

        {meta && known && heads && (
          <>
            <div className="space-y-3">
              <p className="text-sm text-muted">
                {multi
                  ? `Este arquivo usa ${tools.length} cores, e cada uma sai de uma cabeça diferente da impressora. `
                  : 'O filamento sai de uma das cabeças da impressora. '}
                Já escolhemos a cabeça com a cor mais parecida. Se quiser outra, use <strong className="text-ink">Trocar cabeça</strong>
                {multi ? ' (se ela já estiver com outra cor, as duas trocam de lugar).' : '.'}
              </p>
              {tools.map((t) => (
                <ToolRow key={t.index} tool={t} multi={multi} slots={slots} tools={tools} heads={heads} onChoose={choose} />
              ))}
            </div>

            <div className="space-y-3">
              <Switch checked={timelapse} onChange={setTimelapse} label="Gravar timelapse" hint="Necessário para a peça aparecer no Market com vídeo." />
              <Switch checked={bedLevel} onChange={setBedLevel} label="Nivelar a mesa antes" hint="Leva alguns minutos a mais." />
            </div>

            <p className="rounded-xl bg-soft px-4 py-3 text-sm">
              Confira se a <strong>mesa está limpa e vazia</strong> antes de começar.
            </p>
          </>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>
            Voltar
          </Button>
          <Button size="sm" onClick={start} loading={busy} disabled={!ready}>
            Imprimir
          </Button>
        </div>
      </div>
    </Modal>
  );
}
