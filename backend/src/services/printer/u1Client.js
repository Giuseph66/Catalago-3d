// Cliente da Snapmaker U1 (Moonraker). Ver docs/snapmaker-u1-api.md.
// A U1 não tem autenticação: o backend é o único ponto de acesso a ela.
// server.js chama dotenv.config() depois dos imports: carrega o .env aqui também.
import 'dotenv/config';
import http from 'http';
import crypto from 'crypto';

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

// Cliente WebSocket mínimo (Node < 22 não tem WebSocket global; o servidor roda Node 20).
// Só o necessário para uma chamada: handshake, enviar 1 texto mascarado, ler textos.
const rawWsRpc = (method, params, timeout) =>
  new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1e9);
    const req = http.request({
      host: HOST,
      port: PORT,
      path: '/websocket',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'),
      },
    });
    let socket = null;
    const timer = setTimeout(() => finish(reject, new U1Error(`Sem resposta para ${method}`, 504, 'OFFLINE')), timeout);
    function finish(fn, value) {
      clearTimeout(timer);
      try {
        socket?.destroy();
        req.destroy();
      } catch {
        /* ignore */
      }
      fn(value);
    }
    req.on('error', () => finish(reject, new U1Error('Falha no WebSocket da impressora', 504, 'OFFLINE')));
    req.on('response', (res) => finish(reject, new U1Error(`WebSocket recusado (${res.statusCode})`, 502)));
    req.on('upgrade', (_res, sock, head) => {
      socket = sock;
      const payload = Buffer.from(JSON.stringify({ jsonrpc: '2.0', method, params, id }));
      const mask = crypto.randomBytes(4);
      const len = payload.length;
      const header = len < 126 ? Buffer.from([0x81, 0x80 | len]) : Buffer.from([0x81, 0x80 | 126, len >> 8, len & 255]);
      const masked = Buffer.from(payload.map((b, i) => b ^ mask[i % 4]));
      sock.write(Buffer.concat([header, mask, masked]));
      let buf = head?.length ? Buffer.from(head) : Buffer.alloc(0);
      const onData = (chunk) => {
        if (chunk) buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
          let len2 = buf[1] & 127;
          let off = 2;
          if (len2 === 126) {
            if (buf.length < 4) return;
            len2 = buf.readUInt16BE(2);
            off = 4;
          } else if (len2 === 127) {
            if (buf.length < 10) return;
            len2 = Number(buf.readBigUInt64BE(2));
            off = 10;
          }
          if (buf.length < off + len2) return;
          const opcode = buf[0] & 15;
          const text = buf.subarray(off, off + len2).toString('utf8');
          buf = buf.subarray(off + len2);
          if (opcode !== 1) continue;
          let msg;
          try {
            msg = JSON.parse(text);
          } catch {
            continue;
          }
          if (msg.id === id) {
            if (msg.error) finish(reject, new U1Error(msg.error.message, 502, msg.error.code));
            else finish(resolve, msg.result);
            return;
          }
          if (msg.method === 'notify_camera_status_change') {
            finish(resolve, msg.params?.[0]);
            return;
          }
        }
      };
      sock.on('data', onData);
      sock.on('error', () => finish(reject, new U1Error('Falha no WebSocket da impressora', 504, 'OFFLINE')));
      onData();
    });
    req.end();
  });

// Chamada JSON-RPC pontual pelo WebSocket (só para métodos que não têm REST, ex.: camera.start_monitor)
export const u1Rpc = (method, params = {}, { timeout = 5000 } = {}) =>
  new Promise((resolve, reject) => {
    if (typeof globalThis.WebSocket !== 'function') {
      rawWsRpc(method, params, timeout).then(resolve, reject);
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
