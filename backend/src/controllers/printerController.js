import { u1Get, u1Post, u1FetchFile, U1_DRY_RUN, U1_BASE, U1Error } from '../services/printer/u1Client.js';
import { u1Monitor } from '../services/printer/u1Monitor.js';
import { getCameraFrame, wakeCamera } from '../services/printer/camera.js';
import { getToolpathGzip } from '../services/printer/toolpath.js';
import { signMediaToken } from '../middleware/auth.js';

const fail = (res, error) => {
  const status = error instanceof U1Error ? error.status : 500;
  if (!(error instanceof U1Error)) console.error('🖨️  Erro impressora:', error);
  res.status(status).json({ error: error.message, code: error.code });
};

// ---------- Leitura ----------

export const getMediaToken = (req, res) => {
  res.json({ token: signMediaToken(req.user) });
};

export const getStatus = (req, res) => {
  u1Monitor.touchViewer();
  res.json({ ...u1Monitor.snapshot(), dryRun: U1_DRY_RUN });
};

let infoCache = { at: 0, data: null };
export const getInfo = async (req, res) => {
  try {
    if (Date.now() - infoCache.at > 60000 || !infoCache.data) {
      const [system, printer, server, totals] = await Promise.all([
        u1Get('/machine/system_info'),
        u1Get('/printer/info'),
        u1Get('/server/info'),
        u1Get('/server/history/totals'),
      ]);
      const s = system.system_info;
      infoCache = {
        at: Date.now(),
        data: {
          host: U1_BASE.replace(/^https?:\/\//, ''),
          product: s.product_info,
          cpu: { count: s.cpu_info?.cpu_count, arch: s.cpu_info?.processor, memoryKb: s.cpu_info?.total_memory },
          os: { distribution: s.distribution?.name, kernel: s.distribution?.kernel_version },
          network: Object.fromEntries(
            Object.entries(s.network || {}).map(([k, v]) => [k, v.ip_addresses?.find((ip) => ip.family === 'ipv4')?.address])
          ),
          klipper: { state: printer.state, message: printer.state_message, version: printer.software_version, hostname: printer.hostname },
          moonraker: { version: server.moonraker_version, api: server.api_version_string, warnings: server.warnings },
          totals: totals.job_totals,
        },
      };
    }
    res.json(infoCache.data);
  } catch (error) {
    fail(res, error);
  }
};

export const getFiles = async (req, res) => {
  try {
    const files = await u1Get('/server/files/list?root=gcodes');
    files.sort((a, b) => b.modified - a.modified);
    res.json(files.filter((f) => !f.path.startsWith('.')).slice(0, 300));
  } catch (error) {
    fail(res, error);
  }
};

const metaCache = new Map();
const getMetadata = async (filename) => {
  const hit = metaCache.get(filename);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;
  const data = await u1Get(`/server/files/metadata?filename=${encodeURIComponent(filename)}`);
  metaCache.set(filename, { at: Date.now(), data });
  if (metaCache.size > 500) metaCache.delete(metaCache.keys().next().value);
  return data;
};

export const getFileMetadata = async (req, res) => {
  try {
    res.json(await getMetadata(String(req.query.filename || '')));
  } catch (error) {
    fail(res, error);
  }
};

export const getHistory = async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 30, 200);
    const start = Number(req.query.start) || 0;
    const data = await u1Get(`/server/history/list?limit=${limit}&start=${start}&order=desc`);
    res.json(data);
  } catch (error) {
    fail(res, error);
  }
};

export const getConsole = async (req, res) => {
  try {
    const count = Math.min(Number(req.query.count) || 60, 300);
    const data = await u1Get(`/server/gcode_store?count=${count}`);
    res.json(data.gcode_store || []);
  } catch (error) {
    fail(res, error);
  }
};

