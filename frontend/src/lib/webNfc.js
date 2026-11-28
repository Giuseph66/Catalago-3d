/**
 * Wrapper da Web NFC API (NDEFReader).
 *
 * Restrições da plataforma:
 *  - Só Chrome/Edge no Android (89+). Não existe em iOS nem desktop.
 *  - Exige contexto seguro: HTTPS ou http://localhost. Abrir o dev server pelo
 *    IP da rede (http://192.168.x.x:3000) NÃO expõe NDEFReader.
 *    Para testar no celular: `adb reverse tcp:3000 tcp:3000` e abrir localhost.
 *  - scan()/write() precisam partir de um gesto do usuário (clique).
 *  - Lê/grava apenas NDEF (NTAG213/215/216). Tags MIFARE Classic originais da
 *    Snapmaker disparam "readingerror" ou chegam sem registros legíveis.
 *
 * Nunca chamamos makeReadOnly(): travaria a etiqueta para sempre.
 */
import { OPENSPOOL_MIME } from './openspool';

export const isWebNfcSupported = () => typeof window !== 'undefined' && 'NDEFReader' in window;

export const isSecureContextOk = () => typeof window !== 'undefined' && window.isSecureContext;

/** "04:a1:b2:c3:d4:e5:f6" → "04A1B2C3D4E5F6" (formato SpoolLink / firmware). */
export const normalizeSerial = (serial) => String(serial || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();

export function nfcUnavailableReason() {
  if (typeof window === 'undefined') return 'Ambiente sem navegador.';
  if (!window.isSecureContext) return 'A página precisa estar em HTTPS (ou localhost) para usar NFC.';
  if (!('NDEFReader' in window)) return 'Este navegador não suporta Web NFC. Use o Chrome no Android.';
  return null;
}

export function describeNfcError(err) {
  if (!err) return 'Erro desconhecido';
  switch (err.name) {
    case 'NotAllowedError': return 'Permissão de NFC negada. Libere o NFC para este site nas configurações do Chrome.';
    case 'NotSupportedError': return 'NFC indisponível neste aparelho, desligado, ou a etiqueta não é compatível com NDEF (ex.: MIFARE Classic).';
    case 'AbortError': return 'Operação cancelada.';
    case 'NotReadableError': return 'Não foi possível acessar o leitor NFC. Tente novamente.';
    case 'NetworkError':
      return 'Falha de comunicação com a etiqueta ao gravar. Causas comuns: etiqueta pequena demais (NTAG213 — ative o modo compacto), '
        + 'etiqueta que não é NTAG (MIFARE Classic), etiqueta travada como somente leitura, ou o celular mexeu durante a gravação.';
    case 'SyntaxError': return 'Dados inválidos para gravação NDEF.';
    case 'TimeoutError': return 'Tempo esgotado aguardando a etiqueta.';
    default: return err.message || String(err);
  }
}

/** Texto técnico bruto do navegador, para diagnóstico. */
export const rawNfcError = (err) => (err ? `${err.name || 'Error'}: ${err.message || ''}`.trim() : '');

function decodeRecord(record) {
  const out = { recordType: record.recordType, mediaType: record.mediaType || null };
  try {
    if (record.recordType === 'mime' || record.recordType === 'text' || record.recordType === 'url') {
      const decoder = new TextDecoder(record.encoding || 'utf-8');
      out.text = decoder.decode(record.data);
    }
    if (record.recordType === 'mime' && record.mediaType === OPENSPOOL_MIME && out.text) {
      const json = JSON.parse(out.text);
      if (json && json.protocol === 'openspool') out.openspool = json;
      else out.json = json;
    }
  } catch {
    // registro binário ou JSON inválido — ignora o decode
  }
  return out;
}

/**
 * Referências fortes aos leitores ativos. Sem isso o NDEFReader fica preso só
 * em closures dele mesmo; depois que scan() resolve, o GC pode coletá-lo e o
 * Chrome para de escutar em silêncio — aí o Android abre a tela própria de
 * "nova tag" em vez de entregar a leitura para a página.
 */
const activeReaders = new Set();

const log = (...args) => console.debug('[nfc]', ...args);

function withTimeout(controller, ms) {
  if (!ms) return () => {};
  const t = setTimeout(() => controller.abort(new DOMException('Tempo esgotado', 'TimeoutError')), ms);
  return () => clearTimeout(t);
}

/**
 * Aguarda uma etiqueta e devolve UID + registros decodificados.
 * @returns {Promise<{uid: string, serialNumber: string, records: object[], openspool: object|null}>}
 */
export function readTag({ signal, timeoutMs = 60000, holdMs = 120000, onListening } = {}) {
  const controller = new AbortController();
  signal?.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  const clear = withTimeout(controller, timeoutMs);

  return new Promise((resolve, reject) => {
    const reader = new window.NDEFReader();
    activeReaders.add(reader);
    let done = false;
    // Não encerra o scan logo após ler: se o Chrome solta o NFC com a tag ainda
    // encostada, o Android redescobre a tag e abre a tela própria de "nova tag"
    // por cima da página. O scan continua "segurando" o NFC (ignorando novas
    // leituras) até quem chamou abortar (fechar modal / nova ação) ou holdMs.
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clear();
      fn(value);
      const hold = setTimeout(() => controller.abort(), holdMs);
      controller.signal.addEventListener('abort', () => clearTimeout(hold), { once: true });
    };

    controller.signal.addEventListener('abort', () => {
      clear();
      activeReaders.delete(reader);
      log('scan encerrado', controller.signal.reason?.name || '');
      reject(controller.signal.reason instanceof Error ? controller.signal.reason : new DOMException('Cancelado', 'AbortError'));
    }, { once: true });

    reader.addEventListener('reading', ({ serialNumber, message }) => {
      log('reading', serialNumber, message?.records?.length, 'registro(s)');
      const records = Array.from(message?.records || []).map(decodeRecord);
      const openspool = records.find((r) => r.openspool)?.openspool || null;
      finish(resolve, { uid: normalizeSerial(serialNumber), serialNumber, records, openspool });
    });

    reader.addEventListener('readingerror', () => {
      log('readingerror');
      const err = new Error('Etiqueta detectada, mas sem dados NDEF legíveis. Tags originais da Snapmaker (MIFARE Classic) e tags não formatadas caem aqui.');
      err.name = 'UnreadableTag';
      finish(reject, err);
    });

    reader.scan({ signal: controller.signal })
      .then(() => { log('scan ativo, aguardando etiqueta'); onListening?.(); })
      .catch((err) => { log('scan falhou', err?.name, err?.message); finish(reject, err); });
  });
}

/**
 * Grava os registros na próxima etiqueta aproximada.
 *
 * Usa write() sozinho, sem scan() concorrente: é o caminho padrão da Web NFC
 * (o mesmo do PrintTag-Web). Abrir scan() e gravar dentro do evento "reading"
 * gerou NetworkError em aparelho real (conflito de conexão com a tag).
 * O write() não devolve o UID — ele é obtido depois com readTag(), que também
 * confere se o conteúdo gravado bate.
 */
export async function writeTag({ records, signal, timeoutMs = 60000 } = {}) {
  const controller = new AbortController();
  signal?.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  const clear = withTimeout(controller, timeoutMs);
  try {
    const writer = new window.NDEFReader();
    activeReaders.add(writer);
    try {
      log('write aguardando etiqueta');
      await writer.write({ records }, { overwrite: true, signal: controller.signal });
      log('write ok');
    } finally {
      activeReaders.delete(writer);
    }
  } catch (err) {
    log('write falhou', err?.name, err?.message);
    if (controller.signal.aborted && controller.signal.reason instanceof Error) throw controller.signal.reason;
    throw err;
  } finally {
    clear();
  }
}
