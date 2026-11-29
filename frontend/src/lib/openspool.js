/**
 * OpenSpool — formato aberto de etiqueta NFC para filamentos.
 *
 * Construído contra o parser real do firmware estendido da Snapmaker U1
 * (paxx12, overlays/firmware-extended/13-patch-rfid/.../filament_protocol_ndef.py),
 * não apenas contra a documentação. Pontos que importam:
 *
 *  - Registro NDEF único, TNF=MIME, tipo "application/json", JSON compacto.
 *  - protocol === "openspool" é obrigatório; o resto tem default no firmware.
 *  - type vira MAIN_TYPE (upper-case). subtype vira SUB_TYPE (default "Basic").
 *    O Snapmaker Orca identifica o filamento como "<brand> <type> <subtype>".
 *  - color_hex: aceita com ou sem "#"; gravamos 6 dígitos maiúsculos sem "#".
 *  - alpha: STRING hexadecimal de 2 dígitos ("8D"). O OpenRFID (modo OpenRFID
 *    do firmware estendido) faz int(alpha, 16) e quebra a leitura INTEIRA da tag
 *    se receber número. (O parser embutido do modo "Snapmaker" faz int(alpha) e
 *    ignora a string, caindo em 255 — só perde a opacidade.) Na leitura pelo
 *    celular aceitamos os dois formatos, para tags antigas gravadas com inteiro.
 *  - min_temp vira FIRST_LAYER_TEMP e OTHER_LAYER_TEMP => é a temperatura em
 *    que a U1 realmente imprime. max_temp é só o limite superior.
 *  - BED_TEMP = bed_min_temp se > 0, senão bed_max_temp.
 *  - diameter (float, mm) e weight (int, g) opcionais.
 *  - spool_id é ignorado pelo parser NDEF embutido — não gravamos.
 */

export const OPENSPOOL_MIME = 'application/json';

// Tamanho máximo de mensagem NDEF por chip, como o Android reporta
// (Ndef.getMaxSize — o mesmo número que o NFC Tools mostra em "Tamanho").
// A memória bruta é 144/504/888 B, mas o Android limita a mensagem a estes valores
// e recusa (NetworkError) uma gravação maior.
export const NTAG_CHIPS = [
  { id: 'NTAG213', bytes: 137 },
  { id: 'NTAG215', bytes: 496 },
  { id: 'NTAG216', bytes: 868 },
];

/**
 * Tipos de material com faixas típicas (°C). São sugestões para preencher o
 * formulário — confira sempre a especificação do fabricante do carretel.
 * print = temperatura de impressão (vai em min_temp), max = limite do bico.
 */
// Materiais e variações com perfil para a U1 (ou Generic) no Snapmaker Orca.
export const MATERIALS = [
  { type: 'PLA', subtypes: ['Basic', 'Matte', 'Silk', 'SnapSpeed', 'HF', 'Support'] },
  { type: 'PETG', subtypes: ['Basic', 'HF'] },
  { type: 'ABS', subtypes: ['Basic'] },
  { type: 'ASA', subtypes: ['Basic'] },
  { type: 'TPU', subtypes: ['Basic', '95A', '95A HF'] },
  { type: 'PVA', subtypes: ['Basic', 'Support'] },
  { type: 'PLA-CF', subtypes: ['Basic'] },
  { type: 'PETG-CF', subtypes: ['Basic'] },
  { type: 'PA', subtypes: ['Basic'] },
  { type: 'PA-CF', subtypes: ['Basic'] },
  { type: 'PC', subtypes: ['Basic'] },
  { type: 'TPE', subtypes: ['Basic'] },
];

/**
 * Temperaturas padrão extraídas dos perfis oficiais do Snapmaker Orca 2.3.2
 * (resources/profiles/Snapmaker/filament, herança resolvida):
 *   print = nozzle_temperature (vira min_temp → temperatura de impressão na U1)
 *   max   = nozzle_temperature_range_high
 *   bed   = hot_plate_temp (placa PEI)
 * Chave "TIPO|Variação". Prioridade: perfil "<marca> ... @U1" > "Snapmaker ... @U1" > "Generic ...".
 */
