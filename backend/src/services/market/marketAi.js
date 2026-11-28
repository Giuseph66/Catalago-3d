// Trabalhos do Claude no Market: escrever o post, editar o vídeo, narrar.
// Um trabalho por vez no servidor (o CLI é pesado); estado em memória + último resultado no banco.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import db from '../../config/database.js';
import { u1FileUrl } from '../printer/u1Client.js';
import { askClaude, prepareInputs, renderEdit, hasFfmpeg } from './claudeStudio.js';

export const TAREFAS = ['post', 'edicao', 'narracao'];

const jobs = new Map(); // postId -> job
let running = null; // postId em execução

const parse = (v, fb) => {
  try {
    return v ? JSON.parse(v) : fb;
  } catch {
    return fb;
  }
};

// ---------- schemas de resposta ----------

const GUIA = {
  type: 'object',
  properties: {
    resumo: { type: 'string', description: 'Estratégia em 2-3 frases' },
    plataformas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          nome: { type: 'string' },
          formato: { type: 'string', description: 'O que publicar ali: reel 9:16, carrossel, anúncio...' },
          porque: { type: 'string' },
          melhorHorario: { type: 'string', description: 'Dia/horário sugerido (horário de Mato Grosso)' },
          dicas: { type: 'array', items: { type: 'string' } },
        },
        required: ['nome', 'formato', 'porque', 'melhorHorario', 'dicas'],
      },
    },
    passos: { type: 'array', items: { type: 'string' }, description: 'Passo a passo para publicar' },
  },
  required: ['resumo', 'plataformas', 'passos'],
};

const VIDEO_PLAN = {
  type: 'object',
  properties: {
    fonte: { type: 'integer', description: 'Número do vídeo a usar (1, 2, ...)' },
    inicio: { type: 'number', description: 'Segundo de início no vídeo original' },
    fim: { type: 'number', description: 'Segundo de fim no vídeo original' },
    duracao: { type: 'number', description: 'Duração final desejada da parte em movimento (s), 6 a 30' },
    formato: { type: 'string', enum: ['9:16', '1:1', '16:9'] },
    enquadramentoX: { type: 'number', description: '0 = recorte à esquerda, 0.5 = centro, 1 = direita; onde a peça está' },
    congelarFinal: { type: 'number', description: 'Segundos congelado no último quadro (peça pronta), 0 a 5' },
    textoAbertura: { type: 'string', description: 'Texto curto nos primeiros segundos (até 40 caracteres), ou vazio' },
    textoFinal: { type: 'string', description: 'Texto curto no final (até 40 caracteres), ou vazio' },
  },
  required: ['fonte', 'inicio', 'fim', 'duracao', 'formato', 'enquadramentoX', 'congelarFinal', 'textoAbertura', 'textoFinal'],
};

const SCHEMAS = {
  post: {
    type: 'object',
    properties: {
      analise: { type: 'string', description: 'O que você viu nas imagens: a peça, acabamento, detalhes que valem destacar' },
      titulo: { type: 'string', description: 'Até 60 caracteres' },
      legenda: { type: 'string' },
      hashtags: { type: 'string' },
      descricao: { type: 'string', description: 'Descrição para marketplace' },
      precoSugerido: { type: ['number', 'null'], description: 'Só se não houver preço informado; senão null' },
      capa: { type: 'integer', description: 'Número da foto mais bonita para capa (Foto N), ou 0 se só houver quadros de vídeo' },
      guia: GUIA,
    },
    required: ['analise', 'titulo', 'legenda', 'hashtags', 'descricao', 'precoSugerido', 'capa', 'guia'],
  },
  edicao: {
    type: 'object',
    properties: {
      analise: { type: 'string' },
      video: VIDEO_PLAN,
      explicacao: { type: 'string', description: 'Por que esse corte/ritmo/enquadramento' },
      musica: { type: 'string', description: 'Estilo de música sugerido para adicionar no app ao postar' },
    },
    required: ['analise', 'video', 'explicacao', 'musica'],
  },
  narracao: {
    type: 'object',
    properties: {
      analise: { type: 'string' },
      video: VIDEO_PLAN,
      roteiro: { type: 'string', description: 'Texto para narrar em voz (gravar no celular), no ritmo do vídeo final' },
      legendas: {
        type: 'array',
        description: 'Legendas na tela, no tempo do vídeo FINAL (já acelerado), sem sobrepor',
        items: {
          type: 'object',
          properties: { inicio: { type: 'number' }, fim: { type: 'number' }, texto: { type: 'string' } },
          required: ['inicio', 'fim', 'texto'],
        },
      },
      musica: { type: 'string' },
    },
    required: ['analise', 'video', 'roteiro', 'legendas', 'musica'],
  },
};

