// Cliente da Snapmaker U1 (Moonraker). Ver docs/snapmaker-u1-api.md.
// A U1 não tem autenticação: o backend é o único ponto de acesso a ela.
// server.js chama dotenv.config() depois dos imports: carrega o .env aqui também.
import 'dotenv/config';

const HOST = process.env.U1_HOST || '192.168.0.11';
const PORT = process.env.U1_PORT || '7125';

export const U1_BASE = `http://${HOST}:${PORT}`;
export const U1_WS = `ws://${HOST}:${PORT}/websocket`;
export const U1_ENABLED = process.env.U1_ENABLED !== 'false';
// Com U1_DRY_RUN=true os comandos que mexem na máquina são só registrados no log
export const U1_DRY_RUN = process.env.U1_DRY_RUN === 'true';

export class U1Error extends Error {
  constructor(message, status = 502, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const unwrap = async (res) => {
  let body = null;
  try {
    body = await res.json();
  } catch {
    // corpo vazio ou não-JSON
  }
  if (!res.ok) {
    const msg = body?.error?.message || `U1 respondeu ${res.status}`;
    // 401/403 da impressora não é sessão expirada no painel (o front faria logout): vira 502
    const status = res.status >= 500 || res.status === 401 || res.status === 403 ? 502 : res.status;
    throw new U1Error(msg, status, body?.error?.code);
  }
  return body?.result;
};

const request = async (method, path, { body, timeout = 5000 } = {}) => {
  if (!U1_ENABLED) throw new U1Error('Integração com a impressora desativada (U1_ENABLED=false)', 503);
  let res;
  try {
    res = await fetch(U1_BASE + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    const reason = error.name === 'TimeoutError' ? 'tempo esgotado' : error.cause?.code || error.message;
    throw new U1Error(`Impressora inacessível (${reason})`, 504, 'OFFLINE');
  }
  return unwrap(res);
};

export const u1Get = (path, opts) => request('GET', path, opts);
export const u1Post = (path, body, opts) => request('POST', path, { ...opts, body });

// Nomes têm espaço, acento e cirílico: codifica cada parte do caminho
export const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');
export const u1FileUrl = (root, name) => `${U1_BASE}/server/files/${root}/${encodePath(name)}`;

// Busca um arquivo bruto (imagem, vídeo, gcode). Repassa Range quando houver.
export const u1FetchFile = async (root, name, { range, timeout = 15000 } = {}) => {
  if (!U1_ENABLED) throw new U1Error('Integração com a impressora desativada', 503);
  try {
    return await fetch(u1FileUrl(root, name), {
      headers: range ? { Range: range } : undefined,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    throw new U1Error(`Impressora inacessível (${error.cause?.code || error.message})`, 504, 'OFFLINE');
  }
};

// Chamada JSON-RPC pontual pelo WebSocket (só para métodos que não têm REST, ex.: camera.start_monitor)
export const u1Rpc = (method, params = {}, { timeout = 5000 } = {}) =>
  new Promise((resolve, reject) => {
    if (typeof globalThis.WebSocket !== 'function') {
      reject(new U1Error('WebSocket indisponível nesta versão do Node (precisa 22+)', 501));
      return;
    }
    const ws = new WebSocket(U1_WS);
    const id = Math.floor(Math.random() * 1e9);
    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* ignore */ }
      reject(new U1Error(`Sem resposta para ${method}`, 504, 'OFFLINE'));
    }, timeout);
    const finish = (fn, value) => {
      clearTimeout(timer);
      try { ws.close(); } catch { /* ignore */ }
      fn(value);
    };
    ws.addEventListener('open', () => ws.send(JSON.stringify({ jsonrpc: '2.0', method, params, id })));
    ws.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.id === id) {
        if (msg.error) finish(reject, new U1Error(msg.error.message, 502, msg.error.code));
        else finish(resolve, msg.result);
        return;
      }
      // camera.start_monitor responde com notificação, não com resposta ao id
      if (msg.method === 'notify_camera_status_change') finish(resolve, msg.params?.[0]);
    });
    ws.addEventListener('error', () => finish(reject, new U1Error('Falha no WebSocket da impressora', 504, 'OFFLINE')));
  });