const PROFILE_TEMPS = {
  'PLA|Basic': { print: 220, max: 240, bed: 65, source: 'Snapmaker PLA Basic @U1' },
  'PLA|Matte': { print: 215, max: 240, bed: 65, source: 'Snapmaker PLA Matte @U1' },
  'PLA|Silk': { print: 230, max: 240, bed: 65, source: 'Snapmaker PLA Silk @U1' },
  'PLA|SnapSpeed': { print: 220, max: 240, bed: 65, source: 'Snapmaker PLA SnapSpeed @U1' },
  'PLA|HF': { print: 220, max: 240, bed: 65, source: 'Generic PLA High Speed' },
  'PLA|Support': { print: 220, max: 240, bed: 65, source: 'Snapmaker Breakaway Support For PLA @U1' },
  'PETG|Basic': { print: 230, max: 270, bed: 75, source: 'Snapmaker PETG @U1' },
  'PETG|HF': { print: 230, max: 270, bed: 80, source: 'Generic PETG HF' },
  'ABS|Basic': { print: 255, max: 280, bed: 110, source: 'Snapmaker ABS @U1' },
  'ASA|Basic': { print: 255, max: 280, bed: 110, source: 'Snapmaker ASA @U1' },
  'TPU|Basic': { print: 225, max: 250, bed: 60, source: 'Snapmaker TPU @U1' },
  'TPU|95A': { print: 225, max: 250, bed: 55, source: 'Snapmaker TPU 95A @U1' },
  'TPU|95A HF': { print: 230, max: 250, bed: 35, source: 'Snapmaker TPU 95A HF @U1' },
  'PVA|Basic': { print: 210, max: 230, bed: 65, source: 'Snapmaker PVA @U1' },
  'PVA|Support': { print: 210, max: 230, bed: 65, source: 'Snapmaker PVA @U1' },
  'PLA-CF|Basic': { print: 230, max: 250, bed: 55, source: 'Snapmaker PLA-CF @U1' },
  'PETG-CF|Basic': { print: 230, max: 255, bed: 75, source: 'Snapmaker PETG-CF @U1' },
  'PA|Basic': { print: 260, max: 280, bed: 100, source: 'Generic PA' },
  'PA-CF|Basic': { print: 250, max: 260, bed: 100, source: 'Snapmaker PA-CF @U1' },
  'PC|Basic': { print: 280, max: 290, bed: 100, source: 'Generic PC' },
  'TPE|Basic': { print: 225, max: 250, bed: 45, source: 'Snapmaker TPE @U1' },
};

// Perfis específicos de marca (@U1) que divergem do padrão Snapmaker.
const BRAND_PROFILE_TEMPS = {
  'PolyLite|PLA|Basic': { print: 215, max: 240, bed: 65, source: 'PolyLite PLA @U1' },
  'PolyTerra|PLA|Basic': { print: 215, max: 240, bed: 65, source: 'PolyTerra PLA @U1' },
};

/** Temperaturas padrão do perfil Orca para marca/tipo/variação (ou null). */
export function profileTemps(brand, type, subtype) {
  const t = String(type || '').toUpperCase();
  const st = subtype || 'Basic';
  return BRAND_PROFILE_TEMPS[`${brand}|${t}|${st}`] || PROFILE_TEMPS[`${t}|${st}`] || PROFILE_TEMPS[`${t}|Basic`] || null;
}

/** Campos do formulário preenchidos com o perfil (mesa mín = máx = temperatura da placa). */
export function profileTempFields(brand, type, subtype) {
  const p = profileTemps(brand, type, subtype);
  if (!p) return null;
  return { tempBicoMin: p.print, tempBicoMax: p.max, tempMesaMin: p.bed, tempMesaMax: p.bed, diametro: 1.75 };
}