// ---------- contexto do post ----------

function postContext(post, { siteUrl }) {
  const job = parse(post.jobData, {});
  const meta = job.metadata || {};
  const produto = post.produtoId ? db.prepare('SELECT * FROM products WHERE id = ?').get(post.produtoId) : null;
  const config = Object.fromEntries(db.prepare('SELECT chave, valor FROM config').all().map((r) => [r.chave, r.valor]));
  const weights = Array.isArray(meta.filament_weight) ? meta.filament_weight : [];
  const types = String(meta.filament_type || '').split(';');
  const colors = String(meta.filament_colour || '').split(';');
  const used = weights.length ? weights.map((w, i) => (w > 0 ? i : -1)).filter((i) => i >= 0) : meta.filament_type ? [0] : [];
  const preco = post.preco ?? produto?.preco ?? null;

  const linhas = [
    `Loja: Neurelix 3D, impressão 3D em ${config.localizacao || 'Sinop – Mato Grosso'}. WhatsApp: ${config.whatsappNumero || 'não informado'}.`,
    config.politicaLocal ? `Entrega: ${config.politicaLocal}.` : null,
    `Peça: ${post.titulo || produto?.nome || '(sem nome ainda)'}.`,
    job.printDuration ? `Impressa na Snapmaker U1 em ${(job.printDuration / 3600).toFixed(1)} h de máquina.` : null,
    used.length ? `Material: ${[...new Set(used.map((i) => types[i]))].join(' + ')}; cores (hex): ${used.map((i) => colors[i]).join(', ')}.` : null,
    meta.object_height ? `Altura: ${meta.object_height} mm. Camadas: ${meta.layer_count} de ${meta.layer_height} mm.` : null,
    meta.filament_weight_total ? `Peso aproximado: ${Math.round(meta.filament_weight_total)} g.` : null,
    preco ? `Preço de venda: R$ ${Number(preco).toFixed(2).replace('.', ',')}.` : 'Preço: não informado.',
    produto
      ? `Produto no catálogo: ${produto.nome}. ${produto.descricaoCurta || ''} ${produto.status === 'PRONTA_ENTREGA' ? 'Pronta entrega.' : 'Sob encomenda.'}${siteUrl && produto.slug ? ` Link: ${siteUrl}/produto/${produto.slug}` : ''}`
      : 'Sem produto do catálogo relacionado.',
    post.legenda ? `Legenda atual (rascunho, pode melhorar ou reescrever):\n${post.legenda}` : null,
  ];
  return linhas.filter(Boolean).join('\n');
}

const BASE = `Você é a social media da Neurelix 3D, uma pequena loja de impressão 3D. Escreve em português do Brasil, com carinho e verdade: fala da peça como quem fez com as próprias mãos, mostra o processo (o timelapse), sem exagero, sem promessas falsas e sem inventar dados que não estão aqui. Emojis com moderação.`;

