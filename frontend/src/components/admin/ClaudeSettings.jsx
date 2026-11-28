import { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { FaCheckCircle, FaExclamationTriangle, FaKey } from 'react-icons/fa';
import api from '../../services/api';
import { Card, CardContent, CardHeader } from '../ui/Card';
import { Button } from '../ui/Button';
import { apiError } from '../../lib/printer';
import { cn } from '../../lib/utils';

// Modelos da família Claude 5. "Outro" aceita qualquer ID/apelido que o Claude CLI conheça.
const MODELS = [
  { value: '', label: 'Padrão da conta', hint: 'O CLI escolhe (ou CLAUDE_MODEL do servidor, se definido).' },
  { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5', hint: 'Equilíbrio entre qualidade, velocidade e custo. Bom para o dia a dia.' },
  { value: 'claude-opus-5-5', label: 'Opus 5.5', hint: 'Mais caprichado na análise e nos textos; mais lento e consome mais da cota.' },
  { value: 'claude-haiku-5-5', label: 'Haiku 5.5', hint: 'O mais rápido e econômico; textos mais simples.' },
  { value: 'claude-fable-5-2', label: 'Fable 5.2', hint: 'Modelo da família Fable.' },
];

// Conexão do Claude usado no Market. Token gerado com `claude setup-token` em qualquer computador.
export function ClaudeSettings() {
  const [info, setInfo] = useState(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(null);
  const [test, setTest] = useState(null);
  const [model, setModel] = useState(null); // valor escolhido no seletor
  const [custom, setCustom] = useState('');

  const load = () =>
    api
      .get('/claude/status')
      .then((r) => {
        setInfo(r.data);
        const known = MODELS.some((m) => m.value === r.data.modelo);
        setModel(known ? r.data.modelo : 'outro');
        setCustom(known ? '' : r.data.modelo);
      })
      .catch(() => {});

  useEffect(() => {
    load();
  }, []);

  const runTest = async () => {
    setBusy('test');
    setTest(null);
    try {
      const r = await api.post('/claude/test', {}, { timeout: 120000 });
      setTest(r.data);
    } catch (e) {
      setTest({ ok: false, erro: apiError(e) });
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy('save');
    try {
      const r = await api.put('/claude/token', { token });
      setInfo(r.data);
      setToken('');
      toast.success('Token salvo. Testando a conexão…');
      setBusy(null);
      runTest();
    } catch (e) {
      toast.error(apiError(e));
      setBusy(null);
    }
  };

  const saveModel = async () => {
    const modelo = model === 'outro' ? custom.trim() : model;
    setBusy('model');
    try {
      const r = await api.put('/claude/model', { modelo });
      setInfo(r.data);
      toast.success(modelo ? `Modelo: ${modelo}` : 'Usando o modelo padrão');
      setBusy(null);
      runTest();
    } catch (e) {
      toast.error(apiError(e));
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('remove');
    try {
      const r = await api.delete('/claude/token');
      setInfo(r.data);
      setTest(null);
      toast.success('Token removido: volta a usar o login do servidor');
    } catch (e) {
      toast.error(apiError(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="mt-6">
      <CardHeader>
        <h2 className="text-lg font-semibold" style={{ color: 'var(--text)' }}>
          Claude (IA do Market)
        </h2>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-semibold',
              info?.configurado ? 'bg-success-soft text-success' : 'bg-soft text-text-2'
            )}
          >
            <FaKey size={11} />
            {info?.configurado ? `Token salvo ${info.final}` : 'Sem token: usa o login do servidor'}
          </span>
          {info?.atualizadoEm && <span className="text-muted">desde {new Date(info.atualizadoEm.replace(' ', 'T') + 'Z').toLocaleDateString('pt-BR')}</span>}
          {info?.ilegivel && <span className="text-danger">O token salvo não pode ser lido (a chave do servidor mudou). Cole de novo.</span>}
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium" htmlFor="claude-model">
            Modelo
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <select
              id="claude-model"
              className="input-base text-sm"
              value={model ?? ''}
              onChange={(e) => setModel(e.target.value)}
              disabled={model === null}
            >
              {MODELS.map((m) => (
                <option key={m.value || 'default'} value={m.value}>
                  {m.label}
                </option>
              ))}
              <option value="outro">Outro (digitar)</option>
            </select>
            {model === 'outro' && (
              <input className="input-base font-mono text-sm" placeholder="ex.: sonnet ou claude-sonnet-5-5" value={custom} onChange={(e) => setCustom(e.target.value)} />
            )}
            <Button
              type="button"
              size="sm"
              className="shrink-0"
              loading={busy === 'model'}
              disabled={Boolean(busy) || model === null || (model === 'outro' && !custom.trim()) || (model === 'outro' ? custom.trim() : model) === (info?.modelo || '')}
              onClick={saveModel}
            >
              Usar este modelo
            </Button>
          </div>
          <p className="mt-1.5 text-xs text-muted">
            {model === 'outro' ? 'Apelido (sonnet, opus, haiku) ou ID completo do modelo.' : MODELS.find((m) => m.value === model)?.hint}
            {!info?.modelo && info?.modeloEnv ? ` Hoje o servidor usa ${info.modeloEnv} (CLAUDE_MODEL).` : ''}
          </p>
        </div>

        <ol className="list-decimal space-y-1 pl-5 text-sm text-text-2">
          <li>
            No seu computador (onde o Claude Code já está instalado), rode <code className="rounded bg-soft px-1.5 py-0.5 text-ink">claude setup-token</code>.
          </li>
          <li>Faça login no navegador que abrir. No fim, o terminal mostra um token.</li>
          <li>Cole o token abaixo e salve. Ele vale por bastante tempo e não depende de entrar no servidor.</li>
        </ol>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="input-base font-mono text-sm"
            placeholder={info?.configurado ? 'Cole um token novo para substituir' : 'Cole o token aqui'}
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
          <Button type="button" size="sm" className="shrink-0" loading={busy === 'save'} disabled={!token.trim() || Boolean(busy)} onClick={save}>
            Salvar token
          </Button>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" loading={busy === 'test'} disabled={Boolean(busy)} onClick={runTest}>
            Testar conexão
          </Button>
          {info?.configurado && (
            <Button type="button" size="sm" variant="ghost" disabled={Boolean(busy)} onClick={remove}>
              Remover token
            </Button>
          )}
        </div>

        {test && (
          <div
            className={cn(
              'rounded-xl border p-3 text-sm',
              test.ok ? 'border-success/40 bg-success-soft text-success' : 'border-danger/40 bg-danger-soft text-danger'
            )}
          >
            <p className="flex items-start gap-2 font-semibold">
              {test.ok ? <FaCheckCircle className="mt-0.5 shrink-0" /> : <FaExclamationTriangle className="mt-0.5 shrink-0" />}
              {test.ok ? `Conectado (via ${test.via}) · modelo ${test.modelo} · respondeu em ${(test.ms / 1000).toFixed(1)} s` : test.erro}
            </p>
            {test.ok && test.credencialExpiraEm && (
              <p className="mt-1 pl-6 text-xs">
                Credencial válida até{' '}
                {new Date(typeof test.credencialExpiraEm === 'number' && test.credencialExpiraEm < 1e12 ? test.credencialExpiraEm * 1000 : test.credencialExpiraEm).toLocaleString('pt-BR', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
                {test.via === 'login do servidor' ? ' (o login normal renova sozinho enquanto estiver em uso; se falhar, cole um token aqui)' : ''}
              </p>
            )}
            {!test.ok && test.detalhe && (
              <details className="mt-2 text-xs opacity-80">
                <summary className="cursor-pointer">Detalhes técnicos</summary>
                <pre className="mt-1 whitespace-pre-wrap break-all font-mono">{test.detalhe}</pre>
              </details>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
