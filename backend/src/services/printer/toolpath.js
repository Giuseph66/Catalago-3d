// Converte o gcode de um job em segmentos de extrusão compactos para a simulação 3D.
// Lê o arquivo em streaming direto da U1 (há arquivos de 90 MB), guarda o byte de cada
// segmento para o front desenhar até virtual_sdcard.file_position, e mantém cache em disco.
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import { u1Get, u1FetchFile, U1Error } from './u1Client.js';

const CACHE_DIR = path.join(os.tmpdir(), 'neurelix-toolpath');
const FORMAT_VERSION = 2;
const MAX_SEGMENTS = 600000;
const SCALE = 50; // coordenadas em Int16, resolução 0,02 mm
const memoryCache = new Map(); // key -> Buffer gzip
const inflight = new Map();

fs.mkdirSync(CACHE_DIR, { recursive: true });

const WORD = /([XYZEIJ])\s*(-?\d*\.?\d+)/g;

class SegmentBuffer {
  constructor() {
    this.cap = 65536;
    this.coords = new Int16Array(this.cap * 4);
    this.tools = new Uint8Array(this.cap);
    this.offsets = new Uint32Array(this.cap);
    this.n = 0;
  }
  push(x1, y1, x2, y2, tool, offset) {
    if (this.n >= this.cap) {
      this.cap *= 2;
      const c = new Int16Array(this.cap * 4); c.set(this.coords); this.coords = c;
      const t = new Uint8Array(this.cap); t.set(this.tools); this.tools = t;
      const o = new Uint32Array(this.cap); o.set(this.offsets); this.offsets = o;
    }
    const i = this.n * 4;
    this.coords[i] = Math.round(x1 * SCALE);
    this.coords[i + 1] = Math.round(y1 * SCALE);
    this.coords[i + 2] = Math.round(x2 * SCALE);
    this.coords[i + 3] = Math.round(y2 * SCALE);
    this.tools[this.n] = tool;
    this.offsets[this.n] = offset;
    this.n += 1;
  }
}

const b64 = (typed, count, per = 1) =>
  Buffer.from(typed.buffer, typed.byteOffset, count * per * typed.BYTES_PER_ELEMENT).toString('base64');

