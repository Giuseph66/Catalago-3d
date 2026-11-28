// Monta título, legenda (Instagram/TikTok), descrição (marketplace) e hashtags a partir do
// job da impressora + produto relacionado + config do site. Tudo editável depois.
import { formatDuration } from './printer';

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
    colorNames: [...new Set(colorHexes.map((h) => colorName(h)?.toLowerCase()).filter(Boolean))],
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