// Miniatura do gcode (gerada pelo fatiador). ?file=<gcode> [&size=300]
export const getThumbnail = async (req, res) => {
  try {
    const file = String(req.query.file || '');
    if (!file || file.includes('..')) return res.status(400).json({ error: 'Arquivo inválido' });
    const meta = await getMetadata(file);
    const thumbs = [...(meta.thumbnails || [])].sort((a, b) => b.width - a.width);
    const wanted = Number(req.query.size) || 300;
    const thumb = thumbs.find((t) => t.width <= wanted) || thumbs[0];
    if (!thumb) return res.status(404).json({ error: 'Sem miniatura' });
    const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : '';
    const upstream = await u1FetchFile('gcodes', dir + thumb.relative_path);
    if (!upstream.ok) return res.status(404).json({ error: 'Miniatura não encontrada' });
    res.set('Content-Type', upstream.headers.get('content-type') || 'image/png');
    res.set('Cache-Control', 'private, max-age=300');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    fail(res, error);
  }
};

export const getCameraSnapshot = async (req, res) => {
  try {
    u1Monitor.touchViewer();
    const frame = await getCameraFrame();
    if (!frame) return res.status(503).json({ error: 'Câmera ainda ligando, tente em alguns segundos' });
    res.set('Content-Type', 'image/jpeg');
    res.set('Cache-Control', 'no-store');
    res.set('X-Frame-Age', String(Math.max(0, Math.round(frame.ageMs))));
    res.set('Access-Control-Expose-Headers', 'X-Frame-Age');
    res.send(frame.buffer);
  } catch (error) {
    fail(res, error);
  }
};

export const postCameraWake = async (req, res) => {
  res.json({ ok: await wakeCamera(true) });
};

export const getToolpath = async (req, res) => {
  try {
    const file = String(req.query.file || '');
    if (!file || file.includes('..')) return res.status(400).json({ error: 'Arquivo inválido' });
    const gz = await getToolpathGzip(file);
    res.set('Content-Type', 'application/json');
    res.set('Content-Encoding', 'gzip');
    // Nomes de arquivo se repetem ao refatiar: o navegador não guarda (o servidor já tem cache por data)
    res.set('Cache-Control', 'no-store');
    res.send(gz);
  } catch (error) {
    fail(res, error);
  }
};

// ---------- Comandos ----------
// Lista fechada de ações. Travas de estado no servidor, não só na interface.

const ACTIVE = ['printing', 'paused'];

// Ferramentas do gcode que realmente extrudam (peso > 0 no metadata do fatiador)
export const usedTools = (meta) => {
  const weights = Array.isArray(meta?.filament_weight) ? meta.filament_weight : [];
  const used = weights.map((w, i) => (w > 0 ? i : -1)).filter((i) => i >= 0);
  if (used.length) return used;
  return String(meta?.filament_type || '').split(';').filter(Boolean).length <= 1 ? [0] : [];
};
const HEATERS = { extruder: 300, extruder1: 300, extruder2: 300, extruder3: 300, heater_bed: 110 };
const clampInt = (v, min, max) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < min || n > max) throw new U1Error(`Valor fora do intervalo ${min}–${max}`, 400);
  return n;
};

/**
 * Comandos que a tela da U1 envia antes de imprimir um arquivo local (visto no gui.log,
 * inclusive jobs de 3 e 4 cores):
 *   SET_PRINT_EXTRUDER_MAP CONFIG_EXTRUDER=<ferramenta do gcode> MAP_EXTRUDER=<cabeça física>  (uma linha por ferramenta, num script só)
 *   SET_PRINT_USED_EXTRUDERS EXTRUDERS=<cabeças físicas em ordem crescente, separadas por vírgula>
 *   SET_PRINT_PREFERENCES BED_LEVEL=0|1 FLOW_CALIBRATE=0 SHAPER_CALIBRATE=0 TIME_LAPSE_CAMERA=0|1
 *   printer.print.start
 * Ex.: 4 cores → MAP 0→0, 1→2, 2→1, 3→3 e EXTRUDERS=0,1,2,3.
 *
 * @param tools  ferramentas do gcode que extrudam (usedTools)
 * @param map    { [ferramenta]: cabeça física 0–3 }
 * @param loaded [bool x4] cabeças com filamento carregado
 */
