import { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-hot-toast';
import { FaSearch, FaCheck, FaMagic, FaArrowLeft, FaBoxOpen, FaFilm } from 'react-icons/fa';
import api from '../../../services/api';
import { Modal } from '../../ui/Modal';
import { Button } from '../../ui/Button';
import { Switch } from '../../ui/Switch';
import { apiError } from '../../../lib/printer';
import { cn } from '../../../lib/utils';

const money = (v) => (v ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : 'sem preço');
const cover = (p) => {
  const imgs = (p.media || []).filter((m) => m.tipo !== 'video');
  return (imgs.find((m) => m.isCapa) || imgs[0])?.url;
};

function ProductRow({ p, selected, onClick, highlight }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition-colors hover:border-ink',
        selected ? 'border-ink bg-ink/5' : 'border-border',
        highlight && !selected && 'border-filament/50'
      )}
    >
      <span className="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-soft">
        {cover(p) ? (
          <img
            src={cover(p)}
            alt=""
            className="h-full w-full object-cover"
            loading="lazy"
            onError={(e) => {
              e.currentTarget.style.visibility = 'hidden';
            }}
          />
        ) : (
          <FaBoxOpen className="m-auto mt-4 text-muted" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{p.nome}</span>
        <span className="block truncate text-xs text-muted">
          {money(p.preco)} · {p.status === 'PRONTA_ENTREGA' ? 'pronta entrega' : 'sob encomenda'}
          {p.publicado === 0 || p.publicado === false ? ' · rascunho' : ''}
        </span>
      </span>
      {selected && <FaCheck className="shrink-0 text-ink" size={13} />}
    </button>
  );
}

// ---------- criação a partir da impressão ----------

