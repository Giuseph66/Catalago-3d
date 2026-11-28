// Token do Claude configurado pelo painel (Configurações → Claude).
// Gerado com `claude setup-token` em qualquer computador: é da conta, não da máquina.
// Fica criptografado no banco (AES-256-GCM, chave derivada do JWT_SECRET) e nunca volta inteiro pela API.
// Sem token salvo, o CLI usa o login normal do servidor.
import 'dotenv/config';
import crypto from 'crypto';
import db from '../../config/database.js';

const KEY_NAME = 'claude_oauth_token';
const key = () => crypto.createHash('sha256').update(`${process.env.JWT_SECRET || ''}|claude-token`).digest();

const encrypt = (text) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
};

const decrypt = (stored) => {
  const [iv, tag, data] = String(stored).split('.').map((s) => Buffer.from(s, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
};

export function getClaudeToken() {
  const row = db.prepare('SELECT valor FROM app_secrets WHERE chave = ?').get(KEY_NAME);
  if (!row) return null;
  try {
    return decrypt(row.valor);
  } catch {
    // JWT_SECRET mudou: token ilegível, trata como não configurado
    return null;
  }
}

export function setClaudeToken(token) {
  const t = String(token || '').trim();
  if (t.length < 20 || /\s/.test(t)) {
    throw Object.assign(new Error('Token inválido: cole o valor inteiro que o "claude setup-token" mostrou'), { status: 400 });
  }
  db.prepare(
    `INSERT INTO app_secrets (chave, valor, updatedAt) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, updatedAt = CURRENT_TIMESTAMP`
  ).run(KEY_NAME, encrypt(t));
}

export function clearClaudeToken() {
  db.prepare('DELETE FROM app_secrets WHERE chave = ?').run(KEY_NAME);
}

export function claudeTokenInfo() {
  const row = db.prepare('SELECT updatedAt FROM app_secrets WHERE chave = ?').get(KEY_NAME);
  const token = row ? getClaudeToken() : null;
  return {
    configurado: Boolean(token),
    final: token ? `…${token.slice(-4)}` : null,
    atualizadoEm: row?.updatedAt || null,
    ilegivel: Boolean(row && !token),
    ...claudeModelInfo(),
  };
}

// Variáveis de ambiente para o processo do CLI: token do painel tem prioridade sobre o login do servidor
export function claudeEnv() {
  const token = getClaudeToken();
  return token ? { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: token } : { ...process.env };
}

// ---------- Modelo (Configurações → Claude) ----------
// Vazio = CLAUDE_MODEL do .env, ou o padrão da conta. Aceita apelido (sonnet, opus, haiku) ou ID completo.
const MODEL_KEY = 'claude_model';
export const MODEL_RE = /^[a-z0-9][a-z0-9.\-[\]]{1,63}$/i;

export function getClaudeModel() {
  const row = db.prepare('SELECT valor FROM app_secrets WHERE chave = ?').get(MODEL_KEY);
  return row?.valor || process.env.CLAUDE_MODEL || '';
}

export function setClaudeModel(model) {
  const m = String(model || '').trim();
  if (!m) {
    db.prepare('DELETE FROM app_secrets WHERE chave = ?').run(MODEL_KEY);
    return;
  }
  if (!MODEL_RE.test(m)) throw Object.assign(new Error('Nome de modelo inválido'), { status: 400 });
  db.prepare(
    `INSERT INTO app_secrets (chave, valor, updatedAt) VALUES (?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, updatedAt = CURRENT_TIMESTAMP`
  ).run(MODEL_KEY, m);
}

export function claudeModelInfo() {
  const row = db.prepare('SELECT valor FROM app_secrets WHERE chave = ?').get(MODEL_KEY);
  return { modelo: row?.valor || '', modeloEnv: process.env.CLAUDE_MODEL || '' };
}
