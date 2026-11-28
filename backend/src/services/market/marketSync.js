// Liga timelapses da U1 às impressões concluídas do histórico e grava em market_posts.
// Nome do timelapse = "<gcode sem extensão>_<início do job em UTC AAAAMMDDhhmmss>.mp4"
// (verificado: job 0002B0 começou 2026-07-06 15:23:27 UTC → ..._20260706152327.mp4).
import db from '../../config/database.js';
import { u1Get } from '../printer/u1Client.js';

const SYNC_THROTTLE_MS = 60 * 1000;
const PAGE = 300;
const MAX_JOBS = 3000;

let lastSyncAt = 0;
let lastResult = null;
let inflight = null;

const pad = (n) => String(n).padStart(2, '0');
const utcStamp = (seconds) => {
  const d = new Date(Math.floor(seconds) * 1000);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
};
const stampToSeconds = (s) =>
  Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14)) / 1000;

export const gcodeBase = (filename) => {
  const name = String(filename).split('/').pop();
  return name.replace(/\.(gcode|g|gco|bgcode)$/i, '');
};

const META_KEYS = [
  'estimated_time', 'layer_count', 'object_height', 'layer_height', 'first_layer_height',
  'first_layer_extr_temp', 'first_layer_bed_temp', 'nozzle_diameter', 'filament_name',
  'filament_type', 'filament_colour', 'filament_weight', 'filament_weight_total', 'filament_total',
  'slicer', 'slicer_version', 'thumbnails',
];

export const buildJobData = (job, timelapse) => ({
  jobId: job.job_id,
  filename: job.filename,
  status: job.status,
  startTime: job.start_time,
  endTime: job.end_time,
  printDuration: job.print_duration,
  totalDuration: job.total_duration,
  filamentUsedMm: job.filament_used,
  gcodeExists: job.exists !== false,
  timelapseSize: timelapse?.size ?? null,
  metadata: Object.fromEntries(META_KEYS.filter((k) => job.metadata?.[k] !== undefined).map((k) => [k, job.metadata[k]])),
});

const upsert = db.prepare(`
  INSERT INTO market_posts (jobId, gcodeFile, timelapseFile, coverFile, jobData, printedAt)
  VALUES (@jobId, @gcodeFile, @timelapseFile, @coverFile, @jobData, @printedAt)
  ON CONFLICT(jobId) DO UPDATE SET
    timelapseFile = COALESCE(excluded.timelapseFile, market_posts.timelapseFile),
    coverFile = COALESCE(excluded.coverFile, market_posts.coverFile),
    jobData = excluded.jobData
`);

export const upsertJob = (job, timelapse, cover) =>
  upsert.run({
    jobId: job.job_id,
    gcodeFile: job.filename,
    timelapseFile: timelapse?.filename || null,
    coverFile: cover?.filename || null,
    jobData: JSON.stringify(buildJobData(job, timelapse)),
    printedAt: job.end_time ? new Date(job.end_time * 1000).toISOString() : null,
  });

async function runSync() {
  const started = Date.now();
  const dir = await u1Get('/server/files/directory?path=camera', { timeout: 10000 });
  const files = new Map(dir.files.map((f) => [f.filename, f]));

  const timelapses = new Map(); // "base|stamp" -> arquivo
  let oldest = Infinity;
  for (const f of dir.files) {
    const m = /^(.*)_(\d{14})\.mp4$/.exec(f.filename);
    if (!m) continue;
    timelapses.set(`${m[1]}|${m[2]}`, f);
    oldest = Math.min(oldest, stampToSeconds(m[2]));
  }

  let matched = 0;
  let scanned = 0;
  const tx = db.transaction((rows) => rows.forEach(([job, tl, cover]) => upsertJob(job, tl, cover)));

  for (let start = 0; start < MAX_JOBS; start += PAGE) {
    const page = await u1Get(`/server/history/list?limit=${PAGE}&start=${start}&order=desc`, { timeout: 15000 });
    const jobs = page.jobs || [];
    scanned += jobs.length;
    const rows = [];
    for (const job of jobs) {
      if (job.status !== 'completed' || !job.start_time) continue;
      const base = gcodeBase(job.filename);
      let tl = null;
      for (const delta of [0, -1, 1, -2, 2]) {
        tl = timelapses.get(`${base}|${utcStamp(job.start_time + delta)}`);
        if (tl) break;
      }
      if (!tl) continue;
      const cover = files.get(tl.filename.replace(/\.mp4$/, '.jpg'));
      rows.push([job, tl, cover]);
    }
    tx(rows);
    matched += rows.length;
    const last = jobs[jobs.length - 1];
    if (jobs.length < PAGE || !last || last.start_time < oldest - 86400) break;
  }

  return { matched, scanned, timelapses: timelapses.size, ms: Date.now() - started, at: new Date().toISOString() };
}

export async function syncMarket({ force = false } = {}) {
  if (!force && lastResult && Date.now() - lastSyncAt < SYNC_THROTTLE_MS) return { ...lastResult, cached: true };
  inflight ??= runSync()
    .then((result) => {
      lastSyncAt = Date.now();
      lastResult = result;
      return result;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export const getLastSync = () => lastResult;

// O mp4 aparece uns 30 s depois do fim do job: tenta duas vezes
export function scheduleMarketSyncAfterJob() {
  for (const delay of [45000, 180000]) {
    setTimeout(() => syncMarket({ force: true }).catch((e) => console.warn('Market sync:', e.message)), delay);
  }
}
