import { useEffect, useRef, useState } from 'react';
import { FaExpand, FaVideoSlash } from 'react-icons/fa';
import { mediaUrl, useMediaToken } from '../../../lib/printer';
import { cn } from '../../../lib/utils';

// A U1 (firmware original) não tem stream: o backend entrega o último JPEG ~2x/s.
// Troca a imagem só depois que a próxima carregou, para não piscar.
const INTERVAL_MS = 650;

export function CameraFeed({ className, paused = false }) {
  const token = useMediaToken();
  const [src, setSrc] = useState(null);
  const [error, setError] = useState(false);
  const [lastOk, setLastOk] = useState(0);
  const [, tick] = useState(0);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!token || paused) return undefined;
    let alive = true;
    let timer;
    let failures = 0;

    const next = () => {
      if (!alive) return;
      if (document.hidden) {
        timer = setTimeout(next, 1500);
        return;
      }
      const url = mediaUrl('/printer/camera.jpg', token, { t: Date.now() });
      const img = new Image();
      img.onload = () => {
        if (!alive) return;
        failures = 0;
        setSrc(url);
        setError(false);
        setLastOk(Date.now());
        timer = setTimeout(next, INTERVAL_MS);
      };
      img.onerror = () => {
        if (!alive) return;
        failures += 1;
        if (failures > 2) setError(true);
        timer = setTimeout(next, Math.min(8000, 1000 * failures));
      };
      img.src = url;
    };
    next();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [token, paused]);

  // Atualiza o "há Xs" do selo
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const age = lastOk ? Math.round((Date.now() - lastOk) / 1000) : null;
  const live = age !== null && age < 4;

  return (
    <div ref={boxRef} className={cn('relative aspect-video w-full overflow-hidden bg-night', className)}>
      {src ? (
        <img src={src} alt="Câmera da impressora" className="h-full w-full object-contain" draggable={false} />
      ) : (
        <div className="flex h-full items-center justify-center text-sm text-on-night/60">
          {error ? 'Câmera indisponível' : 'Ligando a câmera…'}
        </div>
      )}

      <div className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-night/70 px-2.5 py-1 text-xs font-semibold text-on-night backdrop-blur">
        {error && !src ? (
          <FaVideoSlash size={11} />
        ) : (
          <span className={cn('h-2 w-2 rounded-full', live ? 'animate-pulse bg-filament' : 'bg-on-night/40')} />
        )}
        {live ? 'Ao vivo · ~2 fps' : age !== null ? `Última imagem há ${age}s` : 'Câmera'}
      </div>

      <button
        type="button"
        onClick={() => (document.fullscreenElement ? document.exitFullscreen() : boxRef.current?.requestFullscreen?.())}
        className="absolute bottom-3 right-3 rounded-full bg-night/70 p-2.5 text-on-night backdrop-blur hover:bg-night"
        aria-label="Tela cheia"
      >
        <FaExpand size={13} />
      </button>
    </div>
  );
}
