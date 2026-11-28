import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import api from '../../services/api';
import { FaPlus, FaEdit, FaTrash, FaImage, FaSearch, FaStar, FaRegStar, FaGlobe, FaEyeSlash, FaBox, FaClock, FaExternalLinkAlt } from 'react-icons/fa';
import { formatPrice, normalizeMediaUrl } from '../../utils/formatters';
import { Button } from '../../components/ui/Button';
import { Card, CardContent } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Skeleton } from '../../components/ui/Skeleton';
import { PRODUCT_STATUS } from '../../lib/constants';
import { cn } from '../../lib/utils';

const FILTERS = [
  { key: 'todos', label: 'Todos', test: () => true },
  { key: 'site', label: 'No site', test: (p) => p.publicado },
  { key: 'rascunho', label: 'Rascunhos', test: (p) => !p.publicado },
  { key: 'destaque', label: 'Destaques', test: (p) => p.destaque },
  { key: 'pronta', label: 'Pronta entrega', test: (p) => p.status === PRODUCT_STATUS.PRONTA_ENTREGA },
  { key: 'encomenda', label: 'Sob encomenda', test: (p) => p.status !== PRODUCT_STATUS.PRONTA_ENTREGA },
];

// Chip que liga/desliga um estado do produto direto da lista
function Toggle({ on, onClick, busy, iconOn, iconOff, labelOn, labelOff, toneOn, title }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      title={title}
      aria-pressed={on}
      className={cn(
        'inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50',
        on ? toneOn : 'border-border bg-white text-muted hover:border-ink hover:text-ink'
      )}
    >
      {on ? iconOn : iconOff}
      {on ? labelOn : labelOff}
    </button>
  );
}

function StatusControls({ product, onChange, busyKey }) {
  const pronta = product.status === PRODUCT_STATUS.PRONTA_ENTREGA;
  return (
    <div className="flex flex-wrap gap-1.5">
      <Toggle
        on={product.publicado}
        busy={busyKey === `${product.id}:publicado`}
        onClick={() => onChange(product, 'publicado', !product.publicado)}
        iconOn={<FaGlobe size={10} />}
        iconOff={<FaEyeSlash size={10} />}
        labelOn="No site"
        labelOff="Rascunho"
        toneOn="border-success/40 bg-success-soft text-success"
        title={product.publicado ? 'Aparece no catálogo. Toque para esconder.' : 'Não aparece no catálogo. Toque para publicar.'}
      />
      <Toggle
        on={pronta}
        busy={busyKey === `${product.id}:status`}
        onClick={() => onChange(product, 'status', pronta ? PRODUCT_STATUS.SOB_ENCOMENDA : PRODUCT_STATUS.PRONTA_ENTREGA)}
        iconOn={<FaBox size={10} />}
        iconOff={<FaClock size={10} />}
        labelOn="Pronta entrega"
        labelOff="Sob encomenda"
        toneOn="border-info/40 bg-info-soft text-info"
        title="Toque para alternar entre pronta entrega e sob encomenda"
      />
      <Toggle
        on={product.destaque}
        busy={busyKey === `${product.id}:destaque`}
        onClick={() => onChange(product, 'destaque', !product.destaque)}
        iconOn={<FaStar size={10} />}
        iconOff={<FaRegStar size={10} />}
        labelOn="Destaque"
        labelOff="Destacar"
        toneOn="border-filament/50 bg-filament/10 text-filament"
        title={product.destaque ? 'Aparece em "Em destaque" na home. Toque para tirar.' : 'Toque para mostrar em "Em destaque" na home.'}
      />
    </div>
  );
}

const MESSAGES = {
  publicado: (v) => (v ? 'Publicado no site' : 'Virou rascunho (não aparece no site)'),
  status: (v) => (v === PRODUCT_STATUS.PRONTA_ENTREGA ? 'Pronta entrega' : 'Sob encomenda'),
  destaque: (v) => (v ? 'Em destaque na home' : 'Saiu dos destaques'),
};

