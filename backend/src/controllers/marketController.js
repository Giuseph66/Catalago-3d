import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { fileURLToPath } from 'url';
import { v4 as uuidv4 } from 'uuid';
import db from '../config/database.js';
import { getMediaType } from '../utils/helpers.js';
import { u1Get, u1FetchFile, U1Error } from '../services/printer/u1Client.js';
import { u1Monitor } from '../services/printer/u1Monitor.js';
import { captureFreshFrame } from '../services/printer/camera.js';
import { syncMarket, getLastSync, upsertJob, gcodeBase } from '../services/market/marketSync.js';
import { startAiJob, getAiJob } from '../services/market/marketAi.js';
import { buildProductDraft, createProductFromPost } from '../services/market/productFromPost.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Absoluto: em produção UPLOAD_DIR=./uploads e res.sendFile recusa caminho relativo
// (era o "vídeo indisponível" em posts já aprovados)
const uploadDir = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '../../uploads'));
const marketDir = path.join(uploadDir, 'market');
fs.mkdirSync(marketDir, { recursive: true });

const STATUSES = ['NOVO', 'APROVADO', 'PUBLICADO', 'DESCARTADO'];

const fail = (res, error) => {
  const status = error instanceof U1Error ? error.status : error.status || 500;
  if (status >= 500 && !(error instanceof U1Error)) console.error('🛍️  Erro market:', error);
  res.status(status).json({ error: error.message, code: error.code });
};

// Mesma regra do upload de mídia: BASE_URL > X-Forwarded-Host > host
const baseUrl = (req) => {
  let base = process.env.BASE_URL;
  if (!base) {
    const fwdHost = req.get('X-Forwarded-Host');
    const proto = req.get('X-Forwarded-Proto') || req.protocol;
    base = `${proto}://${fwdHost || req.get('host')}`;
  }
  return base.replace(/\/api\/?$/, '');
};

const parseJson = (value, fallback) => {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
};

const hydrate = (row) =>
  row && {
    ...row,
    fotos: parseJson(row.fotos, []),
    jobData: parseJson(row.jobData, {}),
  };

const getRow = (id) => {
  const row = db
    .prepare(
      `SELECT m.*, p.nome AS produtoNome, p.slug AS produtoSlug
       FROM market_posts m LEFT JOIN products p ON p.id = m.produtoId WHERE m.id = ?`
    )
    .get(id);
  if (!row) {
    const err = new Error('Post não encontrado');
    err.status = 404;
    throw err;
  }
  return hydrate(row);
};

// ---------- Sugestão de produto pelo nome do arquivo ----------

const STOP = new Set([
  'meshy', 'ai', 'generate', 'pla', 'petg', 'abs', 'asa', 'tpu', 'pa', 'cf', 'gf', 'pc', 'silk', 'matte',
  'basic', 'v', 'copy', 'copia', 'final', 'de', 'da', 'do', 'the', 'a', 'o', 'and', 'e', 'in', 'of', 'com',
]);
const normalize = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
const tokens = (s) =>
  normalize(s)
    .split(/[^a-z0-9а-я]+/i)
    .filter((t) => t.length > 1 && !STOP.has(t) && !/^\d+$/.test(t) && !/^\d+[hms]\d*/.test(t) && !/^v\d+$/.test(t));