async function parseGcode(filename, meta) {
  const res = await u1FetchFile('gcodes', filename, { timeout: 10 * 60 * 1000 });
  if (!res.ok) throw new U1Error(`Não consegui baixar o gcode (${res.status})`, 502);

  const size = meta.size || Number(res.headers.get('content-length')) || 0;
  // Arquivo grande: junta trechos curtos (curvas) e, se preciso, ignora preenchimento interno
  const estimatedMoves = size / 28;
  const minLen = Math.min(1.2, Math.max(0, (estimatedMoves / MAX_SEGMENTS) * 0.35));
  const skipSparseInfill = estimatedMoves > MAX_SEGMENTS * 1.5;

  const segs = new SegmentBuffer();
  const layers = [];
  let layer = { z: 0, start: 0, offset: 0 };
  let pendingZ = false;

  let absXY = true;
  let relE = false;
  let x = 0, y = 0, z = 0, e = 0;
  let tool = 0;
  let featureSkipped = false;
  // Trecho curto acumulado (mesma ferramenta, contínuo)
  let pend = null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = 0;

  const flush = () => {
    if (!pend) return;
    segs.push(pend.x1, pend.y1, pend.x2, pend.y2, pend.tool, pend.off);
    pend = null;
  };

  const extrude = (x1, y1, x2, y2, off) => {
    if (featureSkipped) return;
    if (x2 < minX) minX = x2; if (x2 > maxX) maxX = x2;
    if (y2 < minY) minY = y2; if (y2 > maxY) maxY = y2;
    if (z > maxZ) maxZ = z;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (pend && pend.tool === tool && pend.x2 === x1 && pend.y2 === y1 && (len < minLen || pend.len < minLen)) {
      pend.x2 = x2; pend.y2 = y2; pend.len += len; pend.off = off;
      if (pend.len >= minLen) flush();
      return;
    }
    flush();
    pend = { x1, y1, x2, y2, tool, off, len };
    if (len >= minLen) flush();
  };

  const startLayer = (newZ, offset) => {
    flush();
    if (segs.n > layer.start || layers.length === 0) {
      layers.push({ z: layer.z, start: layer.start, count: segs.n - layer.start, offset: layer.offset });
    }
    layer = { z: newZ, start: segs.n, offset };
  };

  const handleLine = (line, lineEnd) => {
    const c0 = line.charCodeAt(0);
    if (c0 === 59 /* ; */) {
      if (line.startsWith(';LAYER_CHANGE')) pendingZ = true;
      else if (pendingZ && line.startsWith(';Z:')) {
        pendingZ = false;
        startLayer(parseFloat(line.slice(3)) || z, lineEnd);
      } else if (line.startsWith(';TYPE:')) {
        featureSkipped = skipSparseInfill && /Sparse infill|Internal infill/i.test(line);
        flush();
      }
      return;
    }
    if (c0 === 84 /* T */) {
      const t = parseInt(line.slice(1), 10);
      if (t >= 0 && t < 16) { flush(); tool = t; }
      return;
    }
    if (c0 === 77 /* M */) {
      if (line.startsWith('M83')) relE = true;
      else if (line.startsWith('M82')) relE = false;
      return;
    }
    if (c0 !== 71 /* G */) return;
    const semi = line.indexOf(';');
    const code = semi >= 0 ? line.slice(0, semi) : line;
    const g = parseInt(code.slice(1), 10);
    if (g === 90) { absXY = true; return; }
    if (g === 91) { absXY = false; return; }
    if (g === 92) {
      WORD.lastIndex = 0;
      let m;
      while ((m = WORD.exec(code))) if (m[1] === 'E') e = parseFloat(m[2]);
      return;
    }
    if (g > 3) return;

    let nx = x, ny = y, nz = z, ne = null, I = 0, J = 0;
    WORD.lastIndex = 0;
    let m;
    while ((m = WORD.exec(code))) {
      const v = parseFloat(m[2]);
      switch (m[1]) {
        case 'X': nx = absXY ? v : x + v; break;
        case 'Y': ny = absXY ? v : y + v; break;
        case 'Z': nz = absXY ? v : z + v; break;
        case 'E': ne = v; break;
        case 'I': I = v; break;
        case 'J': J = v; break;
        default:
      }
    }
    let extruding = false;
    if (ne !== null) {
      extruding = relE ? ne > 0 : ne > e;
      e = relE ? e + ne : ne;
    }
    z = nz;
    if (extruding && (nx !== x || ny !== y)) {
      if (g === 2 || g === 3) {
        const cx = x + I, cy = y + J;
        const r = Math.hypot(x - cx, y - cy);
        const a0 = Math.atan2(y - cy, x - cx);
        let sweep = Math.atan2(ny - cy, nx - cx) - a0;
        if (g === 2 && sweep >= 0) sweep -= Math.PI * 2;
        if (g === 3 && sweep <= 0) sweep += Math.PI * 2;
        const steps = Math.min(32, Math.max(2, Math.ceil((Math.abs(sweep) * r) / 1.5)));
        let px = x, py = y;
        for (let i = 1; i <= steps; i += 1) {
          const a = a0 + (sweep * i) / steps;
          const qx = i === steps ? nx : cx + r * Math.cos(a);
          const qy = i === steps ? ny : cy + r * Math.sin(a);
          extrude(px, py, qx, qy, lineEnd);
          px = qx; py = qy;
        }
      } else {
        extrude(x, y, nx, ny, lineEnd);
      }
    } else if (nx !== x || ny !== y) {
      flush();
    }
    x = nx; y = ny;
  };

  // Separa linhas mantendo o byte exato de cada uma (comparável com file_position)
  let offset = 0;
  let rest = Buffer.alloc(0);
  for await (const chunk of res.body) {
    const buf = rest.length ? Buffer.concat([rest, Buffer.from(chunk)]) : Buffer.from(chunk);
    let lineStart = 0;
    let nl;
    while ((nl = buf.indexOf(10, lineStart)) !== -1) {
      let end = nl;
      if (end > lineStart && buf[end - 1] === 13) end -= 1;
      const line = buf.toString('latin1', lineStart, end).trimStart();
      if (line) handleLine(line, offset + nl + 1);
      lineStart = nl + 1;
    }
    offset += lineStart;
    rest = buf.subarray(lineStart);
  }
  if (rest.length) handleLine(rest.toString('latin1').trimStart(), offset + rest.length);
  startLayer(z, offset);

  const colors = String(meta.filament_colour || '')
    .split(';')
    .map((c) => c.trim().replace(/^#?([0-9a-f]{6}).*$/i, '#$1'))
    .filter((c) => /^#[0-9a-f]{6}$/i.test(c));

  return {
    version: FORMAT_VERSION,
    filename,
    modified: meta.modified,
    size,
    scale: SCALE,
    segments: segs.n,
    simplified: minLen > 0,
    skippedSparseInfill: skipSparseInfill,
    bounds: { minX, minY, maxX, maxY, maxZ },
    colors,
    layers: layers.filter((l) => l.count > 0),
    coords: b64(segs.coords, segs.n, 4),
    tools: b64(segs.tools, segs.n),
    offsets: b64(segs.offsets, segs.n),
  };
}

const cacheFile = (key) => path.join(CACHE_DIR, crypto.createHash('sha1').update(key).digest('hex') + '.json.gz');

// Devolve o JSON já compactado em gzip (Buffer)
export async function getToolpathGzip(filename) {
  const meta = await u1Get(`/server/files/metadata?filename=${encodeURIComponent(filename)}`, { timeout: 8000 });
  const key = `${FORMAT_VERSION}|${filename}|${meta.modified}`;
  if (memoryCache.has(key)) return memoryCache.get(key);

  const file = cacheFile(key);
  if (fs.existsSync(file)) {
    const buf = fs.readFileSync(file);
    remember(key, buf);
    return buf;
  }

  if (!inflight.has(key)) {
    inflight.set(
      key,
      (async () => {
        const started = Date.now();
        const data = await parseGcode(filename, meta);
        const gz = zlib.gzipSync(JSON.stringify(data), { level: 6 });
        fs.writeFileSync(file, gz);
        remember(key, gz);
        console.log(`🧭 Toolpath ${filename}: ${data.segments} segmentos, ${data.layers.length} camadas, ${(gz.length / 1e6).toFixed(1)} MB gz em ${Date.now() - started} ms`);
        return gz;
      })().finally(() => inflight.delete(key))
    );
  }
  return inflight.get(key);
}

function remember(key, buf) {
  memoryCache.set(key, buf);
  while (memoryCache.size > 4) memoryCache.delete(memoryCache.keys().next().value);
}