export function buildStartScripts({ tools, map, loaded, timelapse, bedLevel }) {
  if (!tools.length) throw new U1Error('Não foi possível identificar as cores usadas no arquivo', 422);
  if (!map || typeof map !== 'object') throw new U1Error('Escolha a cabeça de cada cor do arquivo', 400);
  const pairs = tools.map((tool) => {
    if (map[tool] === undefined || map[tool] === null) throw new U1Error(`Falta escolher a cabeça da cor T${tool + 1} do arquivo`, 400);
    return [tool, clampInt(map[tool], 0, 3)];
  });
  const heads = pairs.map(([, h]) => h);
  if (new Set(heads).size !== heads.length) throw new U1Error('Duas cores do arquivo apontam para a mesma cabeça', 400);
  const empty = heads.filter((h) => !loaded[h]);
  if (empty.length) throw new U1Error(`Cabeça sem filamento: ${empty.map((h) => `T${h + 1}`).join(', ')}`, 409);
  return [
    pairs.map(([tool, h]) => `SET_PRINT_EXTRUDER_MAP CONFIG_EXTRUDER=${tool} MAP_EXTRUDER=${h}`).join('\n'),
    `SET_PRINT_USED_EXTRUDERS EXTRUDERS=${[...heads].sort((a, b) => a - b).join(',')}`,
    `SET_PRINT_PREFERENCES BED_LEVEL=${bedLevel ? 1 : 0} FLOW_CALIBRATE=0 SHAPER_CALIBRATE=0 TIME_LAPSE_CAMERA=${timelapse ? 1 : 0}`,
  ];
}

const gcode = (script) => ({ kind: 'gcode', script });
const endpoint = (path) => ({ kind: 'post', path });

const ACTIONS = {
  pause: { needs: ['printing'], build: () => endpoint('/printer/print/pause') },
  resume: { needs: ['paused'], build: () => endpoint('/printer/print/resume') },
  cancel: { needs: ACTIVE, confirm: true, build: () => endpoint('/printer/print/cancel') },
  // Cancela uma peça da mesa (Klipper exclude_object). O nome precisa existir na lista da
  // impressora; a última peça restante não pode ser excluída (use cancelar impressão).
  exclude: {
    needs: ACTIVE,
    confirm: true,
    build: async ({ name }) => {
      const eo = (await u1Monitor.fresh()).status?.exclude_object;
      const wanted = String(name || '').trim().toUpperCase();
      const names = (eo?.objects || []).map((o) => o.name);
      if (!names.includes(wanted)) throw new U1Error('Peça não encontrada na impressão atual', 404);
      const excluded = eo.excluded_objects || [];
      if (excluded.includes(wanted)) throw new U1Error('Essa peça já foi cancelada', 409);
      if (names.filter((n) => !excluded.includes(n)).length <= 1) {
        throw new U1Error('É a última peça da mesa: use "Cancelar impressão"', 409);
      }
      return gcode(`EXCLUDE_OBJECT NAME=${wanted}`);
    },
  },
  estop: { confirm: 'PARAR', build: () => endpoint('/printer/emergency_stop') },
  firmware_restart: { blockWhen: ACTIVE, confirm: true, build: () => endpoint('/printer/firmware_restart') },
  start: {
    blockWhen: ACTIVE,
    confirm: true,
    build: async ({ filename, map, head, timelapse, bedLevel }) => {
      if (!filename || String(filename).includes('..')) throw new U1Error('Arquivo inválido', 400);
      const meta = await getMetadata(filename);
      const tools = usedTools(meta);
      const task = (await u1Monitor.fresh()).status?.print_task_config;
      const loaded = [0, 1, 2, 3].map((i) => Boolean(task?.filament_exist?.[i]));
      // `head` (uma cabeça) continua aceito para jobs de uma cor.
      const toolMap = map ?? (tools.length === 1 && head !== undefined ? { [tools[0]]: head } : null);
      return {
        kind: 'sequence',
        scripts: buildStartScripts({ tools, map: toolMap, loaded, timelapse, bedLevel }),
        path: `/printer/print/start?filename=${encodeURIComponent(filename)}`,
      };
    },
  },
  home: { blockWhen: ACTIVE, build: () => gcode('G28') },
  temperature: {
    build: ({ heater, target }) => {
      if (!(heater in HEATERS)) throw new U1Error('Aquecedor desconhecido', 400);
      return gcode(`SET_HEATER_TEMPERATURE HEATER=${heater} TARGET=${clampInt(target, 0, HEATERS[heater])}`);
    },
  },
  led: { build: ({ on }) => gcode(`SET_LED LED=cavity_led WHITE=${on ? 1 : 0}`) },
  speed: { needs: ACTIVE, build: ({ percent }) => gcode(`M220 S${clampInt(percent, 10, 300)}`) },
  flow: { needs: ACTIVE, build: ({ percent }) => gcode(`M221 S${clampInt(percent, 50, 150)}`) },
  fan: { build: ({ percent }) => gcode(`M106 S${Math.round((clampInt(percent, 0, 100) * 255) / 100)}`) },
  cooldown: { blockWhen: ACTIVE, confirm: true, build: () => gcode('TURN_OFF_HEATERS') },
  console: {
    confirm: true,
    build: ({ script }) => {
      const s = String(script || '').trim();
      if (!s || s.length > 500) throw new U1Error('Comando vazio ou longo demais', 400);
      return gcode(s);
    },
  },
};

