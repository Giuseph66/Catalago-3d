// Cria um produto do catálogo a partir de um post do Market (impressão da U1):
// dados da peça (peso, altura, material, cores), textos do post, mídias e os filamentos usados.
// Filamento que ainda não existe no estoque é cadastrado com base no que o fatiador usou.
import db from '../../config/database.js';
import { slugify } from '../../utils/helpers.js';
import { getMediaType } from '../../utils/helpers.js';

const hexToRgb = (hex) => {
  const m = /^#?([0-9a-f]{6})/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const dist = (a, b) => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);

// Nome da cor por matiz/saturação/luminosidade (HSL): mais fiel que "cor mais próxima" em RGB
export function colorName(hex) {
  const m = /^#?([0-9a-f]{6})/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  if (l < 0.1) return 'Preto';
  if (l > 0.93) return 'Branco';
  if (s < 0.15) return l < 0.3 ? 'Grafite' : l > 0.7 ? 'Cinza claro' : 'Cinza';
  if (h < 15 || h >= 345) return l < 0.3 ? 'Vinho' : l > 0.72 ? 'Rosa claro' : s < 0.5 && l > 0.45 ? 'Rosa' : 'Vermelho';
  if (h < 45) return l < 0.32 ? 'Marrom' : l > 0.62 ? (s < 0.6 ? 'Bege' : 'Pêssego') : 'Laranja';
  if (h < 70) return l < 0.35 ? 'Mostarda' : s < 0.5 ? 'Dourado' : 'Amarelo';
  if (h < 160) return l < 0.3 ? 'Verde escuro' : l > 0.7 ? 'Verde claro' : 'Verde';
  if (h < 195) return 'Verde-água';
  if (h < 255) return l < 0.3 ? 'Azul marinho' : l > 0.68 ? 'Azul claro' : 'Azul';
  if (h < 290) return l > 0.7 ? 'Lilás' : 'Roxo';
  return l < 0.3 ? 'Vinho' : l > 0.7 ? 'Rosa claro' : 'Rosa';
}

// Temperaturas padrão por material (mesmas faixas do cadastro de filamentos)
const PRESETS = {
  PLA: [190, 220, 50, 60],
  PETG: [230, 250, 70, 80],
  ABS: [240, 260, 90, 100],
  ASA: [240, 260, 90, 100],
  TPU: [220, 240, 40, 60],
  PA: [260, 290, 80, 100],
  PC: [260, 300, 100, 110],
};

const GENERIC_TAGS = new Set(['impressao3d', 'impressão3d', '3dprinting', '3dprint', '3dprinted', 'impressora3d', 'feitoem3d', 'snapmaker', 'snapmakeru1', 'timelapse', 'makers', 'impressao3dbrasil']);

const parse = (v, fb) => {
  try {
    return v ? JSON.parse(v) : fb;
  } catch {
    return fb;
  }
};

// Filamentos que o job usou: um por ferramenta com peso > 0
function usedFilaments(job) {
  const meta = job.metadata || {};
  const types = String(meta.filament_type || '').split(';');
  const colors = String(meta.filament_colour || '').split(';');
  const names = String(meta.filament_name || '').split(';').map((n) => n.replace(/^"|"$/g, '').trim());
  const weights = Array.isArray(meta.filament_weight) ? meta.filament_weight : [];
  const idx = weights.length ? weights.map((w, i) => (w > 0 ? i : -1)).filter((i) => i >= 0) : types[0] ? [0] : [];
  return idx
    .map((i) => ({ tool: i, material: (types[i] || 'PLA').toUpperCase(), hex: (colors[i] || '').slice(0, 7).toUpperCase(), perfil: names[i] || '', peso: weights[i] || null }))
    .filter((f) => /^#[0-9A-F]{6}$/.test(f.hex));
}

// Filamento do estoque que serve: mesmo material e mesma família de cor (ou cor quase igual)
function matchFilament(f, filaments) {
  const rgb = hexToRgb(f.hex);
  const name = colorName(f.hex);
  let best = null;
  for (const fil of filaments) {
    if (String(fil.tipoMaterial || '').toUpperCase() !== f.material) continue;
    const c = hexToRgb(fil.cor);
    if (!c) continue;
    const d = dist(c, rgb);
    if ((colorName(fil.cor) === name || d < 30) && (!best || d < best.d)) best = { ...fil, d };
  }
  return best;
}

const uniqueSlug = (base) => {
  const root = slugify(base) || 'produto';
  let slug = root;
  for (let i = 2; db.prepare('SELECT 1 FROM products WHERE slug = ?').get(slug); i += 1) slug = `${root}-${i}`;
  return slug;
};

const firstParagraph = (text) =>
  String(text || '')
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .find((p) => p.length > 20) || '';

// Proposta editável mostrada no modal
export function buildProductDraft(post, { nomeSugerido }) {
  const job = parse(post.jobData, {});
  const meta = job.metadata || {};
  const config = Object.fromEntries(db.prepare('SELECT chave, valor FROM config').all().map((r) => [r.chave, r.valor]));
  const filaments = db.prepare('SELECT id, nome, cor, tipoMaterial, marca, custoPorGrama, pesoTotal, pesoUsado FROM filaments').all();

  const estimated = meta.filament_weight_total || null;
  const real = estimated && meta.filament_total && job.filamentUsedMm ? (estimated * job.filamentUsedMm) / meta.filament_total : estimated;
  const peso = Math.max(1, Math.round(real || 0)) || 1;
  const usados = usedFilaments(job).map((f) => {
    const match = matchFilament(f, filaments);
    return {
      ...f,
      nomeCor: colorName(f.hex),
      existente: match ? { id: match.id, nome: match.nome, cor: match.cor } : null,
      // proposta de cadastro se não houver no estoque
      novo: { nome: `${f.material} ${colorName(f.hex) || ''}`.trim(), cor: f.hex, tipoMaterial: f.material, marca: /snapmaker/i.test(f.perfil) ? 'Snapmaker' : 'Generic' },
    };
  });

  const precoTabela = config.precoPorGrama && peso ? Math.round(peso * Number(config.precoPorGrama) * 100) / 100 : null;
  const tags = String(post.hashtags || '')
    .split(/\s+/)
    .map((t) => t.replace(/^#/, '').trim())
    .filter((t) => t && !GENERIC_TAGS.has(t.toLowerCase()))
    .slice(0, 10);

  const fotos = parse(post.fotos, []);
  const midias = [
    ...fotos.map((f) => ({ url: f.url, tipo: getMediaType(f.url), origem: f.origem || 'upload', selecionada: f.origem !== 'timelapse' })),
    ...(post.timelapseUrl && !fotos.some((f) => f.url === post.timelapseUrl)
      ? [{ url: post.timelapseUrl, tipo: 'video', origem: 'timelapse', selecionada: false }]
      : []),
  ];

  // Sem nada marcado (ex.: só o timelapse bruto): marca tudo para o produto não nascer sem mídia
  if (midias.length && !midias.some((m) => m.selecionada)) midias.forEach((m) => (m.selecionada = true));

  const nome = (post.gcodeFile ? nomeSugerido : post.titulo) || post.titulo || 'Nova peça';
  return {
    nome,
    peso,
    altura: meta.object_height || null,
    material: [...new Set(usados.map((f) => f.material))].join(' + ') || null,
    cor: [...new Set(usados.map((f) => f.nomeCor).filter(Boolean))].join(', ') || null,
    preco: post.preco ?? precoTabela,
    status: 'PRONTA_ENTREGA', // a peça já foi impressa: existe em estoque
    descricaoCurta: (firstParagraph(post.legenda) || firstParagraph(post.descricao)).slice(0, 240) || null,
    descricaoCompleta: post.descricao || null,
    tags,
    historiaTitulo: job.printDuration ? 'Como ela nasceu' : null,
    historiaTexto: job.printDuration
      ? `Impressa camada por camada na nossa Snapmaker U1: ${(job.printDuration / 3600).toFixed(1).replace('.', ',')} h de máquina${meta.layer_count ? `, ${meta.layer_count} camadas de ${String(meta.layer_height).replace('.', ',')} mm` : ''}.`
      : null,
    filamentos: usados,
    midias,
    custoPadraoFilamento: filaments.length ? Math.round((filaments.reduce((s, f) => s + (f.custoPorGrama || 0), 0) / filaments.length) * 1000) / 1000 : 0.15,
  };
}

// body: { produto: {...}, filamentos: [{ tool, acao: 'existente'|'criar'|'ignorar', filamentoId?, novo:{...} }],
//         midias: [url], categorias: [slug], publicar: bool }
export function createProductFromPost(post, body) {
  const p = body.produto || {};
  const nome = String(p.nome || '').trim();
  if (!nome) throw Object.assign(new Error('Nome é obrigatório'), { status: 400 });
  const peso = Math.round(Number(p.peso));
  if (!Number.isFinite(peso) || peso < 1) throw Object.assign(new Error('Peso precisa ser ao menos 1 g'), { status: 400 });
  const status = p.status === 'SOB_ENCOMENDA' ? 'SOB_ENCOMENDA' : 'PRONTA_ENTREGA';
  const num = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
  const fotosPost = parse(post.fotos, []).map((f) => f.url);
  const midias = (Array.isArray(body.midias) ? body.midias : []).filter((u) => fotosPost.includes(u) || u === post.timelapseUrl);
  const validCats = new Set(db.prepare('SELECT slug FROM categories').all().map((c) => c.slug));
  const categorias = (Array.isArray(body.categorias) ? body.categorias : []).filter((c) => validCats.has(c));
  const tags = (Array.isArray(p.tags) ? p.tags : []).map((t) => String(t).trim()).filter(Boolean).slice(0, 20);
  const custoPadrao = num(body.custoPorGrama) ?? 0.15;

  const createdFilaments = [];
  const usedFilamentIds = [];

  const tx = db.transaction(() => {
    // 1) Filamentos: usa os existentes ou cadastra os que faltam
    for (const f of Array.isArray(body.filamentos) ? body.filamentos : []) {
      if (f.acao === 'existente' && f.filamentoId) {
        if (db.prepare('SELECT 1 FROM filaments WHERE id = ?').get(f.filamentoId)) usedFilamentIds.push(Number(f.filamentoId));
      } else if (f.acao === 'criar') {
        const n = f.novo || {};
        // duas ferramentas com a mesma cor: cadastra uma vez só
        const dup = createdFilaments.find((c) => c.cor && c.cor === String(n.cor || '').toUpperCase() && c.tipo === String(n.tipoMaterial || 'PLA').toUpperCase());
        if (dup) {
          usedFilamentIds.push(Number(dup.id));
          continue;
        }
        const tipo = String(n.tipoMaterial || 'PLA').toUpperCase();
        const [bMin, bMax, mMin, mMax] = PRESETS[tipo] || PRESETS.PLA;
        const cor = /^#[0-9A-F]{6}$/i.test(n.cor || '') ? n.cor.toUpperCase() : null;
        const r = db
          .prepare(
            `INSERT INTO filaments (nome, cor, pesoTotal, custoPorGrama, precoPago, pesoCarretel, quantidadeCarreteis, status,
               marca, tipoMaterial, subtipo, tempBicoMin, tempBicoMax, tempMesaMin, tempMesaMax, diametro)
             VALUES (?, ?, 1000, ?, ?, 1000, 1, 'Disponível', ?, ?, 'Basic', ?, ?, ?, ?, 1.75)`
          )
          .run(String(n.nome || `${tipo} ${colorName(cor) || ''}`).trim(), cor, custoPadrao, Math.round(custoPadrao * 1000 * 100) / 100, n.marca || 'Generic', tipo, bMin, bMax, mMin, mMax);
        createdFilaments.push({ id: r.lastInsertRowid, nome: n.nome, cor, tipo });
        usedFilamentIds.push(Number(r.lastInsertRowid));
      }
    }

    // 2) Produto (rascunho por padrão: revisar antes de aparecer no site)
    const slug = uniqueSlug(nome);
    const r = db
      .prepare(
        `INSERT INTO products (nome, slug, descricaoCurta, descricaoCompleta, peso, altura, largura, profundidade, material, cor, preco,
           categorias, tags, status, destaque, historiaTitulo, historiaTexto, historiaMidia, publicado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, '[]', ?)`
      )
      .run(
        nome,
        slug,
        p.descricaoCurta || null,
        p.descricaoCompleta || null,
        peso,
        num(p.altura),
        num(p.largura),
        num(p.profundidade),
        p.material || null,
        p.cor || null,
        num(p.preco),
        JSON.stringify(categorias),
        JSON.stringify(tags),
        status,
        p.historiaTitulo || null,
        p.historiaTexto || null,
        body.publicar ? 1 : 0
      );
    const produtoId = Number(r.lastInsertRowid);

    // 3) Mídias: fotos primeiro (a primeira foto vira capa), depois vídeos
    const ordered = [...midias.filter((u) => getMediaType(u) !== 'video'), ...midias.filter((u) => getMediaType(u) === 'video')];
    const insert = db.prepare('INSERT INTO media (produtoId, url, tipo, ordem, isCapa) VALUES (?, ?, ?, ?, ?)');
    ordered.forEach((url, i) => insert.run(produtoId, url, getMediaType(url), i, i === 0 ? 1 : 0));

    // 4) Liga o post ao produto
    db.prepare('UPDATE market_posts SET produtoId = ?, updatedAt = CURRENT_TIMESTAMP WHERE id = ?').run(produtoId, post.id);
    return produtoId;
  });

  const produtoId = tx();
  return {
    produto: db.prepare('SELECT id, nome, slug, preco, status, publicado FROM products WHERE id = ?').get(produtoId),
    filamentosCriados: createdFilaments,
    filamentosUsados: usedFilamentIds,
    midias: midias.length,
  };
}
