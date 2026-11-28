// Monta título, legenda (Instagram/TikTok), descrição (marketplace) e hashtags a partir do
// job da impressora + produto relacionado + config do site. Tudo editável depois.
import { formatDuration } from './printer';

const COLOR_NAMES = [
  ['preto', [20, 20, 20]],
  ['branco', [245, 245, 245]],
  ['cinza', [128, 128, 128]],
  ['prata', [192, 192, 192]],
  ['vermelho', [220, 30, 36]],
  ['laranja', [255, 140, 0]],
  ['amarelo', [250, 215, 30]],
  ['dourado', [205, 165, 50]],
  ['verde', [40, 160, 70]],
  ['verde-água', [64, 200, 180]],
  ['azul', [30, 90, 220]],
  ['azul-claro', [110, 180, 240]],
  ['roxo', [130, 60, 180]],
  ['rosa', [240, 120, 170]],
  ['marrom', [120, 75, 40]],
  ['bege', [225, 200, 160]],
];

export function colorName(hex) {
  const m = /^#?([0-9a-f]{6})/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  let best = null;
  let bestD = Infinity;
  for (const [name, c] of COLOR_NAMES) {
    const d = (c[0] - rgb[0]) ** 2 * 0.3 + (c[1] - rgb[1]) ** 2 * 0.59 + (c[2] - rgb[2]) ** 2 * 0.11;
    if (d < bestD) {
      bestD = d;
      best = name;
    }
  }
  return best;
}

const list = (items) => {
  const xs = [...new Set(items.filter(Boolean))];
  if (xs.length <= 1) return xs[0] || '';
  return `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`;
};

const hashtag = (s) =>
  '#' +
  String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();

const money = (v) => (v ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : null);
const mm = (v) => (v ? `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mm` : null);

// Fatos do job usados no resumo e nos textos
export function jobFacts(post) {
  const job = post?.jobData || {};
  const meta = job.metadata || {};
  const types = String(meta.filament_type || '').split(';');
  const colors = String(meta.filament_colour || '').split(';');
  const weights = Array.isArray(meta.filament_weight) ? meta.filament_weight : [];
  // Ferramentas realmente usadas: peso > 0 (ou a primeira, se não houver pesos)
  const used = weights.length ? weights.map((w, i) => (w > 0 ? i : -1)).filter((i) => i >= 0) : [0];
  const materials = [...new Set(used.map((i) => types[i]).filter((t) => t && t !== 'NONE'))];
  const colorHexes = used.map((i) => colors[i]).filter(Boolean).map((c) => c.slice(0, 7));
  const estimatedWeight = meta.filament_weight_total || null;
  // Peso real ≈ peso estimado × (filamento gasto / filamento previsto)
  const realWeight =
    estimatedWeight && meta.filament_total && job.filamentUsedMm
      ? (estimatedWeight * job.filamentUsedMm) / meta.filament_total
      : estimatedWeight;
  return {
    materials,
    colorHexes,
    colorNames: [...new Set(colorHexes.map(colorName).filter(Boolean))],
    multicolor: colorHexes.length > 1,
    printDuration: job.printDuration,
    estimatedTime: meta.estimated_time,
    weight: realWeight ? Math.round(realWeight * 10) / 10 : null,
    height: meta.object_height,
    layers: meta.layer_count,
    layerHeight: meta.layer_height,
    nozzle: meta.nozzle_diameter,
    slicer: meta.slicer ? `${meta.slicer} ${meta.slicer_version || ''}`.trim() : null,
    endTime: job.endTime,
  };
}

