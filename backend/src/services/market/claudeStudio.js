// "Estúdio" do Market com o Claude CLI instalado no servidor.
// - Junta as fotos e quadros dos vídeos do post (ffmpeg), reduzidos a 1280 px.
// - Chama `claude -p` SEM ferramentas: as imagens vão embutidas na mensagem (stream-json),
//   então o Claude não lê nem executa nada no servidor.
// - Recebe JSON validado por schema e, para edição/narração, renderiza o vídeo com ffmpeg.
import 'dotenv/config';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, execFileSync } from 'child_process';
import { v4 as uuidv4 } from 'uuid';
import { claudeEnv, getClaudeToken, getClaudeModel } from './claudeAuth.js';

// O serviço (systemd --user) não tem ~/.local/bin no PATH: procura lá se CLAUDE_BIN não foi definido
const localClaude = path.join(os.homedir(), '.local', 'bin', 'claude');
const CLAUDE_BIN = process.env.CLAUDE_BIN || (fs.existsSync(localClaude) ? localClaude : 'claude');
const CLAUDE_TIMEOUT_MS = Number(process.env.CLAUDE_TIMEOUT_MS) || 8 * 60 * 1000;
const MAX_IMAGES = 18;

// ---------- utilidades de processo ----------

const run = (cmd, args, { input, timeout = 120000, cwd, env } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: env || process.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${path.basename(cmd)} passou do tempo limite`));
    }, timeout);
    // Processo que sai antes de ler a entrada (ex.: login expirado) gera EPIPE no stdin:
    // sem este handler o erro derruba o backend inteiro
    child.stdin.on('error', () => {});
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e.code === 'ENOENT' ? new Error(`${cmd} não está instalado no servidor`) : e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(`${path.basename(cmd)} saiu com código ${code}: ${err.slice(-400) || out.slice(-400)}`));
    });
    if (input) child.stdin.end(input);
    else child.stdin.end();
  });

let ffmpegOk = null;
export const hasFfmpeg = () => {
  if (ffmpegOk === null) {
    try {
      execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
      execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
      ffmpegOk = true;
    } catch {
      ffmpegOk = false;
    }
  }
  return ffmpegOk;
};

let fontFile;
const findFont = () => {
  if (fontFile !== undefined) return fontFile;
  fontFile = null;
  try {
    const f = execFileSync('fc-match', ['-f', '%{file}', 'sans:bold'], { encoding: 'utf8' }).trim();
    if (f && fs.existsSync(f)) fontFile = f;
  } catch {
    for (const f of [
      '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
      '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
      '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    ]) {
      if (fs.existsSync(f)) {
        fontFile = f;
        break;
      }
    }
  }
  return fontFile;
};

export const probeDuration = async (src) => {
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', src], { timeout: 30000 });
  return Number(out.trim()) || 0;
};

const shrinkImage = (src, dest) =>
  run('ffmpeg', ['-y', '-v', 'error', '-i', src, '-vf', "scale='min(1280,iw)':-2", '-frames:v', '1', '-q:v', '4', dest], { timeout: 60000 });

const grabFrame = (src, t, dest) =>
  run('ffmpeg', ['-y', '-v', 'error', '-ss', t.toFixed(2), '-i', src, '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-q:v', '4', dest], {
    timeout: 60000,
  });

// ---------- entradas para o Claude ----------

// media: [{ kind:'image'|'video', src: caminho local ou URL http, label }]
export async function prepareInputs(media, workdir) {
  if (!hasFfmpeg()) throw new Error('ffmpeg não está instalado no servidor (sudo apt install ffmpeg)');
  const images = []; // { file, caption }
  const videos = []; // { index, label, src, duration }
  let n = 0;
  for (const m of media) {
    if (images.length >= MAX_IMAGES) break;
    if (m.kind === 'image') {
      n += 1;
      const file = path.join(workdir, `foto_${String(n).padStart(2, '0')}.jpg`);
      try {
        await shrinkImage(m.src, file);
        images.push({ file, caption: `Foto ${n}: ${m.label}` });
      } catch {
        // imagem ilegível: ignora
      }
    } else {
      const index = videos.length + 1;
      let duration = 0;
      try {
        duration = await probeDuration(m.src);
      } catch {
        continue;
      }
      if (!duration) continue;
      videos.push({ index, label: m.label, src: m.src, duration });
      // 5 quadros espalhados + o último (peça pronta)
      const times = [0.08, 0.3, 0.5, 0.7, 0.88].map((p) => p * duration).concat([Math.max(0, duration - 0.15)]);
      for (const t of times) {
        if (images.length >= MAX_IMAGES) break;
        const file = path.join(workdir, `video${index}_${t.toFixed(1)}s.jpg`);
        try {
          await grabFrame(m.src, t, file);
          images.push({ file, caption: `Vídeo ${index} (${m.label}), quadro em ${t.toFixed(1)} s de ${duration.toFixed(1)} s` });
        } catch {
          // segue sem este quadro
        }
      }
    }
  }
  return { images, videos };
}

// ---------- chamada ao Claude CLI ----------

// Erros comuns do CLI no servidor, em português e com o que fazer
export const CLAUDE_AUTH_HELP =
  'O Claude não está conectado (login expirado ou token inválido). Vá em Configurações → Claude e cole um token novo: gere no seu computador com "claude setup-token".';

// O CLI registra mais de um modelo por chamada (usa um auxiliar barato internamente):
// o principal é o de maior custo (medido: Sonnet US$ 0,03 x auxiliar US$ 0,0001 na mesma chamada)
const mainModel = (usage) =>
  Object.entries(usage || {}).sort((a, b) => (b[1]?.costUSD || 0) - (a[1]?.costUSD || 0))[0]?.[0] || null;

function friendlyClaudeError(raw) {
  const text = String(raw || '');
  const unknown = /unrecognized_model[^{]*\{"model":"([^"]+)"/.exec(text);
  if (unknown || /unrecognized model|model.*not (found|available)/i.test(text)) {
    return Object.assign(new Error(`Modelo não reconhecido${unknown ? ` ("${unknown[1]}")` : ''}. Escolha outro em Configurações → Claude.`), {
      code: 'CLAUDE_MODEL',
      detail: text.slice(-300),
    });
  }
  if (/OAuth|authenticat|not logged in|login|invalid api key|401|403/i.test(text)) {
    return Object.assign(new Error(CLAUDE_AUTH_HELP), { code: 'CLAUDE_AUTH', detail: text.slice(-300) });
  }
  if (/rate.?limit|usage limit|overloaded|529|429/i.test(text)) {
    return Object.assign(new Error('O Claude está sem limite de uso agora (cota da conta). Tente de novo mais tarde.'), { detail: text.slice(-300) });
  }
  if (/não está instalado|ENOENT/i.test(text)) return new Error('O Claude CLI não foi encontrado no servidor (defina CLAUDE_BIN no .env).');
  return Object.assign(new Error('O Claude não conseguiu concluir. Tente de novo; se repetir, veja os detalhes.'), { detail: text.slice(-400) });
}

export async function askClaude({ prompt, images, schema }) {
  const content = [{ type: 'text', text: prompt }];
  for (const img of images) {
    content.push({ type: 'text', text: img.caption });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(img.file).toString('base64') } });
  }
  const message = JSON.stringify({ type: 'user', message: { role: 'user', content } });
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--tools', '',
    '--permission-mode', 'dontAsk',
    '--json-schema', JSON.stringify(schema),
  ];
  const model = getClaudeModel();
  if (model) args.push('--model', model);
  // cwd vazio: o CLI não enxerga o projeto
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'neurelix-claude-cwd-'));
  try {
    let out;
    try {
      out = await run(CLAUDE_BIN, args, { input: message + '\n', timeout: CLAUDE_TIMEOUT_MS, cwd, env: claudeEnv() });
    } catch (error) {
      throw friendlyClaudeError(error.message);
    }
    const result = out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .find((l) => l?.type === 'result');
    if (!result) throw new Error('O Claude não devolveu resultado');
    if (result.is_error || !result.structured_output) {
      throw friendlyClaudeError(`O Claude não concluiu: ${String(result.result || result.subtype).slice(0, 300)}`);
    }
    return { data: result.structured_output, cost: result.total_cost_usd, turns: result.num_turns, model: mainModel(result.modelUsage) || model || null };
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

// ---------- renderização do vídeo editado ----------

const FORMATS = {
  '9:16': { w: 1080, h: 1920 },
  '1:1': { w: 1080, h: 1080 },
  '16:9': { w: 1920, h: 1080 },
};

// drawtext não quebra linha: quebra por palavras
const wrap = (text, max) => {
  // "R$ 89,90" e "4,4 h" não se separam na quebra (espaço inquebrável)
  const words = String(text || '')
    .replace(/[ \t\r\n]+/g, ' ')
    .replace(/(R\$|US\$)\s+(?=\d)/g, '$1 ')
    .replace(/(\d)\s+(h|g|mm|cm|s|min)\b/g, '$1 $2')
    .trim()
    .split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > max && line) {
      lines.push(line);
      line = w;
    } else line = (line + ' ' + w).trim();
  }
  if (line) lines.push(line);
  return lines.slice(0, 4).join('\n');
};

const clamp = (v, min, max, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

// plan: { inicio, fim, duracao, formato, enquadramentoX, congelarFinal, textoAbertura, textoFinal }
// legendas: [{ inicio, fim, texto }] no tempo do vídeo final
export async function renderEdit({ source, plan, legendas = [], outFile, workdir }) {
  const fmt = FORMATS[plan.formato] || FORMATS['9:16'];
  const duration = source.duration;
  const start = clamp(plan.inicio, 0, Math.max(0, duration - 0.5), 0);
  const end = clamp(plan.fim, start + 0.5, duration, duration);
  const target = clamp(plan.duracao, 4, 60, Math.min(20, end - start));
  const speed = clamp((end - start) / target, 0.25, 40, 1);
  const hold = clamp(plan.congelarFinal, 0, 6, 2);
  const x = clamp(plan.enquadramentoX, 0, 1, 0.5);
  const total = (end - start) / speed + hold;

  const filters = [`setpts=(PTS-STARTPTS)/${speed.toFixed(4)}`];
  const ratio = fmt.w / fmt.h;
  // recorte no formato pedido, deslocado para onde está a peça
  filters.push(
    `crop='min(iw,ih*${ratio.toFixed(5)})':'min(ih,iw/${ratio.toFixed(5)})':'(iw-ow)*${x.toFixed(3)}':'(ih-oh)/2'`,
    `scale=${fmt.w}:${fmt.h}:flags=lanczos`,
    'setsar=1'
  );
  if (hold > 0) filters.push(`tpad=stop_mode=clone:stop_duration=${hold.toFixed(2)}`);

  const font = findFont();
  const textBits = [];
  if (font) {
    const chars = fmt.w < fmt.h ? 24 : 40;
    const size = Math.round(fmt.w / (fmt.w < fmt.h ? 17 : 26));
    const lineH = Math.round(size * 1.55);
    // Uma drawtext por linha: quebra dentro do textfile vira um "□" em algumas versões do ffmpeg
    // e desalinha o centro. yTop = posição (em fração da altura) da primeira linha.
    const draw = (text, enable, yTop, anchorBottom = false) => {
      const lines = wrap(text, chars).split('\n').filter(Boolean);
      const firstY = anchorBottom ? `h*${yTop}-${lines.length * lineH}` : `h*${yTop}`;
      lines.forEach((line, i) => {
        const file = path.join(workdir, `txt_${uuidv4()}.txt`);
        fs.writeFileSync(file, line);
        textBits.push(
          `drawtext=fontfile='${font}':textfile='${file}':expansion=none:fontcolor=white:fontsize=${size}` +
            `:box=1:boxcolor=black@0.55:boxborderw=${Math.round(size * 0.35)}:x=(w-text_w)/2:y=${firstY}+${i * lineH}:enable='${enable}'`
        );
      });
    };
    if (plan.textoAbertura) draw(plan.textoAbertura, 'between(t,0,2.8)', 0.12);
    if (plan.textoFinal) draw(plan.textoFinal, `gte(t,${Math.max(0, total - Math.max(hold, 2.5)).toFixed(2)})`, 0.62, true);
    for (const l of legendas.slice(0, 30)) {
      const a = clamp(l.inicio, 0, total, 0);
      const b = clamp(l.fim, a + 0.3, total, a + 2);
      if (l.texto) draw(l.texto, `between(t,${a.toFixed(2)},${b.toFixed(2)})`, 0.84, true);
    }
  }

  const args = [
    '-y', '-v', 'error',
    '-ss', start.toFixed(2), '-to', end.toFixed(2), '-i', source.src,
    '-vf', [...filters, ...textBits].join(','),
    '-an', '-r', '30',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    outFile,
  ];
  await run('ffmpeg', args, { timeout: 10 * 60 * 1000 });
  return { duration: total, speed, start, end, format: plan.formato in FORMATS ? plan.formato : '9:16', withText: Boolean(font) };
}

// Teste de conexão (Configurações → Claude): pergunta mínima, sem ferramentas
export async function testClaude() {
  const via = getClaudeToken() ? 'token' : 'login do servidor';
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'neurelix-claude-cwd-'));
  const started = Date.now();
  try {
    const model = getClaudeModel();
    const out = await run(CLAUDE_BIN, ['-p', 'Responda só com a palavra: ok', '--tools', '', '--output-format', 'json', ...(model ? ['--model', model] : [])], {
      timeout: 90000,
      cwd,
      env: claudeEnv(),
    });
    const result = JSON.parse(out.trim().split('\n').pop());
    if (result.is_error) throw new Error(String(result.result || result.subtype));
    return {
      ok: true,
      via,
      ms: Date.now() - started,
      resposta: String(result.result || '').slice(0, 40),
      modelo: mainModel(result.modelUsage) || model || 'padrão da conta',
      credencialExpiraEm: result.credential_expires_at || null,
    };
  } catch (error) {
    const friendly = friendlyClaudeError(error.message);
    return { ok: false, via, ms: Date.now() - started, erro: friendly.message, detalhe: friendly.detail || null, codigo: friendly.code || null };
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}