export default function AdminProducts() {
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('todos');
  const [busyKey, setBusyKey] = useState(null);

  useEffect(() => {
    loadProducts();
  }, []);

  const loadProducts = async () => {
    try {
      const res = await api.get('/products?limit=500&rascunhos=1');
      setProducts(res.data.products || []);
    } catch (error) {
      console.error('Erro ao carregar produtos:', error);
      toast.error('Erro ao carregar produtos');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id, nome) => {
    if (!confirm(`Tem certeza que deseja excluir "${nome}"?`)) return;
    try {
      await api.delete(`/products/${id}`);
      setProducts((list) => list.filter((p) => p.id !== id));
      toast.success('Produto excluído');
    } catch {
      toast.error('Erro ao excluir produto');
    }
  };

  // Atualização otimista: muda na hora e desfaz se o servidor recusar
  const handleChange = async (product, field, value) => {
    const key = `${product.id}:${field}`;
    setBusyKey(key);
    setProducts((list) => list.map((p) => (p.id === product.id ? { ...p, [field]: value } : p)));
    try {
      await api.put(`/products/${product.id}`, { [field]: value });
      toast.success(`${product.nome}: ${MESSAGES[field](value)}`);
    } catch (error) {
      setProducts((list) => list.map((p) => (p.id === product.id ? { ...p, [field]: product[field] } : p)));
      toast.error(error.response?.data?.error || 'Não consegui salvar');
    } finally {
      setBusyKey(null);
    }
  };

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.key, products.filter(f.test).length])), [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const test = FILTERS.find((f) => f.key === filter)?.test || (() => true);
    return products.filter(
      (p) => test(p) && (!q || p.nome.toLowerCase().includes(q) || p.descricaoCurta?.toLowerCase().includes(q))
    );
  }, [products, search, filter]);

  return (
    <div>
      <div className="mb-6 flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="mb-2 text-3xl font-bold" style={{ color: 'var(--text)' }}>
            Produtos
          </h1>
          <p className="text-sm" style={{ color: 'var(--text-2)' }}>
            Toque nos selos para publicar, mudar a disponibilidade ou destacar, sem abrir o produto.
          </p>
        </div>
        <Button as={Link} to="/admin/produtos/novo" leftIcon={<FaPlus />}>
          Novo Produto
        </Button>
      </div>

      <div className="mb-5 space-y-3">
        <div className="relative">
          <FaSearch className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--muted)' }} size={16} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar produtos por nome ou descrição..."
            className="input-base w-full pl-10"
          />
        </div>
        <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={cn(
                'shrink-0 rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors',
                filter === f.key ? 'bg-ink text-paper' : 'text-muted hover:bg-ink/5 hover:text-ink'
              )}
            >
              {f.label}
              <span className="ml-1.5 tabular-nums opacity-60">{counts[f.key] ?? 0}</span>
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      ) : filteredProducts.length === 0 ? (
        <Card>
          <CardContent className="p-12">
            <EmptyState
              icon="📦"
              title={search || filter !== 'todos' ? 'Nenhum produto encontrado' : 'Nenhum produto cadastrado'}
              description={search || filter !== 'todos' ? 'Tente ajustar a busca ou o filtro.' : 'Comece criando seu primeiro produto.'}
              action={
                !search &&
                filter === 'todos' && (
                  <Button as={Link} to="/admin/produtos/novo" leftIcon={<FaPlus />}>
                    Criar Produto
                  </Button>
                )
              }
            />
          </CardContent>
        </Card>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-card border border-border bg-white shadow-card">
          {filteredProducts.map((product) => {
            const imgs = (product.media || []).filter((m) => m.tipo !== 'video');
            const capa = imgs.find((m) => m.isCapa) || imgs[0];
            return (
              <li key={product.id} className={cn('flex gap-3 p-3 sm:gap-4 sm:p-4', !product.publicado && 'bg-soft/40')}>
                <Link to={`/admin/produtos/${product.id}`} className="h-20 w-20 shrink-0 overflow-hidden rounded-xl bg-soft sm:h-16 sm:w-16">
                  {capa ? (
                    <img
                      src={normalizeMediaUrl(capa.url)}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                      onError={(e) => {
                        e.currentTarget.style.visibility = 'hidden';
                      }}
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center">
                      <FaImage className="text-gray-300" size={22} />
                    </span>
                  )}
                </Link>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <Link to={`/admin/produtos/${product.id}`} className="block truncate font-semibold text-ink hover:underline">
                        {product.nome}
                      </Link>
                      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-sm">
                        <span className="font-bold tabular-nums">{formatPrice(product.preco || 0)}</span>
                        <span className="text-xs text-muted">{product.peso} g</span>
                        {product.views > 0 && <span className="text-xs text-muted">{product.views} {product.views === 1 ? "visualização" : "visualizações"}</span>}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {product.publicado && (
                        <a
                          href={`/produto/${product.slug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg p-2 text-muted hover:bg-ink/5 hover:text-ink"
                          title="Ver no site"
                          aria-label="Ver no site"
                        >
                          <FaExternalLinkAlt size={13} />
                        </a>
                      )}
                      <Link to={`/admin/produtos/${product.id}`} className="rounded-lg p-2 text-muted hover:bg-ink/5 hover:text-ink" title="Editar" aria-label="Editar">
                        <FaEdit size={15} />
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleDelete(product.id, product.nome)}
                        className="rounded-lg p-2 text-danger hover:bg-danger-soft"
                        aria-label="Excluir"
                        title="Excluir"
                      >
                        <FaTrash size={14} />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2">
                    <StatusControls product={product} onChange={handleChange} busyKey={busyKey} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