export function generateCopy({ post, produto, nomeSugerido, config, siteUrl, preco: precoPost }) {
  const f = jobFacts(post);
  const nome = produto?.nome || nomeSugerido || 'Peça';
  const material = list(f.materials) || 'PLA';
  const cores = list(f.colorNames);
  const tempo = formatDuration(f.printDuration);
  const disponibilidade =
    produto?.status === 'PRONTA_ENTREGA' ? 'Pronta entrega' : produto?.status === 'SOB_ENCOMENDA' ? 'Sob encomenda' : null;
  // Preço do post tem prioridade sobre o do produto
  const preco = money(precoPost !== '' && precoPost != null ? precoPost : produto?.preco);
  const link = produto?.slug && siteUrl ? `${siteUrl}/produto/${produto.slug}` : null;
  const whats = config?.whatsappNumero;
  const local = config?.localizacao;
  const dims =
    produto?.altura || produto?.largura || produto?.profundidade
      ? [produto.largura, produto.profundidade, produto.altura].filter(Boolean).map((v) => Number(v).toLocaleString('pt-BR')).join(' × ') + ' mm'
      : null;

  // Até 60 caracteres (limite dos marketplaces), sem cortar palavra: tira detalhes do fim primeiro
  const tituloOpcoes = [
    `${nome} impresso em 3D${f.materials.length ? ` em ${material}` : ''}${cores ? ` ${cores}` : ''}`,
    `${nome} impresso em 3D${f.materials.length ? ` em ${material}` : ''}`,
    `${nome} impresso em 3D`,
    nome,
  ];
  const titulo =
    tituloOpcoes.find((t) => t.length <= 60) ||
    nome.slice(0, 60).replace(/\s+\S*$/, '').trim();

  const legenda = [
    `${nome} saindo da impressora ✨`,
    produto?.descricaoCurta || null,
    '',
    f.printDuration
      ? `Foram ${tempo} de impressão${f.layers ? `, ${f.layers} camadas` : ''}${f.layerHeight ? ` de ${String(f.layerHeight).replace('.', ',')} mm` : ''}${cores ? `, em ${cores}` : ''}.`
      : 'Feita aqui, camada por camada, na nossa impressora 3D.',
    [f.height && `📏 ${mm(f.height)} de altura`, f.weight && `⚖️ ${Math.round(f.weight)} g`, f.materials.length && `🧵 ${material}`].filter(Boolean).join(' · ') || null,
    [disponibilidade, preco].filter(Boolean).join(' · ') || null,
    '',
    local ? `📍 ${local}` : null,
    whats ? `Peça a sua pelo WhatsApp ${whats}${link ? ' ou pelo link da bio' : ''}.` : link ? 'Link na bio.' : null,
  ]
    .filter((l) => l !== null)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const descricao = [
    nome,
    '',
    produto?.descricaoCompleta || produto?.descricaoCurta || `${nome} produzido em impressão 3D com acabamento caprichado, peça a peça.`,
    '',
    'Características',
    f.materials.length ? `• Material: ${material}` : null,
    cores ? `• Cor${f.colorNames.length > 1 ? 'es' : ''}: ${cores}` : null,
    dims ? `• Medidas (L × P × A): ${dims}` : f.height ? `• Altura: ${mm(f.height)}` : null,
    f.weight ? `• Peso aproximado: ${Math.round(f.weight)} g` : null,
    f.layerHeight ? `• Resolução: camadas de ${String(f.layerHeight).replace('.', ',')} mm` : null,
    `• Fabricação: impressão 3D FDM${f.multicolor ? ' multicolorida' : ''}${f.printDuration ? ` (${tempo} de máquina)` : ''}`,
    '',
    'Informações',
    disponibilidade ? `• ${disponibilidade}` : '• Produzido sob encomenda',
    local ? `• Produzido em ${local}` : null,
    preco ? `• Valor: ${preco}` : null,
    link ? `• Mais fotos e detalhes: ${link}` : null,
    whats ? `• Dúvidas e pedidos: WhatsApp ${whats}` : null,
  ]
    .filter((l) => l !== null)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const tags = [
    '#impressao3d',
    '#3dprinting',
    '#feitoem3d',
    ...f.materials.map(hashtag),
    f.multicolor ? '#multicolor' : null,
    '#timelapse',
    '#snapmaker',
    '#snapmakeru1',
    ...(produto?.tags || []).slice(0, 6).map(hashtag),
    ...(produto?.categorias || [])
      .map((c) => (typeof c === 'string' ? c : c?.nome))
      .filter((c) => c && Number.isNaN(Number(c)))
      .slice(0, 3)
      .map(hashtag),
    local ? hashtag(local.split(/[–-]/)[0]) : null,
    hashtag(nome.split(' ').slice(0, 3).join('')),
  ];
  const hashtags = [...new Set(tags.filter((t) => t && t.length > 2))].slice(0, 20).join(' ');

  return { titulo, legenda, descricao, hashtags };
}
