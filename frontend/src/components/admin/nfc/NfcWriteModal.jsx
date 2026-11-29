import { useEffect, useMemo, useRef, useState } from 'react';
import { FaWifi, FaCopy, FaDownload, FaUnlink, FaCheckCircle, FaExclamationTriangle } from 'react-icons/fa';
import { toast } from 'react-hot-toast';
import api from '../../../services/api';
import { Modal } from '../../ui/Modal';
import { Button } from '../../ui/Button';
import { buildOpenSpool, serializeOpenSpool, toNdefRecords, chipFit, validateOpenSpool, orcaName, parseAlpha } from '../../../lib/openspool';
import { writeTag, readTag, nfcUnavailableReason, describeNfcError, rawNfcError } from '../../../lib/webNfc';
import { SpoolSwatch } from './SpoolSwatch';

const fmtDate = (v) => (v ? new Date(String(v).replace(' ', 'T') + (String(v).includes('Z') ? '' : 'Z')).toLocaleString('pt-BR') : '—');

export function NfcWriteModal({ filament, filaments = [], isOpen, onClose, onChanged }) {
  // idle | writing | verifying | success | error
  const [phase, setPhase] = useState('idle');
  const [message, setMessage] = useState('');
  const [rawError, setRawError] = useState('');
  const [lastUid, setLastUid] = useState('');
  const [compact, setCompact] = useState(false);
  const abortRef = useRef(null);

  const data = useMemo(() => (filament ? buildOpenSpool(filament, { compact }) : null), [filament, compact]);
  const json = data ? serializeOpenSpool(data) : '';
  const fit = data ? chipFit(data) : null;
  const fullFit = useMemo(() => (filament ? chipFit(buildOpenSpool(filament)) : null), [filament]);
  const compactFit = useMemo(() => (filament ? chipFit(buildOpenSpool(filament, { compact: true })) : null), [filament]);
  const check = data ? validateOpenSpool(data, filament) : { errors: [], warnings: [], ok: false };
  const unavailable = nfcUnavailableReason();

  useEffect(() => {
    if (!isOpen) {
      abortRef.current?.abort();
      setPhase('idle');
      setMessage('');
      setRawError('');
      setLastUid('');
    }
  }, [isOpen]);

  useEffect(() => () => abortRef.current?.abort(), []);

  if (!filament || !data) return null;

  const ownerOf = (uid) => filaments.find((f) => f.id !== filament.id && (f.tags || []).some((t) => t.uid === uid));

  const fail = (err) => {
    if (err?.name === 'AbortError') return; // cancel()/fechar já resetam o estado
    setPhase('error');
    setMessage(err?.response?.data?.error || describeNfcError(err));
    setRawError(err?.response ? '' : rawNfcError(err));
  };

  // Passo 2: reler a etiqueta para pegar o UID e conferir o conteúdo, depois vincular.
  const verifyAndLink = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('verifying');
    setMessage('Gravado! Preparando conferência…');
    setRawError('');

    try {
      const tag = await readTag({
        signal: controller.signal,
        onListening: () => setMessage('Gravado! Agora afaste o celular e encoste de novo na etiqueta para conferir e vincular.'),
      });
      if (!tag.openspool || serializeOpenSpool(tag.openspool) !== json) {
        setPhase('error');
        setMessage(tag.openspool
          ? 'A etiqueta lida tem dados OpenSpool diferentes do que foi gravado. Foi a mesma etiqueta? Grave novamente.'
          : 'A etiqueta lida não contém os dados OpenSpool. Foi a mesma etiqueta? Grave novamente.');
        return;
      }
      setLastUid(tag.uid);
      if (!tag.uid) {
        setPhase('success');
        setMessage('Gravação conferida, mas o celular não informou o UID; a etiqueta não foi vinculada.');
        return;
      }
      const previousOwner = ownerOf(tag.uid);
      const res = await api.post(`/filaments/${filament.id}/tags`, { uid: tag.uid, payload: json, gravada: true });
      setPhase('success');
      setMessage(previousOwner
        ? `Gravada, conferida e transferida de "${previousOwner.nome}" para este filamento.`
        : res.status === 201 ? 'Gravada, conferida e vinculada a este filamento.' : 'Etiqueta regravada e conferida.');
      toast.success('Etiqueta NFC gravada');
      onChanged?.();
    } catch (err) {
      fail(err);
    }
  };

  // Passo 1: gravar (write() puro, sem scan concorrente).
  const startWrite = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase('writing');
    setMessage('Encoste a etiqueta na parte de trás do celular (perto da câmera, no Galaxy) e segure parado…');
    setRawError('');
    setLastUid('');

    try {
      await writeTag({ records: toNdefRecords(data), signal: controller.signal });
    } catch (err) {
      fail(err);
      return;
    }
    verifyAndLink();
  };

  const cancel = () => {
    abortRef.current?.abort();
    setRawError('');
    if (phase === 'verifying') {
      setPhase('success');
      setMessage('Etiqueta gravada, mas não conferida nem vinculada. Use "Ler etiqueta" depois para vincular.');
      return;
    }
    setPhase('idle');
    setMessage('');
  };

  const copyJson = async () => {
    try {
      await navigator.clipboard.writeText(json);
      toast.success('JSON copiado');
    } catch {
      toast.error('Não foi possível copiar');
    }
  };

  const downloadJson = () => {
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `openspool-${orcaName(filament).replace(/\s+/g, '-').toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const unlink = async (uid) => {
    if (!window.confirm(`Desvincular a etiqueta ${uid}? A tag física continua com os dados gravados.`)) return;
    try {
      await api.delete(`/filaments/${filament.id}/tags/${uid}`);
      toast.success('Etiqueta desvinculada');
      onChanged?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || 'Erro ao desvincular');
    }
  };

  const tags = filament.tags || [];

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Etiqueta NFC · OpenSpool" className="max-w-2xl">
      <div className="space-y-6">
        {/* Identidade do carretel */}
        <div className="flex items-center gap-4">
          <SpoolSwatch color={data.color_hex} extra={data.additional_color_hexes} alpha={parseAlpha(data.alpha)} size={56} />
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--muted)' }}>Nome no Snapmaker Orca</p>
            <p className="truncate text-lg font-bold" style={{ color: 'var(--text)' }}>{orcaName(filament)}</p>
            <p className="text-sm" style={{ color: 'var(--text-2)' }}>
              {data.min_temp ? `Imprime a ${data.min_temp} °C` : 'Sem temperatura'}
              {data.bed_min_temp || data.bed_max_temp ? ` · mesa ${data.bed_min_temp || data.bed_max_temp} °C` : ''}
              {data.weight ? ` · ${data.weight} g` : ''}
              {data.diameter ? ` · ${String(data.diameter).replace('.', ',')} mm` : ''}
            </p>
          </div>
        </div>

        {/* Validação */}
        {(check.errors.length > 0 || check.warnings.length > 0) && (
          <ul className="space-y-1.5 text-sm">
            {check.errors.map((e) => (
              <li key={e} className="flex gap-2 text-danger"><FaExclamationTriangle className="mt-0.5 shrink-0" />{e}</li>
            ))}
            {check.warnings.map((w) => (
              <li key={w} className="flex gap-2" style={{ color: 'var(--text-2)' }}><FaExclamationTriangle className="mt-0.5 shrink-0 text-filament" />{w}</li>
            ))}
          </ul>
        )}

        {/* Ocupação de memória */}
        <div>
          <div className="mb-2 flex items-baseline justify-between">
            <p className="text-sm font-semibold" style={{ color: 'var(--text)' }}>Ocupação na etiqueta</p>
            <p className="text-xs" style={{ color: 'var(--muted)' }}>{fit.payload} bytes de JSON · {fit.message} bytes de mensagem NDEF (mesmo número do NFC Tools)</p>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {fit.chips.map((c) => (
              <div key={c.id} className="rounded-lg border p-3" style={{ borderColor: 'var(--border)' }}>
                <div className="flex items-center justify-between text-xs font-bold">
                  <span style={{ color: 'var(--text)' }}>{c.id}</span>
                  <span className={c.fits ? 'text-success' : 'text-danger'}>{c.fits ? 'cabe' : 'não cabe'}</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full" style={{ background: 'var(--border)' }}>
                  <div className={c.fits ? 'h-full bg-primary-500' : 'h-full bg-danger'} style={{ width: `${c.pct}%` }} />
                </div>
                <p className="mt-1 text-[11px]" style={{ color: 'var(--muted)' }}>{fit.message}/{c.bytes} B</p>
              </div>
            ))}
          </div>
        </div>

        {/* Gravação */}
        <div className="rounded-xl border p-4" style={{ borderColor: 'var(--border)' }}>
          {unavailable ? (
            <div className="space-y-3">
              <p className="text-sm" style={{ color: 'var(--text-2)' }}>
                <strong style={{ color: 'var(--text)' }}>Gravação direta indisponível aqui.</strong> {unavailable}
              </p>
              <p className="text-sm" style={{ color: 'var(--text-2)' }}>
                Abra este painel no Chrome do Android, ou copie o JSON e grave com o app <em>NFC Tools</em> (registro
                “Dados → MIME”, tipo <code>application/json</code>) ou o <em>U1 RFID</em>.
              </p>
            </div>
          ) : phase === 'writing' || phase === 'verifying' ? (
            <div className="flex flex-col items-center gap-3 py-2 text-center">
              <span className="relative flex h-14 w-14 items-center justify-center">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary-500 opacity-20" />
                <FaWifi className="relative rotate-90 text-primary-500" size={28} />
              </span>
              <p className="text-sm font-medium" style={{ color: 'var(--text)' }}>{message}</p>
              <Button variant="outline" size="sm" onClick={cancel}>{phase === 'verifying' ? 'Pular conferência' : 'Cancelar'}</Button>
            </div>
          ) : (
            <div className="space-y-3">
              {phase === 'success' && (
                <p className="flex items-start gap-2 text-sm text-success"><FaCheckCircle className="mt-0.5 shrink-0" />{message}{lastUid && <code className="ml-1">{lastUid}</code>}</p>
              )}
              {phase === 'error' && (
                <div className="space-y-1">
                  <p className="flex items-start gap-2 text-sm text-danger"><FaExclamationTriangle className="mt-0.5 shrink-0" />{message}</p>
                  {rawError && <p className="pl-6 font-mono text-[11px]" style={{ color: 'var(--muted)' }}>Detalhe técnico: {rawError}</p>}
                </div>
              )}
              <label className="flex items-start gap-2 text-sm" style={{ color: 'var(--text-2)' }}>
                <input type="checkbox" className="mt-1" checked={compact} onChange={(e) => setCompact(e.target.checked)} />
                <span>
                  <strong style={{ color: 'var(--text)' }}>Modo compacto (NTAG213)</strong> — omite campos que já são o padrão da U1.
                  {' '}{fullFit.message} B → {compactFit.message} B{compactFit.chips[0].fits ? ', cabe em NTAG213.' : ', ainda não cabe em NTAG213 (137 B).'}
                </span>
              </label>
              <Button onClick={startWrite} disabled={!check.ok || !fit.chips[2].fits} className="w-full" leftIcon={<FaWifi className="rotate-90" />}>
                {phase === 'success' ? 'Gravar outra etiqueta' : 'Gravar etiqueta'}
              </Button>
              <p className="text-xs" style={{ color: 'var(--muted)' }}>
                Use NTAG215 ou NTAG216 (13,56 MHz). Grave uma etiqueta por lado do carretel se quiser leitura em qualquer orientação.
                A etiqueta não é travada: pode ser regravada depois.
              </p>
            </div>
          )}
        </div>

        {/* JSON */}
        <details className="group">
          <summary className="cursor-pointer text-sm font-semibold" style={{ color: 'var(--text)' }}>Ver JSON gravado</summary>
          <pre className="mt-2 max-h-56 overflow-auto rounded-lg p-3 text-xs" style={{ background: 'var(--border)', color: 'var(--text)' }}>
            {JSON.stringify(data, null, 2)}
          </pre>
          <div className="mt-2 flex gap-2">
            <Button variant="outline" size="sm" onClick={copyJson} leftIcon={<FaCopy />}>Copiar</Button>
            <Button variant="outline" size="sm" onClick={downloadJson} leftIcon={<FaDownload />}>Baixar .json</Button>
          </div>
        </details>

        {/* Etiquetas vinculadas */}
        <div>
          <p className="mb-2 text-sm font-semibold" style={{ color: 'var(--text)' }}>Etiquetas vinculadas ({tags.length})</p>
          {tags.length === 0 ? (
            <p className="text-sm" style={{ color: 'var(--muted)' }}>Nenhuma etiqueta vinculada ainda.</p>
          ) : (
            <ul className="divide-y rounded-lg border" style={{ borderColor: 'var(--border)' }}>
              {tags.map((t) => {
                const outdated = t.payload && t.payload !== json;
                return (
                  <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2" style={{ borderColor: 'var(--border)' }}>
                    <div className="min-w-0">
                      <code className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{t.uid}</code>
                      <p className="text-[11px]" style={{ color: 'var(--muted)' }}>
                        Gravada: {fmtDate(t.gravadoEm)} · Última leitura: {fmtDate(t.ultimaLeitura)}
                        {outdated && <span className="ml-1 font-bold text-filament">· desatualizada — regrave</span>}
                      </p>
                    </div>
                    <button onClick={() => unlink(t.uid)} className="rounded-lg p-2 text-danger hover:bg-danger-soft" title="Desvincular">
                      <FaUnlink size={14} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