// Variações que o firmware da U1 mapeia (docs/design/filament_detect.md do firmware estendido).
export const SUBTYPES = ['Basic', 'Matte', 'SnapSpeed', 'Silk', 'Support', 'HF', '95A', '95A HF'];

// Marcas com perfis U1 no Snapmaker Orca (resources/profiles/Snapmaker/filament, v2.3.2)
// seguindo o padrão "<marca> <tipo> <variação>". Polymaker usa nomes "Family" fora
// do padrão, então não entra.
export const KNOWN_BRANDS = ['Generic', 'Snapmaker', 'PolyLite', 'PolyTerra'];

/**
 * Perfis de filamento do Snapmaker Orca 2.3.2 compatíveis com a U1
 * (arquivos "* @U1.json" + "Generic *.json"). Usado só para avisar quando a
 * combinação marca/tipo/variação não tem perfil correspondente.
 */
const ORCA_PROFILES = new Set([
  'Generic ABS', 'Generic ASA', 'Generic PA', 'Generic PA-CF', 'Generic PC', 'Generic PETG', 'Generic PETG HF',
  'Generic PETG-CF', 'Generic PLA', 'Generic PLA Silk', 'Generic PLA-CF', 'Generic PVA', 'Generic TPU', 'Generic TPU 95A HF',
  'Snapmaker ABS', 'Snapmaker ASA', 'Snapmaker PA-CF', 'Snapmaker PETG', 'Snapmaker PETG-CF', 'Snapmaker PLA',
  'Snapmaker PLA Basic', 'Snapmaker PLA Matte', 'Snapmaker PLA Silk', 'Snapmaker PLA SnapSpeed', 'Snapmaker PLA-CF',
  'Snapmaker PVA', 'Snapmaker TPE', 'Snapmaker TPU', 'Snapmaker TPU 95A', 'Snapmaker TPU 95A HF',
  'PolyLite PLA', 'PolyTerra PLA',
]);

export function hasOrcaProfile(brand, type, subtype) {
  const base = `${brand || 'Generic'} ${String(type || '').toUpperCase()}`;
  return ORCA_PROFILES.has(`${base} ${subtype || 'Basic'}`) || ((subtype || 'Basic') === 'Basic' && ORCA_PROFILES.has(base));
}

export const materialPreset = (type) => MATERIALS.find((m) => m.type === String(type || '').toUpperCase());

export const subtypesFor = (type) => materialPreset(type)?.subtypes || SUBTYPES;

/** alpha da etiqueta → inteiro 0–255. Aceita string hex ("8D", novo) ou número (tags antigas). */
export function parseAlpha(value) {
  if (value === '' || value === null || value === undefined) return 255;
  const n = typeof value === 'number' ? value : Number.parseInt(String(value).replace(/^#/, ''), 16);
  return Number.isFinite(n) ? Math.max(0, Math.min(255, Math.round(n))) : 255;
}

/** inteiro 0–255 → "8D". */
export const alphaToHex = (n) => Math.max(0, Math.min(255, n)).toString(16).toUpperCase().padStart(2, '0');

const toInt = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};

/** "#ff8800" | "ff8800" | "#f80" → "FF8800" (ou null se não for hex). */
export function normalizeHex(value) {
  let hex = String(value || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(hex)) hex = hex.split('').map((c) => c + c).join('');
  return /^[0-9a-fA-F]{6}$/.test(hex) ? hex.toUpperCase() : null;
}

export function parseColorList(value) {
  let list = value;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch { list = list.split(','); }
  }
  return Array.isArray(list) ? list.map(normalizeHex).filter(Boolean).slice(0, 4) : [];
}

/** Nome que o Snapmaker Orca usa para casar o perfil. */
export function orcaName(f) {
  return [f.marca || 'Generic', (f.tipoMaterial || 'PLA').toUpperCase(), f.subtipo || 'Basic'].join(' ');
}