const INSTRUCOES = {
  post: `Tarefa: preparar a postagem completa desta peça.
- Olhe as fotos e quadros e descreva o que vale destacar (detalhes, cor, acabamento, tamanho aparente).
- Título até 60 caracteres (serve para marketplace).
- Legenda para Instagram/TikTok: abertura que prenda nos 2 primeiros segundos, história curta da peça, dados úteis, chamada para o WhatsApp. Sem hashtags na legenda (elas vão no campo hashtags).
- Hashtags: 12 a 20, misturando gerais de impressão 3D, nicho da peça e locais (Sinop/MT).
- Descrição para Mercado Livre/Shopee: objetiva, com características em tópicos.
- precoSugerido: só se o preço não foi informado; considere peso, tempo de máquina e o mercado local. Senão null.
- capa: o número da foto mais bonita para capa.
- guia: diga ONDE postar (priorize o que vende peça física local: Instagram Reels, TikTok, Status/grupos de WhatsApp, Facebook Marketplace, Mercado Livre/Shopee), em que formato, por quê, melhor horário e o passo a passo.`,
  edicao: `Tarefa: planejar a edição do vídeo para Reels/TikTok (9:16, a menos que outro formato faça mais sentido).
- Os vídeos são timelapses da impressora (sem áudio). Escolha o vídeo, o trecho (pule começo parado/calibração e fim sem peça) e a duração final (curta: 8 a 20 s costuma render mais).
- enquadramentoX: pelos quadros, onde a peça está na horizontal (0 esquerda, 0.5 centro, 1 direita) para o recorte vertical não cortar a peça.
- congelarFinal: segure a peça pronta no fim (2 a 3 s).
- Textos curtos na tela (abertura e final), sem repetir a legenda.`,
  narracao: `Tarefa: roteiro de narração + legendas na tela, em cima da edição do vídeo.
- Planeje a edição como em um Reels (trecho, duração final, formato, enquadramento) e escreva a narração para caber nessa duração (cerca de 2,5 palavras por segundo).
- legendas: frases curtas (até 40 caracteres), no tempo do vídeo FINAL (0 = início do vídeo editado), cobrindo a narração, sem se sobrepor.
- Tom acolhedor e curioso: o processo da impressão, o detalhe da peça, o convite para encomendar.`,
};

// ---------- trabalho ----------

const localPathFromUrl = (url, uploadDir) => {
  const m = /\/uploads\/((?:market\/)?[\w.-]+)$/.exec(url || '');
  return m ? path.join(uploadDir, m[1]) : null;
};

function collectMedia(post, uploadDir) {
  const media = [];
  const fotos = parse(post.fotos, []);
  // vídeo editado já existente não entra como fonte (evita editar a edição)
  const fotosFonte = fotos.filter((f) => f.origem !== 'claude');
  if (post.timelapseFile || post.timelapseUrl) {
    const local = localPathFromUrl(post.timelapseUrl, uploadDir);
    const src = local && fs.existsSync(local) ? local : post.timelapseFile ? u1FileUrl('camera', post.timelapseFile) : null;
    if (src) media.push({ kind: 'video', src, label: 'timelapse da impressão' });
  }
  for (const f of fotosFonte) {
    const local = localPathFromUrl(f.url, uploadDir);
    if (!local || !fs.existsSync(local)) continue;
    const isVideo = /\.(mp4|webm|mov)$/i.test(local);
    if (isVideo && media.some((m) => m.src === local)) continue;
    media.push({ kind: isVideo ? 'video' : 'image', src: local, label: f.origem === 'frame' ? 'quadro salvo do timelapse' : f.origem === 'camera' ? 'foto da câmera da impressora' : isVideo ? 'vídeo enviado' : 'foto enviada' });
  }
  return media;
}

export function getAiJob(postId) {
  const job = jobs.get(Number(postId));
  if (job) return job;
  const row = db.prepare('SELECT aiResult FROM market_posts WHERE id = ?').get(postId);
  return row?.aiResult ? { status: 'done', ...parse(row.aiResult, {}) } : null;
}

