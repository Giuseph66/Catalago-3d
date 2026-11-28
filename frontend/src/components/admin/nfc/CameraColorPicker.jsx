import { useCallback, useEffect, useRef, useState } from 'react';
import { FaCamera, FaPause, FaPlay, FaLightbulb, FaCheck } from 'react-icons/fa';
import { Modal } from '../../ui/Modal';
import { Button } from '../../ui/Button';

/**
 * Captura a cor do filamento pela câmera do celular.
 *
 * - Câmera traseira (facingMode: environment). Exige contexto seguro (HTTPS/localhost).
 * - Amostra uma área ao redor da mira e faz média aparada (descarta os 20% mais
 *   escuros e os 20% mais claros: reflexo e sombra do carretel).
 * - Toque na imagem move a mira. "Congelar" pausa o quadro para escolher com calma.
 * - Faixa de tons: a luz ambiente distorce a cor, então o usuário ajusta o tom final.
 */

const SAMPLE_RADIUS = 14; // px no espaço do vídeo
const TRIM = 0.2;

export const isCameraSupported = () =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof window !== 'undefined' && window.isSecureContext;

const toHex = (r, g, b) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h, s, l) {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue2rgb(p, q, h + 1 / 3) * 255, hue2rgb(p, q, h) * 255, hue2rgb(p, q, h - 1 / 3) * 255];
}

/** 9 tons da mesma cor: do mais escuro ao mais claro, a captada no meio. */
function shadesOf(rgb) {
  const [h, s, l] = rgbToHsl(...rgb);
  const steps = [-0.28, -0.21, -0.14, -0.07, 0, 0.07, 0.14, 0.21, 0.28];
  return steps.map((d) => {
    const nl = Math.min(0.97, Math.max(0.03, l + d));
    return toHex(...hslToRgb(h, s, nl));
  });
}

function trimmedMean(data) {
  const px = [];
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
    px.push([r, g, b, 0.299 * r + 0.587 * g + 0.114 * b]);
  }
  px.sort((a, b) => a[3] - b[3]);
  const cut = Math.floor(px.length * TRIM);
  const kept = px.slice(cut, px.length - cut);
  const sum = kept.reduce((acc, p) => [acc[0] + p[0], acc[1] + p[1], acc[2] + p[2]], [0, 0, 0]);
  return sum.map((v) => v / Math.max(1, kept.length));
}

