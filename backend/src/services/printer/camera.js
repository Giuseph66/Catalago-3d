// Câmera interna da U1 (firmware original): não há stream. O serviço "unisrv" grava um JPEG
// 1080p ~2x por segundo em camera/monitor.jpg enquanto o monitor LAN estiver ligado.
// Aqui: lê esse arquivo com cache curto, guarda o último quadro válido e religa o monitor
// quando o quadro fica velho. (camera.stop_monitor não desliga de verdade, ver docs.)
import { u1FetchFile, u1Rpc } from './u1Client.js';

const MIN_FETCH_INTERVAL_MS = 400;
const STALE_MS = 5000;
const WAKE_THROTTLE_MS = 10000;

let lastFrame = null; // Buffer
let lastFrameAt = 0; // quando o quadro foi gravado na impressora (ms)
let lastFetchAt = 0;
let inflight = null;
let lastWakeAt = 0;

const isCompleteJpeg = (buf) =>
  buf.length > 1000 && buf[0] === 0xff && buf[1] === 0xd8 && buf[buf.length - 2] === 0xff && buf[buf.length - 1] === 0xd9;

export const wakeCamera = async (force = false) => {
  if (!force && Date.now() - lastWakeAt < WAKE_THROTTLE_MS) return false;
  lastWakeAt = Date.now();
  try {
    await u1Rpc('camera.start_monitor', { domain: 'lan', interval: 0 }, { timeout: 4000 });
    return true;
  } catch (error) {
    console.warn('📷 U1: não consegui ligar o monitor da câmera:', error.message);
    return false;
  }
};

const fetchFrame = async () => {
  const res = await u1FetchFile('camera', 'monitor.jpg', { timeout: 4000 });
  if (res.status === 404) {
    // Some por instantes a cada regravação: só religa se faz tempo que não há quadro bom
    if (Date.now() - lastFrameAt > STALE_MS) wakeCamera();
    return;
  }
  if (!res.ok) return;
  const buf = Buffer.from(await res.arrayBuffer());
  // O arquivo é reescrito sem troca atômica: descarta leitura pela metade
  if (!isCompleteJpeg(buf)) return;
  const modified = Date.parse(res.headers.get('last-modified') || '') || Date.now();
  lastFrame = buf;
  lastFrameAt = modified;
  if (Date.now() - modified > STALE_MS) wakeCamera();
};

export const getCameraFrame = async () => {
  if (Date.now() - lastFetchAt >= MIN_FETCH_INTERVAL_MS) {
    lastFetchAt = Date.now();
    inflight ??= fetchFrame()
      .catch(() => {})
      .finally(() => {
        inflight = null;
      });
    // Primeiro quadro: espera; depois devolve o cache e atualiza em segundo plano
    if (!lastFrame) await inflight;
  }
  if (!lastFrame) {
    wakeCamera();
    return null;
  }
  return { buffer: lastFrame, capturedAt: lastFrameAt, ageMs: Date.now() - lastFrameAt };
};

// Quadro novo garantido (para salvar foto): força leitura
export const captureFreshFrame = async () => {
  lastFetchAt = 0;
  await getCameraFrame();
  if (inflight) await inflight;
  if (!lastFrame) {
    await wakeCamera(true);
    await new Promise((r) => setTimeout(r, 1500));
    lastFetchAt = 0;
    await getCameraFrame();
    if (inflight) await inflight;
  }
  return lastFrame ? { buffer: lastFrame, capturedAt: lastFrameAt } : null;
};
