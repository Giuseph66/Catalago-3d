import { useEffect, useRef, useState } from 'react';
import { FaWifi, FaExclamationTriangle, FaPlus, FaLink, FaEdit, FaPen } from 'react-icons/fa';
import { toast } from 'react-hot-toast';
import api from '../../../services/api';
import { Modal } from '../../ui/Modal';
import { Button } from '../../ui/Button';
import { readTag, nfcUnavailableReason, describeNfcError } from '../../../lib/webNfc';
import { openSpoolToFilament, orcaName, parseAlpha } from '../../../lib/openspool';
import { SpoolSwatch } from './SpoolSwatch';

/**
 * Lê uma etiqueta e identifica o carretel:
 *  1. UID já vinculado → mostra o filamento do estoque.
 *  2. UID desconhecido com JSON OpenSpool → oferece cadastrar ou vincular.
 *  3. UID desconhecido sem dados → oferece vincular a um filamento (modo SpoolLink).
 */
export function NfcScanModal({ isOpen, onClose, filaments = [], onEdit, onCreateFromTag, onWrite, onChanged }) {
  const [phase, setPhase] = useState('idle'); // idle | waiting | result | error
  const [error, setError] = useState('');
  const [result, setResult] = useState(null); // { uid, openspool, records, filament }
  const [linkTo, setLinkTo] = useState('');
  const [listening, setListening] = useState(false);
  const abortRef = useRef(null);
  const unavailable = nfcUnavailableReason();

  useEffect(() => {
    if (!isOpen) {
      abortRef.current?.abort();
      setPhase('idle');
      setResult(null);
      setError('');
      setLinkTo('');
    }
  }, [isOpen]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const startScan = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('waiting');
    setListening(false);
    setResult(null);
    setError('');

    try {
      const tag = await readTag({ signal: controller.signal, onListening: () => setListening(true) });
      let filament = null;
      if (tag.uid) {
        try {
          const { data } = await api.get(`/filaments/tags/${tag.uid}`);
          filament = data.filament;
        } catch (err) {
          if (err?.response?.status !== 404) throw err;
        }
      }
      setResult({ ...tag, filament });
      setPhase('result');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      setError(err?.response?.data?.error || describeNfcError(err));
      setPhase('error');
    }
  };

  const link = async () => {
    if (!linkTo || !result?.uid) return;
    try {
      await api.post(`/filaments/${linkTo}/tags`, { uid: result.uid, payload: result.openspool ? JSON.stringify(result.openspool) : undefined });
      const f = filaments.find((x) => String(x.id) === String(linkTo));
      toast.success(`Etiqueta vinculada a ${f?.nome || 'filamento'}`);
      setResult({ ...result, filament: f ? { ...f } : null });
      onChanged?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Erro ao vincular');
    }
  };

  const os = result?.openspool;
  const f = result?.filament;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Ler etiqueta NFC" className="max-w-lg">
      <div className="space-y-5">
        {unavailable ? (
          <p className="text-sm" style={{ color: 'var(--text-2)' }}>
            <strong style={{ color: 'var(--text)' }}>Leitura indisponível.</strong> {unavailable}
          </p>
        ) : phase === 'waiting' ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <span className="relative flex h-16 w-16 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary-500 opacity-20" />
              <FaWifi className="relative rotate-90 text-primary-500" size={30} />
            </span>
            <p className="text-sm font-medium" style={{ color: 'var(--text)' }}>
              {listening ? 'Leitor ativo — encoste a etiqueta nas costas do celular…' : 'Iniciando leitor NFC…'}
            </p>
            {listening && <p className="text-xs" style={{ color: 'var(--muted)' }}>Mantenha esta tela aberta. Se o Android abrir a tela própria de “nova tag”, o leitor da página não estava ativo.</p>}
            <Button variant="outline" size="sm" onClick={() => { abortRef.current?.abort(); setPhase('idle'); }}>Cancelar</Button>
          </div>
        ) : (
          <Button onClick={startScan} className="w-full" leftIcon={<FaWifi className="rotate-90" />}>
            {phase === 'idle' ? 'Ler etiqueta' : 'Ler outra etiqueta'}
          </Button>
        )}

        {phase === 'error' && (
          <p className="flex items-start gap-2 text-sm text-danger"><FaExclamationTriangle className="mt-0.5 shrink-0" />{error}</p>
        )}

        {phase === 'result' && result && (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs" style={{ color: 'var(--muted)' }}>
              <span>UID</span>
              <code className="font-semibold" style={{ color: 'var(--text)' }}>{result.uid || 'não informado'}</code>
            </div>

            {f ? (
              <div className="rounded-xl border p-4" style={{ borderColor: 'var(--border)' }}>
                <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-success">Carretel do estoque</p>
                <div className="flex items-center gap-3">
                  <SpoolSwatch color={f.cor} extra={safeList(f.coresAdicionais)} alpha={f.alpha} size={48} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold" style={{ color: 'var(--text)' }}>{f.nome}</p>
                    <p className="text-sm" style={{ color: 'var(--text-2)' }}>
                      {orcaName(f)} · {Math.max(0, (f.pesoTotal || 0) - (f.pesoUsado || 0)).toFixed(0)} g restantes
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex gap-2">
                  <Button variant="secondary" size="sm" className="flex-1" leftIcon={<FaEdit />} onClick={() => onEdit?.(f)}>Editar</Button>
                  <Button variant="outline" size="sm" className="flex-1" leftIcon={<FaPen />} onClick={() => onWrite?.(f)}>Regravar</Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 rounded-xl border p-4" style={{ borderColor: 'var(--border)' }}>
                <p className="text-xs font-semibold uppercase tracking-wider text-filament">Etiqueta não vinculada</p>

                {os ? (
                  <div className="flex items-center gap-3">
                    <SpoolSwatch color={os.color_hex} extra={os.additional_color_hexes} alpha={parseAlpha(os.alpha)} size={48} />
                    <div>
                      <p className="font-bold" style={{ color: 'var(--text)' }}>{[os.brand || 'Generic', os.type, os.subtype].filter(Boolean).join(' ')}</p>
                      <p className="text-sm" style={{ color: 'var(--text-2)' }}>
                        OpenSpool {os.version || ''}{os.min_temp ? ` · ${os.min_temp}–${os.max_temp || '?'} °C` : ''}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm" style={{ color: 'var(--text-2)' }}>
                    {result.records.length === 0
                      ? 'Etiqueta vazia. Vincule a um filamento e use “Gravar etiqueta” para colocar os dados OpenSpool.'
                      : `Contém ${result.records.length} registro(s) que não são OpenSpool (${result.records.map((r) => r.mediaType || r.recordType).join(', ')}).`}
                  </p>
                )}

                {os && (
                  <Button className="w-full" size="sm" leftIcon={<FaPlus />} onClick={() => onCreateFromTag?.(openSpoolToFilament(os), result.uid)}>
                    Cadastrar como novo filamento
                  </Button>
                )}

                {result.uid && filaments.length > 0 && (
                  <div className="flex gap-2">
                    <select className="input-base flex-1" value={linkTo} onChange={(e) => setLinkTo(e.target.value)} aria-label="Filamento para vincular">
                      <option value="">Vincular a filamento existente…</option>
                      {filaments.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
                    </select>
                    <Button variant="outline" size="sm" onClick={link} disabled={!linkTo} leftIcon={<FaLink />}>Vincular</Button>
                  </div>
                )}
              </div>
            )}

            {os && (
              <details>
                <summary className="cursor-pointer text-sm font-semibold" style={{ color: 'var(--text)' }}>JSON lido</summary>
                <pre className="mt-2 max-h-48 overflow-auto rounded-lg p-3 text-xs" style={{ background: 'var(--border)', color: 'var(--text)' }}>{JSON.stringify(os, null, 2)}</pre>
              </details>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

function safeList(v) {
  if (Array.isArray(v)) return v;
  try { return JSON.parse(v || '[]'); } catch { return []; }
}