function CreateFromPost({ postId, onBack, onCreated }) {
  const [draft, setDraft] = useState(null);
  const [form, setForm] = useState(null);
  const [filaments, setFilaments] = useState([]);
  const [categories, setCategories] = useState([]);
  const [choices, setChoices] = useState([]); // por ferramenta: { acao, filamentoId, nome }
  const [midias, setMidias] = useState([]);
  const [cats, setCats] = useState([]);
  const [publicar, setPublicar] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api.get(`/market/${postId}/product-draft`), api.get('/filaments'), api.get('/categories')])
      .then(([d, f, c]) => {
        const dr = d.data;
        setDraft(dr);
        setFilaments(f.data || []);
        setCategories(c.data || []);
        setForm({
          nome: dr.nome || '',
          preco: dr.preco ?? '',
          peso: dr.peso || 1,
          altura: dr.altura ?? '',
          material: dr.material || '',
          cor: dr.cor || '',
          status: dr.status,
          descricaoCurta: dr.descricaoCurta || '',
          descricaoCompleta: dr.descricaoCompleta || '',
          tags: (dr.tags || []).join(', '),
          historiaTitulo: dr.historiaTitulo,
          historiaTexto: dr.historiaTexto,
        });
        setChoices(dr.filamentos.map((fl) => (fl.existente ? { acao: 'existente', filamentoId: fl.existente.id, nome: fl.novo.nome } : { acao: 'criar', nome: fl.novo.nome })));
        setMidias(dr.midias.filter((m) => m.selecionada).map((m) => m.url));
      })
      .catch((e) => toast.error(apiError(e)));
  }, [postId]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const novos = choices.filter((c) => c.acao === 'criar').length;

  const submit = async () => {
    setBusy(true);
    try {
      const res = await api.post(`/market/${postId}/create-product`, {
        produto: { ...form, tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean) },
        filamentos: draft.filamentos.map((fl, i) => ({
          tool: fl.tool,
          acao: choices[i].acao,
          filamentoId: choices[i].filamentoId,
          novo: { ...fl.novo, nome: choices[i].nome || fl.novo.nome },
        })),
        custoPorGrama: draft.custoPadraoFilamento,
        midias,
        categorias: cats,
        publicar,
      });
      onCreated(res.data);
    } catch (e) {
      toast.error(apiError(e));
      setBusy(false);
    }
  };

  if (!draft || !form) return <p className="py-10 text-center text-sm text-muted">Montando o produto com os dados da impressão…</p>;

  const field = 'input-base !py-2 text-sm';
  return (
    <div className="space-y-5">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-sm font-semibold text-muted hover:text-ink">
        <FaArrowLeft size={11} /> Escolher produto existente
      </button>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="sm:col-span-2">
          <span className="mb-1 block text-sm font-medium">Nome do produto</span>
          <input className={field} value={form.nome} onChange={set('nome')} />
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">Preço (R$)</span>
          <input className={field} type="number" min={0} step="0.01" value={form.preco} onChange={set('preco')} />
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">Disponibilidade</span>
          <select className={field} value={form.status} onChange={set('status')}>
            <option value="PRONTA_ENTREGA">Pronta entrega (já impressa)</option>
            <option value="SOB_ENCOMENDA">Sob encomenda</option>
          </select>
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">Peso (g)</span>
          <input className={field} type="number" min={1} value={form.peso} onChange={set('peso')} />
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">Altura (mm)</span>
          <input className={field} type="number" min={0} step="0.1" value={form.altura} onChange={set('altura')} />
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">Material</span>
          <input className={field} value={form.material} onChange={set('material')} />
        </label>
        <label>
          <span className="mb-1 block text-sm font-medium">Cor</span>
          <input className={field} value={form.cor} onChange={set('cor')} />
        </label>
        <label className="sm:col-span-2">
          <span className="mb-1 block text-sm font-medium">Descrição curta</span>
          <textarea className={cn(field, 'min-h-[70px]')} value={form.descricaoCurta} onChange={set('descricaoCurta')} />
        </label>
        <label className="sm:col-span-2">
          <span className="mb-1 block text-sm font-medium">Descrição completa</span>
          <textarea className={cn(field, 'min-h-[110px]')} value={form.descricaoCompleta} onChange={set('descricaoCompleta')} />
        </label>
        <label className="sm:col-span-2">
          <span className="mb-1 block text-sm font-medium">Tags (separadas por vírgula)</span>
          <input className={field} value={form.tags} onChange={set('tags')} />
        </label>
      </div>

      {categories.length > 0 && (
        <div>
          <div className="mb-1.5 text-sm font-medium">Categorias</div>
          <div className="flex flex-wrap gap-1.5">
            {categories.map((c) => {
              const on = cats.includes(c.slug);
              return (
                <button
                  key={c.slug}
                  type="button"
                  onClick={() => setCats((x) => (on ? x.filter((s) => s !== c.slug) : [...x, c.slug]))}
                  className={cn('rounded-full border px-3 py-1 text-sm', on ? 'border-ink bg-ink text-paper' : 'border-border hover:border-ink')}
                >
                  {c.nome}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div>
        <div className="mb-1.5 text-sm font-medium">Filamentos usados na impressão</div>
        {!draft.filamentos.length && <p className="text-sm text-muted">Sem dados de filamento (post sem impressão).</p>}
        <div className="space-y-2">
          {draft.filamentos.map((fl, i) => {
            const c = choices[i];
            const sameMaterial = filaments.filter((f) => String(f.tipoMaterial || '').toUpperCase() === fl.material);
            const value = c.acao === 'existente' ? `f${c.filamentoId}` : c.acao;
            return (
              <div key={fl.tool} className="rounded-xl border border-border p-3">
                <div className="flex items-center gap-3">
                  <span className="h-8 w-8 shrink-0 rounded-full border border-black/10" style={{ background: fl.hex }} />
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="font-semibold">
                      {fl.material} {fl.nomeCor}
                    </div>
                    <div className="truncate text-xs text-muted">
                      {fl.hex}
                      {fl.peso ? ` · ${Math.round(fl.peso)} g` : ''}
                      {fl.perfil ? ` · ${fl.perfil}` : ''}
                    </div>
                  </div>
                </div>
                <select
                  className={cn(field, 'mt-2')}
                  value={value}
                  onChange={(e) => {
                    const v = e.target.value;
                    setChoices((arr) =>
                      arr.map((x, j) =>
                        j !== i ? x : v.startsWith('f') ? { ...x, acao: 'existente', filamentoId: Number(v.slice(1)) } : { ...x, acao: v, filamentoId: undefined }
                      )
                    );
                  }}
                >
                  {sameMaterial.map((f) => (
                    <option key={f.id} value={`f${f.id}`}>
                      Usar do estoque: {f.nome} {f.id === fl.existente?.id ? '(mais parecido)' : ''}
                    </option>
                  ))}
                  <option value="criar">Cadastrar filamento novo</option>
                  <option value="ignorar">Não vincular</option>
                </select>
                {c.acao === 'criar' && (
                  <input
                    className={cn(field, 'mt-2')}
                    value={c.nome}
                    onChange={(e) => setChoices((arr) => arr.map((x, j) => (j === i ? { ...x, nome: e.target.value } : x)))}
                    placeholder="Nome do filamento"
                  />
                )}
              </div>
            );
          })}
        </div>
        {novos > 0 && (
          <p className="mt-1.5 text-xs text-muted">
            {novos} filamento(s) novo(s) entram no estoque com 1 kg, custo de R$ {draft.custoPadraoFilamento.toFixed(3).replace('.', ',')}/g e temperaturas
            padrão do material. Ajuste depois em Filamentos.
          </p>
        )}
      </div>

      {draft.midias.length > 0 && (
        <div>
          <div className="mb-1.5 text-sm font-medium">Fotos e vídeos para a galeria ({midias.length})</div>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
            {draft.midias.map((m) => {
              const on = midias.includes(m.url);
              return (
                <button
                  key={m.url}
                  type="button"
                  onClick={() => setMidias((x) => (on ? x.filter((u) => u !== m.url) : [...x, m.url]))}
                  className={cn('relative aspect-square overflow-hidden rounded-lg border-2 bg-soft', on ? 'border-ink' : 'border-transparent opacity-50')}
                >
                  {m.tipo === 'video' ? (
                    <span className="flex h-full w-full flex-col items-center justify-center gap-1 bg-night text-[10px] text-on-night">
                      <FaFilm size={14} />
                      {m.origem === 'claude' ? 'edição' : m.origem}
                    </span>
                  ) : (
                    <img src={m.url} alt="" className="h-full w-full object-cover" />
                  )}
                  {on && <FaCheck className="absolute right-1 top-1 rounded-full bg-ink p-0.5 text-paper" size={14} />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <Switch
        checked={publicar}
        onChange={setPublicar}
        label="Publicar no site agora"
        hint={publicar ? 'O produto aparece no catálogo público.' : 'Fica como rascunho: revise na aba Produtos e publique quando quiser.'}
      />

      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
        <Button variant="outline" size="sm" onClick={onBack} disabled={busy}>
          Voltar
        </Button>
        <Button size="sm" leftIcon={<FaMagic size={11} />} loading={busy} onClick={submit}>
          Criar produto{novos ? ` e ${novos} filamento${novos > 1 ? 's' : ''}` : ''}
        </Button>
      </div>
    </div>
  );
}

// ---------- modal ----------

export function ProductPicker({ open, onClose, postId, selectedId, sugestoes = [], onSelect, onCreated }) {
  const [view, setView] = useState('list');
  const [products, setProducts] = useState(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    setView('list');
    setQuery('');
    api
      .get('/products', { params: { limit: 500, rascunhos: 1 } })
      .then((res) => setProducts(res.data.products || []))
      .catch(() => setProducts([]));
  }, [open]);

  const sugIds = useMemo(() => new Set(sugestoes.map((s) => s.id)), [sugestoes]);
  const list = useMemo(() => {
    const q = query
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '');
    const all = products || [];
    const match = (p) => !q || `${p.nome} ${(p.tags || []).join(' ')}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q);
    return {
      sugeridos: all.filter((p) => sugIds.has(p.id) && match(p)),
      outros: all.filter((p) => !sugIds.has(p.id) && match(p)),
    };
  }, [products, query, sugIds]);

  return (
    <Modal isOpen={open} onClose={onClose} title={view === 'list' ? 'Relacionar produto' : 'Criar produto a partir da impressão'} className="max-w-2xl">
      {view === 'create' ? (
        <CreateFromPost postId={postId} onBack={() => setView('list')} onCreated={onCreated} />
      ) : (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setView('create')}
            className="flex w-full items-center gap-3 rounded-xl border-2 border-dashed border-filament/60 bg-filament/5 p-3 text-left hover:border-filament"
          >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-filament text-white">
              <FaMagic size={16} />
            </span>
            <span>
              <span className="block font-semibold">O produto não existe? Criar a partir desta impressão</span>
              <span className="block text-sm text-muted">Peso, altura, material, cores, textos e fotos do post. Cadastra os filamentos que faltarem.</span>
            </span>
          </button>

          <div className="relative">
            <FaSearch size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input className="input-base !py-2 !pl-8 text-sm" placeholder="Buscar produto pelo nome ou tag" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          </div>

          {!products && <p className="text-sm text-muted">Carregando produtos…</p>}
          <div className="max-h-[50vh] space-y-4 overflow-y-auto pr-1">
            {list.sugeridos.length > 0 && (
              <div>
                <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-filament">Sugeridos pelo nome do arquivo</div>
                <div className="space-y-1.5">
                  {list.sugeridos.map((p) => (
                    <ProductRow key={p.id} p={p} selected={p.id === selectedId} highlight onClick={() => onSelect(p)} />
                  ))}
                </div>
              </div>
            )}
            {list.outros.length > 0 && (
              <div>
                {list.sugeridos.length > 0 && <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted">Todos</div>}
                <div className="space-y-1.5">
                  {list.outros.map((p) => (
                    <ProductRow key={p.id} p={p} selected={p.id === selectedId} onClick={() => onSelect(p)} />
                  ))}
                </div>
              </div>
            )}
            {products && !list.sugeridos.length && !list.outros.length && (
              <p className="py-4 text-center text-sm text-muted">Nenhum produto encontrado. Crie a partir desta impressão acima.</p>
            )}
          </div>

          {selectedId && (
            <button type="button" onClick={() => onSelect(null)} className="text-sm font-semibold text-danger hover:underline">
              Remover relação com o produto
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
