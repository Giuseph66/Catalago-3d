import db from '../config/database.js';

// Maior memória de usuário entre as NTAG suportadas (NTAG216).
const MAX_PAYLOAD_BYTES = 888;

const toIntOrNull = (value) => {
    if (value === undefined || value === null || value === '') return null;
    const n = Number.parseInt(value, 10);
    return Number.isFinite(n) ? n : null;
};

const toFloatOrNull = (value) => {
    if (value === undefined || value === null || value === '') return null;
    const n = Number.parseFloat(value);
    return Number.isFinite(n) ? n : null;
};

const normalizeHexList = (value) => {
    let list = value;
    if (typeof list === 'string') {
        try { list = JSON.parse(list); } catch { list = list.split(','); }
    }
    if (!Array.isArray(list)) return null;
    const clean = list
        .map((c) => String(c).trim().replace(/^#/, '').toUpperCase())
        .filter((c) => /^[0-9A-F]{6}$/.test(c))
        .slice(0, 4); // firmware aceita até 5 cores no total (1 principal + 4)
    return JSON.stringify(clean);
};

/**
 * Normaliza os campos OpenSpool vindos do body. Campos ausentes viram undefined
 * (para o COALESCE manter o valor atual no update).
 */
const readOpenSpoolFields = (body) => {
    const out = {};
    if (body.marca !== undefined) out.marca = String(body.marca || '').trim() || 'Generic';
    if (body.tipoMaterial !== undefined) out.tipoMaterial = String(body.tipoMaterial || '').trim().toUpperCase() || 'PLA';
    if (body.subtipo !== undefined) out.subtipo = String(body.subtipo || '').trim() || 'Basic';
    if (body.alpha !== undefined) {
        const a = toIntOrNull(body.alpha);
        out.alpha = a === null ? 255 : Math.max(0, Math.min(255, a));
    }
    if (body.coresAdicionais !== undefined) out.coresAdicionais = normalizeHexList(body.coresAdicionais) ?? '[]';
    for (const k of ['tempBicoMin', 'tempBicoMax', 'tempMesaMin', 'tempMesaMax']) {
        if (body[k] !== undefined) out[k] = toIntOrNull(body[k]);
    }
    if (body.diametro !== undefined) out.diametro = toFloatOrNull(body.diametro) ?? 1.75;
    return out;
};

/**
 * UID de etiqueta NFC no formato usado pelo firmware estendido / SpoolLink:
 * hexadecimal maiúsculo sem separadores (ex.: 04A1B2C3D4E5F6).
 * A Web NFC entrega como "04:a1:b2:...".
 */
export const normalizeUid = (raw) => {
    const uid = String(raw || '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
    return uid.length >= 8 && uid.length <= 20 && uid.length % 2 === 0 ? uid : null;
};

const listTagsStmt = () => db.prepare('SELECT * FROM filament_tags WHERE filamentoId = ? ORDER BY id');

const withTags = (filament) => {
    if (!filament) return filament;
    return { ...filament, tags: listTagsStmt().all(filament.id) };
};

export const getFilaments = async (req, res) => {
    try {
        const filaments = db.prepare('SELECT * FROM filaments ORDER BY id DESC').all();
        const tags = db.prepare('SELECT * FROM filament_tags ORDER BY id').all();
        const byFilament = new Map();
        for (const tag of tags) {
            if (!byFilament.has(tag.filamentoId)) byFilament.set(tag.filamentoId, []);
            byFilament.get(tag.filamentoId).push(tag);
        }
        res.json(filaments.map((f) => ({ ...f, tags: byFilament.get(f.id) || [] })));
    } catch (error) {
        res.status(500).json({ error: 'Erro ao buscar filamentos' });
    }
};

export const createFilament = async (req, res) => {
    const { nome, cor, pesoTotal, custoPorGrama, precoPago, pesoCarretel, quantidadeCarreteis, status } = req.body;
    const os = readOpenSpoolFields(req.body);

    try {
        const stmt = db.prepare(`
      INSERT INTO filaments (
        nome, cor, pesoTotal, custoPorGrama, precoPago, pesoCarretel, quantidadeCarreteis, status,
        marca, tipoMaterial, subtipo, alpha, coresAdicionais,
        tempBicoMin, tempBicoMax, tempMesaMin, tempMesaMax, diametro
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

        const info = stmt.run(
            nome, cor, pesoTotal, custoPorGrama, precoPago || null, pesoCarretel || null, quantidadeCarreteis || 1, status || 'Disponível',
            os.marca ?? 'Generic', os.tipoMaterial ?? 'PLA', os.subtipo ?? 'Basic', os.alpha ?? 255, os.coresAdicionais ?? '[]',
            os.tempBicoMin ?? null, os.tempBicoMax ?? null, os.tempMesaMin ?? null, os.tempMesaMax ?? null, os.diametro ?? 1.75
        );

        const newFilament = db.prepare('SELECT * FROM filaments WHERE id = ?').get(info.lastInsertRowid);
        res.status(201).json(withTags(newFilament));
    } catch (error) {
        res.status(400).json({ error: 'Erro ao criar filamento' });
    }
};

export const updateFilament = async (req, res) => {
    const { id } = req.params;
    const { nome, cor, pesoTotal, pesoUsado, custoPorGrama, precoPago, pesoCarretel, quantidadeCarreteis, status } = req.body;
    const os = readOpenSpoolFields(req.body);

    try {
        const stmt = db.prepare(`
      UPDATE filaments
      SET nome = COALESCE(?, nome),
          cor = COALESCE(?, cor),
          pesoTotal = COALESCE(?, pesoTotal),
          pesoUsado = COALESCE(?, pesoUsado),
          custoPorGrama = COALESCE(?, custoPorGrama),
          precoPago = COALESCE(?, precoPago),
          pesoCarretel = COALESCE(?, pesoCarretel),
          quantidadeCarreteis = COALESCE(?, quantidadeCarreteis),
          status = COALESCE(?, status),
          marca = COALESCE(?, marca),
          tipoMaterial = COALESCE(?, tipoMaterial),
          subtipo = COALESCE(?, subtipo),
          alpha = COALESCE(?, alpha),
          coresAdicionais = COALESCE(?, coresAdicionais),
          diametro = COALESCE(?, diametro),
          updatedAt = CURRENT_TIMESTAMP
      WHERE id = ?
    `);

        stmt.run(
            nome, cor, pesoTotal, pesoUsado, custoPorGrama, precoPago, pesoCarretel, quantidadeCarreteis, status,
            os.marca, os.tipoMaterial, os.subtipo, os.alpha, os.coresAdicionais, os.diametro,
            id
        );

        // Temperaturas podem ser limpas (NULL), então são atualizadas só quando enviadas.
        for (const k of ['tempBicoMin', 'tempBicoMax', 'tempMesaMin', 'tempMesaMax']) {
            if (k in os) {
                db.prepare(`UPDATE filaments SET ${k} = ? WHERE id = ?`).run(os[k], id);
            }
        }

        const updatedFilament = db.prepare('SELECT * FROM filaments WHERE id = ?').get(id);

        if (!updatedFilament) {
            return res.status(404).json({ error: 'Filamento não encontrado' });
        }

        res.json(withTags(updatedFilament));
    } catch (error) {
        res.status(400).json({ error: 'Erro ao atualizar filamento' });
    }
};

export const deleteFilament = async (req, res) => {
    const { id } = req.params;

    try {
        const result = db.prepare('DELETE FROM filaments WHERE id = ?').run(id);

        if (result.changes === 0) {
            return res.status(404).json({ error: 'Filamento não encontrado' });
        }

        res.json({ message: 'Filamento removido com sucesso' });
    } catch (error) {
        res.status(500).json({ error: 'Erro ao remover filamento' });
    }
};

/**
 * GET /filaments/tags/:uid — identifica um carretel pela etiqueta lida no celular.
 */
export const getFilamentByTag = async (req, res) => {
    const uid = normalizeUid(req.params.uid);
    if (!uid) return res.status(400).json({ error: 'UID inválido' });

    try {
        const tag = db.prepare('SELECT * FROM filament_tags WHERE uid = ?').get(uid);
        if (!tag) return res.status(404).json({ error: 'Etiqueta não vinculada a nenhum filamento', uid });

        db.prepare('UPDATE filament_tags SET ultimaLeitura = CURRENT_TIMESTAMP WHERE id = ?').run(tag.id);
        const filament = db.prepare('SELECT * FROM filaments WHERE id = ?').get(tag.filamentoId);
        res.json({ tag: { ...tag, ultimaLeitura: new Date().toISOString() }, filament: withTags(filament) });
    } catch (error) {
        res.status(500).json({ error: 'Erro ao buscar etiqueta' });
    }
};

/**
 * POST /filaments/:id/tags — vincula (ou move) uma etiqueta a este filamento.
 * Mesma regra do SpoolLink: um UID pertence a um único carretel; se estava em
 * outro filamento, é transferido.
 * Body: { uid, payload?, gravada?: boolean }
 */
export const linkFilamentTag = async (req, res) => {
    const { id } = req.params;
    const uid = normalizeUid(req.body.uid);
    if (!uid) return res.status(400).json({ error: 'UID inválido' });

    let payload = null;
    if (req.body.payload !== undefined && req.body.payload !== null) {
        payload = typeof req.body.payload === 'string' ? req.body.payload : JSON.stringify(req.body.payload);
        try {
            const parsed = JSON.parse(payload);
            if (parsed?.protocol !== 'openspool') throw new Error('protocol');
        } catch {
            return res.status(400).json({ error: 'Payload não é um JSON OpenSpool válido' });
        }
        if (Buffer.byteLength(payload, 'utf8') > MAX_PAYLOAD_BYTES) {
            return res.status(400).json({ error: `Payload excede ${MAX_PAYLOAD_BYTES} bytes` });
        }
    }

    try {
        const filament = db.prepare('SELECT id FROM filaments WHERE id = ?').get(id);
        if (!filament) return res.status(404).json({ error: 'Filamento não encontrado' });

        const gravada = Boolean(req.body.gravada);
        const previous = db.prepare('SELECT * FROM filament_tags WHERE uid = ?').get(uid);

        if (previous) {
            db.prepare(`
                UPDATE filament_tags
                SET filamentoId = ?,
                    payload = COALESCE(?, payload),
                    gravadoEm = CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE gravadoEm END
                WHERE id = ?
            `).run(id, payload, gravada ? 1 : 0, previous.id);
        } else {
            db.prepare(`
                INSERT INTO filament_tags (filamentoId, uid, payload, gravadoEm)
                VALUES (?, ?, ?, CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END)
            `).run(id, uid, payload, gravada ? 1 : 0);
        }

        const tag = db.prepare('SELECT * FROM filament_tags WHERE uid = ?').get(uid);
        const movedFrom = previous && String(previous.filamentoId) !== String(id) ? previous.filamentoId : null;
        res.status(previous ? 200 : 201).json({ tag, movedFrom });
    } catch (error) {
        res.status(500).json({ error: 'Erro ao vincular etiqueta' });
    }
};

/**
 * DELETE /filaments/:id/tags/:uid — desvincula a etiqueta (não apaga a tag física).
 */
export const unlinkFilamentTag = async (req, res) => {
    const uid = normalizeUid(req.params.uid);
    if (!uid) return res.status(400).json({ error: 'UID inválido' });

    try {
        const result = db.prepare('DELETE FROM filament_tags WHERE uid = ? AND filamentoId = ?').run(uid, req.params.id);
        if (result.changes === 0) return res.status(404).json({ error: 'Etiqueta não encontrada neste filamento' });
        res.json({ message: 'Etiqueta desvinculada' });
    } catch (error) {
        res.status(500).json({ error: 'Erro ao desvincular etiqueta' });
    }
};