/**
 * Monta o objeto OpenSpool a partir de um filamento do sistema.
 * Ordem das chaves estável (facilita comparar dumps).
 */
export function buildOpenSpool(f, { compact = false } = {}) {
  const data = {
    protocol: 'openspool',
    version: '1.0',
    brand: (f.marca || '').trim() || 'Generic',
    type: (f.tipoMaterial || 'PLA').trim().toUpperCase(),
    subtype: (f.subtipo || '').trim() || 'Basic',
    color_hex: normalizeHex(f.cor) || 'FFFFFF',
  };

  const extra = parseColorList(f.coresAdicionais);
  if (extra.length) data.additional_color_hexes = extra;

  const alpha = toInt(f.alpha);
  if (alpha !== null && alpha < 255) data.alpha = alphaToHex(alpha); // string hex: o OpenRFID faz int(alpha, 16)

  const minTemp = toInt(f.tempBicoMin);
  const maxTemp = toInt(f.tempBicoMax);
  if (minTemp) data.min_temp = minTemp;
  if (maxTemp) data.max_temp = maxTemp;

  const bedMin = toInt(f.tempMesaMin);
  const bedMax = toInt(f.tempMesaMax);
  if (bedMin) data.bed_min_temp = bedMin;
  if (bedMax) data.bed_max_temp = bedMax;

  const diameter = Number.parseFloat(f.diametro);
  if (Number.isFinite(diameter) && diameter > 0) data.diameter = diameter;

  const weight = toInt(f.pesoCarretel);
  if (weight) data.weight = weight;

  if (compact) return compactOpenSpool(data);
  return data;
}

/**
 * Versão enxuta para NTAG213 (144 B): remove campos cujo valor é igual ao
 * default do firmware da U1 (version, brand=Generic, subtype=Basic,
 * diameter=1.75) e campos que a U1 não usa para imprimir (weight,
 * bed_max_temp quando há bed_min_temp). Para a U1 o resultado é o mesmo,
 * exceto o peso. Se ainda não couber, tira a mesa (ver abaixo).
 */
export function compactOpenSpool(data) {
  const c = { ...data };
  delete c.version;
  delete c.weight;
  if (c.brand === 'Generic') delete c.brand;
  if (c.subtype === 'Basic') delete c.subtype;
  if (c.diameter === 1.75) delete c.diameter;
  if (c.bed_min_temp && c.bed_max_temp) delete c.bed_max_temp;
  // Último recurso para caber na NTAG213: o OpenRFID ignora a mesa da etiqueta
  // (usa a tabela própria por material); só o modo "Snapmaker" embutido a lê.
  if (ndefFootprint(c).message > NTAG_CHIPS[0].bytes) {
    delete c.bed_min_temp;
    delete c.bed_max_temp;
  }
  return c;
}

export const serializeOpenSpool = (data) => JSON.stringify(data);

/** Registros para NDEFReader.write(). */
export function toNdefRecords(data) {
  return [{
    recordType: 'mime',
    mediaType: OPENSPOOL_MIME,
    data: new TextEncoder().encode(serializeOpenSpool(data)),
  }];
}

/**
 * Bytes ocupados na área de usuário da NTAG:
 * TLV(03) + registro NDEF (cabeçalho + "application/json" + payload) + TLV terminador (FE).
 */
export function ndefFootprint(data) {
  const payload = new TextEncoder().encode(typeof data === 'string' ? data : serializeOpenSpool(data)).length;
  const typeLen = OPENSPOOL_MIME.length; // 16
  const recordHeader = payload < 256 ? 3 : 6; // short record vs. normal
  const message = recordHeader + typeLen + payload;
  const tlv = message < 255 ? 2 : 4;
  return { payload, message, total: tlv + message + 1 };
}

