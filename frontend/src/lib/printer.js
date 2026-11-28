import { useEffect, useState } from 'react';
import api, { API_URL } from '../services/api';

// <img>/<video> não mandam o header Authorization: usam um token curto de mídia (?mt=)
let mediaToken = null;
let mediaTokenAt = 0;
let pending = null;
const TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

export function fetchMediaToken() {
  if (mediaToken && Date.now() - mediaTokenAt < TOKEN_TTL_MS) return Promise.resolve(mediaToken);
  pending ??= api
    .get('/printer/media-token')
    .then((res) => {
      mediaToken = res.data.token;
      mediaTokenAt = Date.now();
      return mediaToken;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

export function useMediaToken() {
  const [token, setToken] = useState(mediaToken);
  useEffect(() => {
    let alive = true;
    fetchMediaToken()
      .then((t) => alive && setToken(t))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return token;
}

export function mediaUrl(path, token, params = {}) {
  const qs = new URLSearchParams({ ...params, ...(token ? { mt: token } : {}) });
  return `${API_URL}${path}?${qs}`;
}

export const STATE_LABELS = {
  printing: 'Imprimindo',
  paused: 'Pausada',
  complete: 'Concluída',
  cancelled: 'Cancelada',
  error: 'Erro',
  standby: 'Livre',
};

export const STATE_TONES = {
  printing: 'bg-filament text-white',
  paused: 'bg-warning text-ink',
  complete: 'bg-success text-white',
  cancelled: 'bg-gray-500 text-white',
  error: 'bg-danger text-white',
  standby: 'bg-ink/10 text-ink',
  offline: 'bg-danger-soft text-danger',
};

export const HEATER_LABELS = {
  heater_bed: 'Mesa',
  extruder: 'T1',
  extruder1: 'T2',
  extruder2: 'T3',
  extruder3: 'T4',
};

export const EXTRUDERS = ['extruder', 'extruder1', 'extruder2', 'extruder3'];

export function formatDuration(seconds) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const s = Math.round(seconds);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, '0')}min`;
  if (m) return `${m}min`;
  return `${s}s`;
}

export const rgbaToHex = (rgba) => `#${String(rgba || '').slice(0, 6) || '999999'}`;

// "Meshy_AI_Sunset Sage_1783085958_generate_PLA_3h45m.gcode" -> "Sunset Sage"
export function prettyJobName(gcodeFile) {
  const base = String(gcodeFile || '')
    .split('/')
    .pop()
    .replace(/\.(gcode|g|gco|bgcode)$/i, '')
    .replace(/_(PLA|PETG|ABS|ASA|TPU|PA|PC|PLA-CF|PETG-CF)(_.*)?$/i, '')
    .replace(/^Meshy_AI_/i, '')
    .replace(/_\d{6,}_generate$/i, '')
    .replace(/_+/g, ' ')
    .trim();
  return base.charAt(0).toUpperCase() + base.slice(1);
}

// Nome da peça no exclude_object: "DRAGON1_FRONT_50X150.STL_ID_0_COPY_1" -> "Dragon1 front 50x150 · cópia 2"
// IDs diferentes do mesmo modelo (ex.: moldura e flor) ganham número: "Sakura framed (2)"
export function objectLabel(name) {
  const m = /^(.*?)(?:\.(?:STL|3MF|OBJ|STEP))?_ID_(\d+)_COPY_(\d+)$/i.exec(name || '');
  const base = (m ? m[1] : name || '').replace(/_/g, ' ').toLowerCase();
  let pretty = base.charAt(0).toUpperCase() + base.slice(1);
  if (m && Number(m[2]) > 0) pretty += ` (${Number(m[2]) + 1})`;
  if (m && Number(m[3]) > 0) pretty += ` · cópia ${Number(m[3]) + 1}`;
  return pretty;
}

export function apiError(error, fallback = 'Algo deu errado') {
  return error?.response?.data?.error || error?.message || fallback;
}
