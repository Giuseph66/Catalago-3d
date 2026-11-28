import { useEffect, useMemo, useState } from 'react';
import { Modal } from '../../ui/Modal';
import { Button } from '../../ui/Button';
import { Switch } from '../../ui/Switch';
import api from '../../../services/api';
import { apiError, formatDuration, mediaUrl, prettyJobName, rgbaToHex } from '../../../lib/printer';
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

// Escolhe a cabeça com o mesmo material e a cor mais parecida
function pickHead(slots, type, color) {
  const loaded = slots.filter((s) => s.exists);
  const sameType = loaded.filter((s) => s.type === type);
  const pool = sameType.length ? sameType : loaded;
  if (!pool.length) return 0;
  if (!color) return pool[0].index;
  return pool.reduce((best, s) => (colorDistance(s.color, color) < colorDistance(best.color, color) ? s : best)).index;
}

export function StartPrintDialog({ filename, status, token, onClose, onStart }) {
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');
  const [head, setHead] = useState(null);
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
    setHead(null);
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
    return idx.map((i) => ({ index: i, type: types[i], color: (colors[i] || '').slice(0, 7), weight: weights[i] }));
  }, [meta]);

  const single = tools.length === 1;

  useEffect(() => {
    if (single && head === null) setHead(pickHead(slots, tools[0].type, tools[0].color));
  }, [single, tools, slots, head]);

  const chosen = head !== null ? slots[head] : null;
  const mismatch = single && chosen && chosen.exists && chosen.type !== tools[0].type;

  const start = async () => {
    setBusy(true);
    try {
      await onStart({ filename, head, timelapse, bedLevel, confirm: true });
      onClose();
    } catch {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={Boolean(filename)} onClose={busy ? () => {} : onClose} title="Iniciar impressão" className="max-w-lg">
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          {token && (
            <img src={mediaUrl('/printer/thumb', token, { file: filename, size: 300 })} alt="" className="h-16 w-16 shrink-0 rounded-xl bg-soft object-contain" />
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

        {meta && !single && (
          <p className="rounded-xl bg-warning-soft px-4 py-3 text-sm">
            Este arquivo usa {tools.length || 'várias'} cores. Por enquanto, impressões multicor devem ser iniciadas pelo Snapmaker Orca ou pela tela
            da U1, que fazem o mapeamento das cabeças.
          </p>
        )}

        {meta && single && (
          <>
            <div>
              <div className="mb-2 flex items-center gap-2 text-sm font-medium">
                Filamento do arquivo:
                <span className="h-4 w-4 rounded-full border border-black/10" style={{ background: tools[0].color || '#999' }} />
                {tools[0].type}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {slots.map((s) => (
                  <button
                    key={s.index}
                    type="button"
                    disabled={!s.exists}
                    onClick={() => setHead(s.index)}
                    className={cn(
                      'rounded-xl border-2 p-2.5 text-left transition-colors disabled:opacity-35',
                      head === s.index ? 'border-ink bg-ink/5' : 'border-border hover:border-ink/40'
                    )}
                  >
                    <span className="block h-5 w-5 rounded-full border border-black/10" style={{ background: s.exists ? s.color : 'transparent' }} />
                    <span className="mt-1.5 block text-xs font-semibold">T{s.index + 1}</span>
                    <span className="block truncate text-xs text-muted">{s.exists ? s.type : 'vazia'}</span>
                  </button>
                ))}
              </div>
              {mismatch && (
                <p className="mt-2 text-sm text-danger">
                  Atenção: o arquivo foi fatiado para {tools[0].type}, mas a T{head + 1} tem {chosen.type}.
                </p>
              )}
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
          <Button size="sm" onClick={start} loading={busy} disabled={!single || head === null || !slots[head]?.exists}>
            Imprimir
          </Button>
        </div>
      </div>
    </Modal>
  );
}