export function CameraColorPicker({ isOpen, onClose, onPick, title = 'Cor pela câmera' }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const pointRef = useRef({ x: 0.5, y: 0.5 }); // posição da mira, normalizada no vídeo
  const [point, setPoint] = useState({ x: 0.5, y: 0.5 });
  const [rgb, setRgb] = useState(null);
  const [frozen, setFrozen] = useState(false);
  const [torch, setTorch] = useState(null); // null = sem suporte
  const [error, setError] = useState('');
  const [shades, setShades] = useState([]);
  const [selected, setSelected] = useState(4);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  // Liga/desliga a câmera conforme o modal.
  useEffect(() => {
    if (!isOpen) {
      stop();
      setRgb(null);
      setFrozen(false);
      setTorch(null);
      setError('');
      setShades([]);
      setSelected(4);
      pointRef.current = { x: 0.5, y: 0.5 };
      setPoint({ x: 0.5, y: 0.5 });
      return undefined;
    }
    if (!isCameraSupported()) {
      setError('Câmera indisponível. Abra no celular por HTTPS (ou localhost) e permita o acesso à câmera.');
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        const caps = track.getCapabilities?.() || {};
        if (caps.torch) setTorch(false);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err) {
        setError(err?.name === 'NotAllowedError'
          ? 'Permissão de câmera negada. Libere a câmera para este site nas configurações do Chrome.'
          : `Não foi possível abrir a câmera (${err?.name || err}).`);
      }
    })();
    return () => { cancelled = true; stop(); };
  }, [isOpen, stop]);

  // Amostragem contínua (~6x por segundo). Congelado: o vídeo pausa e o quadro fica fixo.
  useEffect(() => {
    if (!isOpen) return undefined;
    const tick = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || !video.videoWidth) return;
      const w = video.videoWidth;
      const h = video.videoHeight;
      const cx = Math.round(pointRef.current.x * w);
      const cy = Math.round(pointRef.current.y * h);
      const size = SAMPLE_RADIUS * 2;
      const sx = Math.max(0, Math.min(w - size, cx - SAMPLE_RADIUS));
      const sy = Math.max(0, Math.min(h - size, cy - SAMPLE_RADIUS));
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, sx, sy, size, size, 0, 0, size, size);
      const sample = trimmedMean(ctx.getImageData(0, 0, size, size).data);
      setRgb(sample);
      setShades(shadesOf(sample));
    };
    const id = setInterval(tick, 160);
    return () => clearInterval(id);
  }, [isOpen]);

  // Toque na imagem → mira. O vídeo usa object-cover, então converte a posição
  // do toque (no elemento) para coordenadas do quadro real.
  const handleTap = (e) => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const rect = video.getBoundingClientRect();
    const scale = Math.max(rect.width / video.videoWidth, rect.height / video.videoHeight);
    const dispW = video.videoWidth * scale;
    const dispH = video.videoHeight * scale;
    const offX = (dispW - rect.width) / 2;
    const offY = (dispH - rect.height) / 2;
    const x = (e.clientX - rect.left + offX) / dispW;
    const y = (e.clientY - rect.top + offY) / dispH;
    const p = { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
    pointRef.current = p;
    setPoint({ x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height });
    setSelected(4);
  };

  const toggleFreeze = () => {
    const video = videoRef.current;
    if (!video) return;
    if (frozen) video.play().catch(() => {});
    else video.pause();
    setFrozen(!frozen);
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch }] });
      setTorch(!torch);
    } catch {
      setTorch(null);
    }
  };

  const chosen = shades[selected] || (rgb ? toHex(...rgb) : null);

  const confirm = () => {
    if (!chosen) return;
    onPick?.(chosen);
    onClose?.();
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} className="max-w-lg">
      {error ? (
        <p className="text-sm text-danger">{error}</p>
      ) : (
        <div className="space-y-4">
          <div
            className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-black touch-none select-none"
            onPointerDown={handleTap}
          >
            <video ref={videoRef} className="h-full w-full object-cover" playsInline muted autoPlay />
            {/* Mira */}
            <span
              className="pointer-events-none absolute h-10 w-10 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white"
              style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%`, boxShadow: '0 0 0 1px rgba(0,0,0,.6), inset 0 0 0 1px rgba(0,0,0,.6)' }}
            >
              <span className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white" />
            </span>
            {frozen && <span className="absolute left-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-xs font-bold text-white">Congelado</span>}
            <canvas ref={canvasRef} className="hidden" />
          </div>

          <p className="text-xs" style={{ color: 'var(--muted)' }}>
            Aponte para o filamento, de preferência com luz branca e sem reflexo. Toque na imagem para mover a mira.
          </p>

          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" className="flex-1" onClick={toggleFreeze} leftIcon={frozen ? <FaPlay /> : <FaPause />}>
              {frozen ? 'Continuar' : 'Congelar'}
            </Button>
            {torch !== null && (
              <Button type="button" variant={torch ? 'secondary' : 'outline'} size="sm" className="flex-1" onClick={toggleTorch} leftIcon={<FaLightbulb />}>
                {torch ? 'Lanterna on' : 'Lanterna'}
              </Button>
            )}
          </div>

          {/* Faixa de tons */}
          <div>
            <p className="mb-2 text-sm font-semibold" style={{ color: 'var(--text)' }}>Ajuste o tom</p>
            <div className="grid grid-cols-9 gap-1" role="radiogroup" aria-label="Tons da cor captada">
              {(shades.length ? shades : Array(9).fill('#00000000')).map((c, i) => (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={selected === i}
                  aria-label={`Tom ${i + 1}: ${c}`}
                  onClick={() => setSelected(i)}
                  className="relative aspect-square rounded-md"
                  style={{
                    background: c,
                    boxShadow: selected === i ? '0 0 0 2px var(--surface), 0 0 0 4px rgb(var(--c-filament))' : 'inset 0 0 0 1px rgba(0,0,0,.15)',
                  }}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="h-12 w-12 shrink-0 rounded-xl" style={{ background: chosen || 'transparent', boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.15)' }} />
            <div className="min-w-0 flex-1">
              <p className="text-xs" style={{ color: 'var(--muted)' }}>Cor escolhida</p>
              <p className="font-mono text-lg font-bold uppercase" style={{ color: 'var(--text)' }}>{chosen || '—'}</p>
            </div>
            <Button type="button" onClick={confirm} disabled={!chosen} leftIcon={<FaCheck />}>Usar cor</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function CameraColorButton({ onClick, className = '', label = 'Capturar cor com a câmera' }) {
  if (!isCameraSupported()) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border text-primary-500 hover:bg-primary-50 ${className}`}
      style={{ borderColor: 'var(--border)' }}
      title={label}
      aria-label={label}
    >
      <FaCamera size={16} />
    </button>
  );
}