export const prettyName = (gcodeFile) => {
  const words = gcodeBase(gcodeFile)
    .replace(/_(PLA|PETG|ABS|ASA|TPU|PA|PC|PLA-CF|PETG-CF)(_.*)?$/i, '')
    .replace(/^Meshy_AI_/i, '')
    .replace(/_\d{6,}_generate$/i, '')
    .replace(/[_]+/g, ' ')
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const suggestProducts = (gcodeFile, limit = 5) => {
  const wanted = new Set(tokens(prettyName(gcodeFile)));
  if (!wanted.size) return [];
  return db
    .prepare("SELECT id, nome, slug, preco, status, material FROM products")
    .all()
    .map((p) => {
      const pt = tokens(p.nome);
      const hits = pt.filter((t) => wanted.has(t) || [...wanted].some((w) => w.length > 3 && (w.startsWith(t) || t.startsWith(w))));
      return { ...p, score: hits.length / Math.max(1, Math.min(pt.length, wanted.size)) };
    })
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
};

// ---------- Rotas ----------

export const listPosts = async (req, res) => {
  let sync = getLastSync();
  let syncError = null;
  const hasRows = db.prepare('SELECT 1 FROM market_posts LIMIT 1').get();
  const force = req.query.sync === '1';
  if (force || !hasRows) {
    // Pedido explícito ou primeira vez: espera a sincronização
    try {
      sync = await Promise.race([
        syncMarket({ force }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Sincronização demorou; mostrando o que já está salvo')), 20000)),
      ]);
    } catch (error) {
      syncError = error.message;
    }
  } else {
    // Resposta imediata do banco; atualiza em segundo plano para a próxima visita
    syncMarket().catch(() => {});
  }

  const status = String(req.query.status || '');
  const rows = db
    .prepare(
      `SELECT m.*, p.nome AS produtoNome, p.slug AS produtoSlug
       FROM market_posts m LEFT JOIN products p ON p.id = m.produtoId
       ${STATUSES.includes(status) ? 'WHERE m.status = ?' : ''}
       ORDER BY m.printedAt DESC`
    )
    .all(...(STATUSES.includes(status) ? [status] : []))
    .map(hydrate);

  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of db.prepare('SELECT status, COUNT(*) c FROM market_posts GROUP BY status').all()) counts[r.status] = r.c;

  const task = u1Monitor.status?.print_task_config;
  res.json({
    posts: rows,
    counts,
    sync,
    syncError,
    printerOnline: u1Monitor.online,
    timelapseEnabled: task ? Boolean(task.time_lapse_camera) : null,
  });
};

// Impressões concluídas recentes que não têm timelapse (para criar post mesmo assim)
export const listCandidates = async (req, res) => {
  try {
    const data = await u1Get('/server/history/list?limit=80&order=desc');
    const existing = new Set(db.prepare('SELECT jobId FROM market_posts').all().map((r) => r.jobId));
    const jobs = (data.jobs || [])
      .filter((j) => j.status === 'completed' && !existing.has(j.job_id))
      .map((j) => ({
        jobId: j.job_id,
        filename: j.filename,
        nome: prettyName(j.filename),
        endTime: j.end_time,
        printDuration: j.print_duration,
        exists: j.exists !== false,
        weight: j.metadata?.filament_weight_total ?? null,
      }));
    res.json(jobs);
  } catch (error) {
    fail(res, error);
  }
};

export const createFromJob = async (req, res) => {
  try {
    const jobId = String(req.body?.jobId || '');
    if (!/^[0-9A-F]+$/i.test(jobId)) return res.status(400).json({ error: 'jobId inválido' });
    const { job } = await u1Get(`/server/history/job?uid=${jobId}`);
    if (job.status !== 'completed') return res.status(409).json({ error: 'Só impressões concluídas' });
    upsertJob(job, null, null);
    const row = db.prepare('SELECT id FROM market_posts WHERE jobId = ?').get(jobId);
    res.status(201).json(getRow(row.id));
  } catch (error) {
    fail(res, error);
  }
};

export const getPost = (req, res) => {
  try {
    const post = getRow(req.params.id);
    const produto = post.produtoId
      ? db.prepare('SELECT * FROM products WHERE id = ?').get(post.produtoId)
      : null;
    if (produto) {
      produto.categorias = parseJson(produto.categorias, []);
      produto.tags = parseJson(produto.tags, []);
      produto.media = db.prepare('SELECT * FROM media WHERE produtoId = ? ORDER BY ordem').all(produto.id);
    }
    const config = Object.fromEntries(db.prepare('SELECT chave, valor FROM config').all().map((r) => [r.chave, r.valor]));
    const types = String(post.jobData?.metadata?.filament_type || '').split(';').filter(Boolean);
    const filamentos = types.length
      ? db
          .prepare(`SELECT id, nome, cor, tipoMaterial, marca, custoPorGrama FROM filaments WHERE UPPER(tipoMaterial) IN (${types.map(() => '?').join(',')})`)
          .all(...types.map((t) => t.toUpperCase()))
      : [];
    res.json({
      post,
      produto,
      sugestoes: suggestProducts(post.gcodeFile),
      nomeSugerido: prettyName(post.gcodeFile),
      filamentos,
      config: {
        whatsappNumero: config.whatsappNumero || '',
        localizacao: config.localizacao || '',
        linkLojaMercadoLivre: config.linkLojaMercadoLivre || '',
        precoPorGrama: Number(config.precoPorGrama) || null,
      },
    });
  } catch (error) {
    fail(res, error);
  }
};

export const updatePost = (req, res) => {
  try {
    const post = getRow(req.params.id);
    const body = req.body || {};
    const next = {
      titulo: body.titulo ?? post.titulo,
      legenda: body.legenda ?? post.legenda,
      descricao: body.descricao ?? post.descricao,
      hashtags: body.hashtags ?? post.hashtags,
      produtoId: body.produtoId === undefined ? post.produtoId : body.produtoId || null,
      status: STATUSES.includes(body.status) ? body.status : post.status,
      fotos: Array.isArray(body.fotos) ? JSON.stringify(body.fotos) : JSON.stringify(post.fotos),
      // Preço do post, independente de produto ('' ou null limpa)
      preco:
        body.preco === undefined
          ? post.preco
          : body.preco === '' || body.preco === null
            ? null
            : Number.isFinite(Number(body.preco)) && Number(body.preco) >= 0
              ? Number(body.preco)
              : post.preco,
    };
    if (next.produtoId && !db.prepare('SELECT id FROM products WHERE id = ?').get(next.produtoId)) {
      return res.status(400).json({ error: 'Produto não existe' });
    }
    const publicadoEm = next.status === 'PUBLICADO' && post.status !== 'PUBLICADO' ? new Date().toISOString() : post.publicadoEm;
    db.prepare(
      `UPDATE market_posts SET titulo=@titulo, legenda=@legenda, descricao=@descricao, hashtags=@hashtags,
       produtoId=@produtoId, status=@status, fotos=@fotos, preco=@preco, publicadoEm=@publicadoEm, updatedAt=CURRENT_TIMESTAMP WHERE id=@id`
    ).run({ ...next, publicadoEm, id: post.id });
    res.json(getRow(post.id));
  } catch (error) {
    fail(res, error);
  }
};

// Garante cópia local do timelapse (a impressora pode apagar arquivos antigos)
const ensureLocalTimelapse = async (post, req) => {
  if (post.timelapseUrl || !post.timelapseFile) return post.timelapseUrl;
  const upstream = await u1FetchFile('camera', post.timelapseFile, { timeout: 15 * 60 * 1000 });
  if (!upstream.ok) throw new U1Error(`Não consegui baixar o timelapse (${upstream.status})`, 502);
  const name = `${uuidv4()}.mp4`;
  const tmp = path.join(marketDir, `${name}.part`);
  await pipeline(Readable.fromWeb(upstream.body), fs.createWriteStream(tmp));
  fs.renameSync(tmp, path.join(marketDir, name));
  const url = `${baseUrl(req)}/uploads/market/${name}`;
  db.prepare('UPDATE market_posts SET timelapseUrl=? WHERE id=?').run(url, post.id);
  return url;
};

// Aprovar = guardar o timelapse no servidor
export const approvePost = async (req, res) => {
  try {
    const post = getRow(req.params.id);
    const timelapseUrl = await ensureLocalTimelapse(post, req);

    // (O .jpg que acompanha o timelapse tem 120x90: não serve como foto. As fotos vêm de
    // quadros do próprio vídeo, 1080p, capturados no navegador, ou da câmera.)
    db.prepare(
      `UPDATE market_posts SET timelapseUrl=?, status=CASE WHEN status='PUBLICADO' THEN status ELSE 'APROVADO' END,
       updatedAt=CURRENT_TIMESTAMP WHERE id=?`
    ).run(timelapseUrl, post.id);
    res.json(getRow(post.id));
  } catch (error) {
    fail(res, error);
  }
};

const addPhoto = (post, url, origem) => {
  const fotos = [...post.fotos, { url, origem }];
  db.prepare('UPDATE market_posts SET fotos=?, updatedAt=CURRENT_TIMESTAMP WHERE id=?').run(JSON.stringify(fotos), post.id);
  return getRow(post.id);
};

export const uploadPhoto = (req, res) => {
  try {
    const post = getRow(req.params.id);
    if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado' });
    const origem = ['frame', 'upload'].includes(req.body?.origem) ? req.body.origem : 'upload';
    res.status(201).json(addPhoto(post, `${baseUrl(req)}/uploads/${req.file.filename}`, origem));
  } catch (error) {
    if (req.file) fs.rmSync(req.file.path, { force: true });
    fail(res, error);
  }
};

export const capturePhoto = async (req, res) => {
  try {
    const post = getRow(req.params.id);
    const frame = await captureFreshFrame();
    if (!frame) throw new U1Error('Câmera indisponível', 503);
    const name = `${uuidv4()}.jpg`;
    fs.writeFileSync(path.join(marketDir, name), frame.buffer);
    res.status(201).json(addPhoto(post, `${baseUrl(req)}/uploads/market/${name}`, 'camera'));
  } catch (error) {
    fail(res, error);
  }
};

// Apaga o arquivo só se for nosso (pasta de uploads) e ninguém mais usar: produto, timelapse
// salvo de outro post ou mídia de outro post (o mesmo timelapse pode estar em vários posts)
const removeLocalFile = (url) => {
  const m = /\/uploads\/((?:market\/)?[\w-]+\.\w+)$/.exec(url || '');
  if (!m) return;
  const inUse =
    db.prepare('SELECT 1 FROM media WHERE url = ?').get(url) ||
    db.prepare('SELECT 1 FROM market_posts WHERE timelapseUrl = ? OR edicaoUrl = ? OR fotos LIKE ?').get(url, url, `%${url}%`);
  if (!inUse) fs.rmSync(path.join(uploadDir, m[1]), { force: true });
};

export const deletePhoto = (req, res) => {
  try {
    const post = getRow(req.params.id);
    const url = String(req.body?.url || '');
    const fotos = post.fotos.filter((f) => f.url !== url);
    if (fotos.length === post.fotos.length) return res.status(404).json({ error: 'Foto não encontrada' });
    db.prepare(
      'UPDATE market_posts SET fotos=?, edicaoUrl=CASE WHEN edicaoUrl=? THEN NULL ELSE edicaoUrl END, updatedAt=CURRENT_TIMESTAMP WHERE id=?'
    ).run(JSON.stringify(fotos), url, post.id);
    removeLocalFile(url);
    res.json(getRow(post.id));
  } catch (error) {
    fail(res, error);
  }
};

// Copia fotos/timelapse do post para a galeria do produto relacionado
export const attachToProduct = (req, res) => {
  try {
    const post = getRow(req.params.id);
    if (!post.produtoId) return res.status(400).json({ error: 'Relacione um produto primeiro' });
    const urls = (Array.isArray(req.body?.urls) ? req.body.urls : []).filter(
      (u) => u === post.timelapseUrl || post.fotos.some((f) => f.url === u)
    );
    if (!urls.length) return res.status(400).json({ error: 'Nada para anexar' });
    const existing = new Set(db.prepare('SELECT url FROM media WHERE produtoId = ?').all(post.produtoId).map((m) => m.url));
    let ordem = (db.prepare('SELECT MAX(ordem) o FROM media WHERE produtoId = ?').get(post.produtoId).o ?? -1) + 1;
    const hasCover = db.prepare('SELECT 1 FROM media WHERE produtoId = ? AND isCapa = 1').get(post.produtoId);
    const insert = db.prepare('INSERT INTO media (produtoId, url, tipo, ordem, isCapa) VALUES (?, ?, ?, ?, ?)');
    let added = 0;
    db.transaction(() => {
      for (const url of urls) {
        if (existing.has(url)) continue;
        insert.run(post.produtoId, url, getMediaType(url), ordem, !hasCover && added === 0 ? 1 : 0);
        ordem += 1;
        added += 1;
      }
    })();
    res.json({ added, skipped: urls.length - added });
  } catch (error) {
    fail(res, error);
  }
};

export const deletePost = (req, res) => {
  try {
    const post = getRow(req.params.id);
    db.prepare("UPDATE market_posts SET status='DESCARTADO', updatedAt=CURRENT_TIMESTAMP WHERE id=?").run(post.id);
    res.json(getRow(post.id));
  } catch (error) {
    fail(res, error);
  }
};

// Vídeo: cópia local se aprovada; senão, proxy da impressora com Range (Safari/iOS exige 206)
export const streamTimelapse = async (req, res) => {
  try {
    const post = getRow(req.params.id);
    if (post.timelapseUrl) {
      const local = /\/uploads\/(market\/[\w-]+\.mp4)$/.exec(post.timelapseUrl);
      if (local) return res.sendFile(path.join(uploadDir, local[1]));
    }
    if (!post.timelapseFile) return res.status(404).json({ error: 'Sem timelapse' });
    const upstream = await u1FetchFile('camera', post.timelapseFile, { range: req.headers.range, timeout: 30 * 60 * 1000 });
    if (!upstream.ok && upstream.status !== 206) return res.status(upstream.status === 404 ? 404 : 502).json({ error: 'Timelapse indisponível na impressora' });
    res.status(upstream.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified']) {
      const v = upstream.headers.get(h);
      if (v) res.set(h, v);
    }
    res.set('Cache-Control', 'private, max-age=3600');
    if (req.query.download) {
      res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(post.timelapseFile)}`);
    }
    const body = Readable.fromWeb(upstream.body);
    req.on('close', () => body.destroy());
    body.on('error', () => res.end());
    body.pipe(res);
  } catch (error) {
    fail(res, error);
  }
};

// Capa para o card: miniatura do fatiador (300 px) > jpg do timelapse > foto salva
export const getCover = async (req, res) => {
  try {
    const post = getRow(req.params.id);
    const thumbs = [...(post.jobData?.metadata?.thumbnails || [])].sort((a, b) => b.width - a.width);
    const candidates = [];
    if (thumbs[0] && post.jobData?.gcodeExists !== false) {
      const dir = post.gcodeFile.includes('/') ? post.gcodeFile.slice(0, post.gcodeFile.lastIndexOf('/') + 1) : '';
      candidates.push(['gcodes', dir + thumbs[0].relative_path]);
    }
    if (post.coverFile) candidates.push(['camera', post.coverFile]);
    for (const [root, name] of candidates) {
      const upstream = await u1FetchFile(root, name, { timeout: 5000 }).catch(() => null);
      if (upstream?.ok) {
        res.set('Content-Type', upstream.headers.get('content-type') || 'image/jpeg');
        res.set('Cache-Control', 'private, max-age=86400');
        return res.send(Buffer.from(await upstream.arrayBuffer()));
      }
    }
    const image = post.fotos.find((f) => !/\.(mp4|webm|mov)$/i.test(f.url));
    if (image) return res.redirect(image.url);
    res.status(404).json({ error: 'Sem capa' });
  } catch (error) {
    fail(res, error);
  }
};

// ---------- Post manual e Claude ----------

// Post criado do zero (sem impressão): fotos, vídeos e timelapses anexados à mão
export const createManual = (req, res) => {
  try {
    const titulo = String(req.body?.titulo || '').slice(0, 120) || null;
    const result = db
      .prepare(
        `INSERT INTO market_posts (jobId, gcodeFile, titulo, jobData, printedAt)
         VALUES (?, '', ?, '{}', ?)`
      )
      .run(`MANUAL-${uuidv4().slice(0, 8)}`, titulo, new Date().toISOString());
    res.status(201).json(getRow(result.lastInsertRowid));
  } catch (error) {
    fail(res, error);
  }
};

// Anexa o timelapse de outro post (copia para o servidor se ainda estiver só na impressora)
export const addTimelapseMedia = async (req, res) => {
  try {
    const post = getRow(req.params.id);
    const source = getRow(Number(req.body?.sourceId));
    if (!source.timelapseFile && !source.timelapseUrl) return res.status(400).json({ error: 'Esse post não tem timelapse' });
    const url = await ensureLocalTimelapse(source, req);
    const fresh = getRow(post.id);
    if (fresh.fotos.some((f) => f.url === url)) return res.json(fresh);
    res.status(201).json(addPhoto(fresh, url, 'timelapse'));
  } catch (error) {
    fail(res, error);
  }
};

export const startAi = (req, res) => {
  try {
    const post = db.prepare('SELECT * FROM market_posts WHERE id = ?').get(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post não encontrado' });
    const siteUrl = /^https?:\/\/[\w.:-]+$/.test(req.body?.siteUrl || '') ? req.body.siteUrl : '';
    const job = startAiJob({
      post,
      tarefa: req.body?.tarefa,
      pedido: String(req.body?.pedido || '').slice(0, 1000),
      siteUrl,
      uploadDir,
      publicBase: baseUrl(req),
    });
    res.status(202).json(job);
  } catch (error) {
    fail(res, error);
  }
};

export const getAi = (req, res) => {
  res.json(getAiJob(req.params.id));
};

// ---------- Produto a partir do post ----------

export const getProductDraft = (req, res) => {
  try {
    const post = db.prepare('SELECT * FROM market_posts WHERE id = ?').get(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post não encontrado' });
    res.json(buildProductDraft(post, { nomeSugerido: post.gcodeFile ? prettyName(post.gcodeFile) : '' }));
  } catch (error) {
    fail(res, error);
  }
};

export const createProductFromPostHandler = (req, res) => {
  try {
    const post = db.prepare('SELECT * FROM market_posts WHERE id = ?').get(req.params.id);
    if (!post) return res.status(404).json({ error: 'Post não encontrado' });
    const result = createProductFromPost(post, req.body || {});
    console.log(`🛍️  Produto ${result.produto.id} criado do post ${post.id} (${result.filamentosCriados.length} filamento(s) novo(s), ${result.midias} mídia(s))`);
    res.status(201).json({ ...result, post: getRow(post.id) });
  } catch (error) {
    fail(res, error);
  }
};