export function startAiJob({ post, tarefa, pedido, siteUrl, uploadDir, publicBase }) {
  if (!TAREFAS.includes(tarefa)) throw Object.assign(new Error('Tarefa inválida'), { status: 400 });
  if (running !== null) {
    throw Object.assign(new Error(running === post.id ? 'O Claude já está trabalhando neste post' : 'O Claude está ocupado com outro post; tente em instantes'), { status: 409 });
  }
  if (!hasFfmpeg()) throw Object.assign(new Error('ffmpeg não está instalado no servidor (sudo apt install ffmpeg)'), { status: 501 });
  const media = collectMedia(post, uploadDir);
  if (!media.length) throw Object.assign(new Error('Anexe ao menos uma foto ou vídeo antes'), { status: 400 });
  if (tarefa !== 'post' && !media.some((m) => m.kind === 'video')) {
    throw Object.assign(new Error('Edição e narração precisam de um vídeo (timelapse ou vídeo enviado)'), { status: 400 });
  }

  const job = { id: uuidv4(), tarefa, pedido: pedido || '', status: 'running', etapa: 'Preparando imagens', startedAt: new Date().toISOString() };
  jobs.set(post.id, job);
  running = post.id;

  (async () => {
    const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'neurelix-studio-'));
    try {
      const { images, videos } = await prepareInputs(media, workdir);
      if (!images.length) throw new Error('Não consegui ler nenhuma imagem do post');

      const videoList = videos.map((v) => `Vídeo ${v.index}: ${v.label}, ${v.duration.toFixed(1)} s`).join('\n');
      const prompt = [
        BASE,
        INSTRUCOES[tarefa],
        `Dados da peça:\n${postContext(post, { siteUrl })}`,
        videoList ? `Vídeos disponíveis:\n${videoList}` : 'Sem vídeos, só fotos.',
        pedido ? `Pedido do dono da loja (priorize): ${pedido}` : null,
        `A seguir: ${images.length} imagens (fotos e quadros dos vídeos), cada uma com sua legenda.`,
      ]
        .filter(Boolean)
        .join('\n\n');

      job.etapa = 'Claude analisando';
      const started = Date.now();
      const { data, cost, model } = await askClaude({ prompt, images, schema: SCHEMAS[tarefa] });
      job.model = model;
      job.claudeMs = Date.now() - started;
      job.cost = cost;

      let output = null;
      if (tarefa !== 'post') {
        job.etapa = 'Renderizando vídeo';
        const source = videos.find((v) => v.index === data.video?.fonte) || videos[0];
        const name = `${uuidv4()}.mp4`;
        const outFile = path.join(uploadDir, 'market', name);
        const info = await renderEdit({ source, plan: data.video, legendas: tarefa === 'narracao' ? data.legendas : [], outFile, workdir });
        output = { url: `${publicBase}/uploads/market/${name}`, ...info };
        // entra nas mídias do post e vira o vídeo editado principal
        const fresh = db.prepare('SELECT fotos FROM market_posts WHERE id = ?').get(post.id);
        const fotos = parse(fresh?.fotos, []);
        fotos.unshift({ url: output.url, origem: 'claude', tarefa });
        db.prepare('UPDATE market_posts SET fotos=?, edicaoUrl=?, updatedAt=CURRENT_TIMESTAMP WHERE id=?').run(JSON.stringify(fotos), output.url, post.id);
      }

      Object.assign(job, { status: 'done', etapa: 'Pronto', result: data, output, finishedAt: new Date().toISOString() });
      const saved = { tarefa, pedido: job.pedido, result: data, output, cost, model, finishedAt: job.finishedAt };
      db.prepare('UPDATE market_posts SET aiResult=? WHERE id=?').run(JSON.stringify(saved), post.id);
      console.log(`🤖 Claude [${tarefa}] post ${post.id}: ${(job.claudeMs / 1000).toFixed(0)} s, US$ ${(cost || 0).toFixed(3)}`);
    } catch (error) {
      Object.assign(job, { status: 'error', error: error.message, errorCode: error.code || null, errorDetail: error.detail || null, finishedAt: new Date().toISOString() });
      console.error(`🤖 Claude [${tarefa}] post ${post.id} falhou:`, error.message);
    } finally {
      running = null;
      fs.rmSync(workdir, { recursive: true, force: true });
      // mantém o estado do erro/sucesso por 10 min; depois vale o salvo no banco
      setTimeout(() => {
        if (jobs.get(post.id) === job) jobs.delete(post.id);
      }, 10 * 60 * 1000);
    }
  })();

  return job;
}