export function chipFit(data) {
  const { payload, message, total } = ndefFootprint(data);
  return {
    payload,
    message,
    total,
    chips: NTAG_CHIPS.map((c) => ({ ...c, fits: message <= c.bytes, pct: Math.min(100, Math.round((message / c.bytes) * 100)) })),
  };
}

/** Valida o mínimo que o firmware precisa + avisos úteis. */
export function validateOpenSpool(data, source = null) {
  const errors = [];
  const warnings = [];
  if (data.protocol !== 'openspool') errors.push('protocol deve ser "openspool"');
  if (!data.type) errors.push('Tipo de material obrigatório');
  if (!/^[0-9A-F]{6}$/.test(data.color_hex || '')) errors.push('Cor precisa ser hexadecimal (#RRGGBB)');
  // buildOpenSpool cai em branco quando a cor do cadastro não é hex (ex.: "Vermelho").
  if (source) {
    const raw = String(source.cor || '').trim();
    if (!raw) warnings.push('Filamento sem cor cadastrada: vai gravado como branco (FFFFFF).');
    else if (!normalizeHex(raw)) errors.push(`Cor "${raw}" não é hexadecimal. Edite o filamento e escolha a cor no seletor.`);
  }
  if (!data.min_temp) warnings.push('Sem temperatura de impressão: a U1 vai usar 0 °C como temperatura de camada.');
  if (data.min_temp && data.max_temp && data.min_temp > data.max_temp) errors.push('Temperatura de impressão maior que a máxima do bico');
  const preset = profileTemps(data.brand, data.type, data.subtype);
  if (preset && data.min_temp && (data.min_temp < preset.print - 30 || data.min_temp > preset.max + 15)) {
    warnings.push(`${data.min_temp} °C está fora do comum para ${data.type} (perfil Orca: ${preset.print} °C). Confira com o fabricante.`);
  }
  if (preset && data.bed_min_temp && Math.abs(data.bed_min_temp - preset.bed) > 25) {
    warnings.push(`Mesa a ${data.bed_min_temp} °C está fora do comum para ${data.type} (perfil Orca: ${preset.bed} °C).`);
  }
  if (!KNOWN_BRANDS.includes(data.brand)) {
    warnings.push(`Marca "${data.brand}" não tem perfil U1 no Snapmaker Orca: o filamento fica oculto, a menos que a U1 esteja em "OpenRFID (force generic vendor)".`);
  } else if (!hasOrcaProfile(data.brand, data.type, data.subtype)) {
    warnings.push(`O Snapmaker Orca (v2.3.2) não tem o perfil "${data.brand} ${data.type} ${data.subtype}". Prefira uma combinação com perfil, ou use "Generic".`);
  }
  if (!SUBTYPES.includes(data.subtype)) {
    warnings.push(`Variação "${data.subtype}" não é mapeada pelo firmware da U1.`);
  }
  return { errors, warnings, ok: errors.length === 0 };
}

/** Converte JSON OpenSpool lido de uma etiqueta em campos do formulário de filamento. */
export function openSpoolToFilament(data) {
  const color = normalizeHex(data.color_hex) || 'FFFFFF';
  return {
    nome: [data.brand, data.type, data.subtype].filter(Boolean).join(' '),
    cor: `#${color}`,
    marca: data.brand || 'Generic',
    tipoMaterial: String(data.type || 'PLA').toUpperCase(),
    subtipo: data.subtype || 'Basic',
    alpha: parseAlpha(data.alpha),
    coresAdicionais: parseColorList(data.additional_color_hexes || []).map((c) => `#${c}`),
    tempBicoMin: toInt(data.min_temp) ?? '',
    tempBicoMax: toInt(data.max_temp) ?? '',
    tempMesaMin: toInt(data.bed_min_temp) ?? '',
    tempMesaMax: toInt(data.bed_max_temp) ?? '',
    diametro: Number.parseFloat(data.diameter) || 1.75,
    pesoCarretel: toInt(data.weight) || 1000,
  };
}