export const postAction = async (req, res) => {
  const { action, confirm, ...params } = req.body || {};
  const def = ACTIONS[action];
  if (!def) return res.status(400).json({ error: 'Ação desconhecida' });

  try {
    if (def.confirm === true && confirm !== true) throw new U1Error('Ação precisa de confirmação', 400);
    if (typeof def.confirm === 'string' && confirm !== def.confirm) throw new U1Error(`Digite ${def.confirm} para confirmar`, 400);

    const command = await def.build(params);

    const snap = await u1Monitor.fresh();
    if (!snap.online && action !== 'estop') throw new U1Error('Impressora offline', 504, 'OFFLINE');
    const state = snap.status?.print_stats?.state;
    if (def.needs && !def.needs.includes(state)) throw new U1Error(`Indisponível com a impressora em "${state}"`, 409);
    if (def.blockWhen && def.blockWhen.includes(state)) throw new U1Error(`Bloqueado: impressora em "${state}"`, 409);

    const who = req.user?.email || req.user?.id || '?';
    const label =
      command.kind === 'gcode' ? command.script : command.kind === 'sequence' ? [...command.scripts, command.path].join(' | ') : command.path;
    console.log(`🖨️  U1 ação [${action}] por ${who}: ${label}${U1_DRY_RUN ? ' (DRY RUN)' : ''}`);

    if (U1_DRY_RUN) return res.json({ ok: true, dryRun: true, command: label });

    const runScript = (script) =>
      u1Post(`/printer/gcode/script?script=${encodeURIComponent(script)}`, undefined, { timeout: 60000 });
    if (command.kind === 'gcode') {
      await runScript(command.script);
    } else if (command.kind === 'sequence') {
      for (const script of command.scripts) await runScript(script);
      await u1Post(command.path, undefined, { timeout: 30000 });
    } else {
      await u1Post(command.path, undefined, { timeout: 30000 });
    }
    setTimeout(() => u1Monitor.poll(), 300);
    res.json({ ok: true, command: label });
  } catch (error) {
    fail(res, error);
  }
};
