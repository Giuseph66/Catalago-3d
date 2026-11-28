import { useState, useEffect } from 'react';
import { FaPlus, FaEdit, FaTrash, FaSpinner, FaWifi } from 'react-icons/fa';
import api from '../../services/api';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { toast } from 'react-hot-toast';
import { cn } from '../../lib/utils';
import { MATERIALS, KNOWN_BRANDS, materialPreset, subtypesFor, hasOrcaProfile, orcaName, parseColorList, profileTemps, profileTempFields } from '../../lib/openspool';
import { NfcWriteModal } from '../../components/admin/nfc/NfcWriteModal';
import { NfcScanModal } from '../../components/admin/nfc/NfcScanModal';
import { SpoolSwatch } from '../../components/admin/nfc/SpoolSwatch';
import { CameraColorPicker, CameraColorButton, isCameraSupported } from '../../components/admin/nfc/CameraColorPicker';

const OPENSPOOL_DEFAULTS = {
    marca: 'Generic',
    tipoMaterial: 'PLA',
    subtipo: 'Basic',
    alpha: 255,
    coresAdicionais: [],
    // Generic PLA Basic → perfil "Snapmaker PLA Basic @U1"
    ...profileTempFields('Generic', 'PLA', 'Basic'),
};

const EMPTY_FORM = {
    nome: '',
    cor: '',
    pesoTotal: 1000,
    custoPorGrama: 0.15,
    precoPago: 150,
    pesoCarretel: 1000,
    quantidadeCarreteis: 1,
    status: 'Disponível',
    ...OPENSPOOL_DEFAULTS,
};

const valueOr = (v, fallback) => (v === null || v === undefined ? fallback : v);

export default function Filaments() {
    const [filaments, setFilaments] = useState([]);
    const [loading, setLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [currentFilament, setCurrentFilament] = useState(null);
    const [formData, setFormData] = useState(EMPTY_FORM);
    const [pendingUid, setPendingUid] = useState(null); // UID lido a vincular após cadastrar
    const [writeTargetId, setWriteTargetId] = useState(null);
    const [isScanOpen, setIsScanOpen] = useState(false);
    // Alvo da captura de cor pela câmera: 'main' | índice da cor adicional | 'new' | null
    const [cameraTarget, setCameraTarget] = useState(null);

    const applyCameraColor = (hex) => {
        if (cameraTarget === 'main') {
            setFormData((f) => ({ ...f, cor: hex }));
        } else if (cameraTarget === 'new') {
            setFormData((f) => ({ ...f, coresAdicionais: [...f.coresAdicionais, hex].slice(0, 4) }));
        } else if (typeof cameraTarget === 'number') {
            setFormData((f) => {
                const list = [...f.coresAdicionais];
                list[cameraTarget] = hex;
                return { ...f, coresAdicionais: list };
            });
        }
    };
    const writeTarget = filaments.find((f) => f.id === writeTargetId) || null;

    useEffect(() => {
        fetchFilaments();
    }, []);

    const fetchFilaments = async () => {
        try {
            const response = await api.get('/filaments');
            setFilaments(response.data);
        } catch (error) {
            toast.error('Erro ao carregar filamentos');
        } finally {
            setLoading(false);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        const payload = {
            ...formData,
            diametro: 1.75, // U1 só usa 1,75 mm
            tempBicoMin: formData.tempBicoMin === '' ? null : formData.tempBicoMin,
            tempBicoMax: formData.tempBicoMax === '' ? null : formData.tempBicoMax,
            tempMesaMin: formData.tempMesaMin === '' ? null : formData.tempMesaMin,
            tempMesaMax: formData.tempMesaMax === '' ? null : formData.tempMesaMax,
        };
        try {
            if (currentFilament) {
                await api.put(`/filaments/${currentFilament.id}`, payload);
                toast.success('Filamento atualizado com sucesso');
            } else {
                const { data: created } = await api.post('/filaments', payload);
                toast.success('Filamento adicionado com sucesso');
                if (pendingUid) {
                    try {
                        await api.post(`/filaments/${created.id}/tags`, { uid: pendingUid });
                        toast.success('Etiqueta lida vinculada ao novo filamento');
                    } catch {
                        toast.error('Filamento salvo, mas não foi possível vincular a etiqueta');
                    }
                }
            }
            setPendingUid(null);
            setIsModalOpen(false);
            fetchFilaments();
        } catch (error) {
            toast.error('Erro ao salvar filamento');
        }
    };

    const handleDelete = async (id) => {
        if (window.confirm('Tem certeza que deseja excluir este filamento?')) {
            try {
                await api.delete(`/filaments/${id}`);
                toast.success('Filamento excluído com sucesso');
                fetchFilaments();
            } catch (error) {
                toast.error('Erro ao excluir filamento');
            }
        }
    };

    const openModal = (filament = null, prefill = null, uid = null) => {
        setPendingUid(uid);
        if (filament) {
            setCurrentFilament(filament);
            setFormData({
                nome: filament.nome,
                cor: filament.cor || '',
                pesoTotal: filament.pesoTotal,
                custoPorGrama: filament.custoPorGrama,
                precoPago: filament.precoPago || (filament.custoPorGrama * filament.pesoTotal),
                pesoCarretel: filament.pesoCarretel || filament.pesoTotal,
                quantidadeCarreteis: filament.quantidadeCarreteis || 1,
                status: filament.status,
                marca: filament.marca || OPENSPOOL_DEFAULTS.marca,
                tipoMaterial: filament.tipoMaterial || OPENSPOOL_DEFAULTS.tipoMaterial,
                subtipo: filament.subtipo || OPENSPOOL_DEFAULTS.subtipo,
                alpha: valueOr(filament.alpha, 255),
                coresAdicionais: parseColorList(filament.coresAdicionais).map((c) => `#${c}`),
                tempBicoMin: valueOr(filament.tempBicoMin, ''),
                tempBicoMax: valueOr(filament.tempBicoMax, ''),
                tempMesaMin: valueOr(filament.tempMesaMin, ''),
                tempMesaMax: valueOr(filament.tempMesaMax, ''),
                diametro: 1.75,
            });
            // Cadastro antigo sem temperatura: já abre com as do perfil (salvas ao clicar em Salvar).
            if (filament.tempBicoMin == null) {
                const temps = profileTempFields(filament.marca || 'Generic', filament.tipoMaterial || 'PLA', filament.subtipo || 'Basic');
                if (temps) setFormData((f) => ({ ...f, ...temps }));
            }
        } else {
            setCurrentFilament(null);
            const base = { ...EMPTY_FORM, ...(prefill || {}) };
            if (prefill?.pesoCarretel) base.pesoTotal = prefill.pesoCarretel;
            // Tag lida sem temperaturas → usa o perfil do Orca para marca/tipo/variação dela.
            if (prefill && (prefill.tempBicoMin === '' || prefill.tempBicoMin == null)) {
                Object.assign(base, profileTempFields(base.marca, base.tipoMaterial, base.subtipo) || {});
            }
            setFormData(base);
        }
        setIsModalOpen(true);
    };

    /**
     * Troca marca/material/variação e já aplica as temperaturas do perfil do
     * Snapmaker Orca correspondente. Ajuste manual depois disso é preservado
     * até a próxima troca de perfil.
     */
    const setProfile = (changes) => {
        const next = { ...formData, ...changes };
        // Variação precisa existir para o material (ex.: "Silk" não existe em PETG).
        if (!subtypesFor(next.tipoMaterial).includes(next.subtipo)) next.subtipo = 'Basic';
        const temps = profileTempFields(next.marca, next.tipoMaterial, next.subtipo);
        setFormData(temps ? { ...next, ...temps } : next);
    };

    const setExtraColor = (index, value) => {
        const list = [...formData.coresAdicionais];
        list[index] = value;
        setFormData({ ...formData, coresAdicionais: list });
    };

    const getStatusColor = (status) => {
        switch (status) {
            case 'Disponível': return 'bg-green-100 text-green-800';
            case 'Acabando': return 'bg-yellow-100 text-yellow-800';
            case 'Esgotado': return 'bg-red-100 text-red-800';
            default: return 'bg-gray-100 text-gray-800';
        }
    };

    if (loading) {
        return (
            <div className="flex justify-center items-center h-64">
                <FaSpinner className="animate-spin text-4xl text-primary" />
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center">
                <h1 className="text-2xl font-bold font-heading">Filamentos e Materiais</h1>
                <div className="flex gap-2">
                    <Button variant="outline" onClick={() => setIsScanOpen(true)} className="flex items-center gap-2" title="Identificar carretel pela etiqueta NFC">
                        <FaWifi className="rotate-90" /> <span className="hidden sm:inline">Ler etiqueta</span>
                    </Button>
                    <Button onClick={() => openModal()} className="flex items-center gap-2">
                        <FaPlus /> <span className="hidden sm:inline">Novo Filamento</span>
                    </Button>
                </div>
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                        <thead>
                            <tr className="bg-gray-50/50 border-b border-gray-100">
                                <th className="p-4 font-bold text-gray-400 text-xs uppercase tracking-wider">Material</th>
                                <th className="p-4 font-bold text-gray-400 text-xs uppercase tracking-wider">Cor</th>
                                <th className="p-4 font-bold text-gray-400 text-xs uppercase tracking-wider">Estoque</th>
                                <th className="p-4 font-bold text-gray-400 text-xs uppercase tracking-wider">Custo/g</th>
                                <th className="p-4 font-bold text-gray-400 text-xs uppercase tracking-wider text-center">Status</th>
                                <th className="p-4 font-bold text-gray-400 text-xs uppercase tracking-wider text-right">Ações</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filaments.length === 0 ? (
                                <tr>
                                    <td colSpan="6" className="p-8 text-center text-gray-500">
                                        Nenhum filamento cadastrado.
                                    </td>
                                </tr>
                            ) : (
                                filaments.map((filament) => {
                                    const pesoRestante = Math.max(0, filament.pesoTotal - filament.pesoUsado);
                                    const capacidade = (filament.pesoCarretel || filament.pesoTotal) * (filament.quantidadeCarreteis || 1);
                                    const percentualRestante = Math.min(100, Math.max(0, (pesoRestante / capacidade) * 100)).toFixed(1);
                                    return (
                                        <tr key={filament.id} className="border-b border-gray-50 hover:bg-gray-50/50 transition-colors">
                                            <td className="p-4">
                                                <div className="font-semibold text-gray-700">{filament.nome}</div>
                                                <div className="mt-0.5 flex items-center gap-2 text-[11px] text-gray-400">
                                                    <span>{orcaName(filament)}</span>
                                                    {filament.tags?.length > 0 && (
                                                        <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 px-1.5 py-0.5 font-bold text-primary-600" title={filament.tags.map((t) => t.uid).join(', ')}>
                                                            <FaWifi className="rotate-90" size={9} /> {filament.tags.length}
                                                        </span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="p-4">
                                                <div className="flex items-center gap-2">
                                                    {filament.cor && (
                                                        <div
                                                            className="w-4 h-4 rounded-full border border-gray-200 shadow-sm"
                                                            style={{ backgroundColor: filament.cor }}
                                                        ></div>
                                                    )}
                                                    <span className="text-sm text-gray-600">{filament.cor || '-'}</span>
                                                </div>
                                            </td>
                                            <td className="p-4">
                                                <div className="flex flex-col gap-1.5 min-w-[160px]">
                                                    <div className="flex justify-between items-end">
                                                        <span className="text-sm font-bold text-gray-700">
                                                            {pesoRestante.toFixed(0)}g
                                                        </span>
                                                        <span className="text-[10px] font-bold text-gray-400 tracking-tight uppercase">
                                                            {percentualRestante}%
                                                        </span>
                                                    </div>
                                                    <div className="w-full bg-gray-100 rounded-full h-1.5 overflow-hidden">
                                                        <div
                                                            className={cn(
                                                                "h-full rounded-full transition-all duration-500",
                                                                Number(percentualRestante) < 20 ? "bg-danger" : "bg-primary-500"
                                                            )}
                                                            style={{ width: `${percentualRestante}%` }}
                                                        ></div>
                                                    </div>
                                                    <div className="flex justify-between items-center text-[10px] text-gray-400 font-medium">
                                                        <span>Capacidade: {capacidade}g</span>
                                                        {filament.quantidadeCarreteis > 1 && (
                                                            <span className="bg-primary-50 text-primary-600 px-1.5 py-0.5 rounded-full font-bold">
                                                                {filament.quantidadeCarreteis} unidades
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="p-4">
                                                <div className="flex flex-col">
                                                    <span className="text-sm font-semibold text-gray-700">R$ {filament.custoPorGrama.toFixed(2)}</span>
                                                    <span className="text-[10px] text-gray-400 font-bold uppercase tracking-tighter">R$ {(filament.custoPorGrama * 1000).toFixed(0)} / kg</span>
                                                </div>
                                            </td>
                                            <td className="p-4 text-center">
                                                <span className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${getStatusColor(filament.status)}`}>
                                                    {filament.status}
                                                </span>
                                            </td>
                                            <td className="p-4 text-right">
                                                <div className="flex items-center justify-end gap-1">
                                                    <button
                                                        onClick={() => setWriteTargetId(filament.id)}
                                                        className="p-2 text-primary-500 hover:bg-primary-50 rounded-xl transition-colors"
                                                        title="Etiqueta NFC (OpenSpool)"
                                                    >
                                                        <FaWifi size={16} className="rotate-90" />
                                                    </button>
                                                    <button
                                                        onClick={() => openModal(filament)}
                                                        className="p-2 text-primary-500 hover:bg-primary-50 rounded-xl transition-colors"
                                                        title="Editar"
                                                    >
                                                        <FaEdit size={16} />
                                                    </button>
                                                    <button
                                                        onClick={() => handleDelete(filament.id)}
                                                        className="p-2 text-danger hover:bg-danger-soft rounded-xl transition-colors"
                                                        title="Excluir"
                                                    >
                                                        <FaTrash size={16} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Mobile Cards View */}
            <div className="md:hidden space-y-4">
                {filaments.length === 0 ? (
                    <div className="p-8 text-center text-gray-500 bg-white rounded-xl border border-dashed border-gray-200">
                        Nenhum filamento cadastrado.
                    </div>
                ) : (
                    filaments.map((filament) => {
                        const pesoRestante = Math.max(0, filament.pesoTotal - filament.pesoUsado);
                        const capacidade = (filament.pesoCarretel || filament.pesoTotal) * (filament.quantidadeCarreteis || 1);
                        const percentualRestante = Math.min(100, Math.max(0, (pesoRestante / capacidade) * 100)).toFixed(1);

                        return (
                            <div key={filament.id} className="bg-white rounded-xl p-5 shadow-sm border border-gray-100 space-y-4">
                                <div className="flex justify-between items-start">
                                    <div className="flex gap-3">
                                        <SpoolSwatch color={filament.cor} extra={parseColorList(filament.coresAdicionais)} alpha={filament.alpha} size={40} />
                                        <div>
                                            <h3 className="font-bold text-gray-800 leading-tight">{filament.nome}</h3>
                                            <span className="text-xs text-gray-400 font-medium">
                                                {orcaName(filament)}
                                                {filament.tags?.length > 0 && ` · ${filament.tags.length} etiqueta${filament.tags.length > 1 ? 's' : ''}`}
                                            </span>
                                        </div>
                                    </div>
                                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider ${getStatusColor(filament.status)}`}>
                                        {filament.status}
                                    </span>
                                </div>

                                <div className="space-y-1.5">
                                    <div className="flex justify-between items-end">
                                        <span className="text-sm font-extrabold text-gray-700">Stock</span>
                                        <span className="text-xs font-bold text-primary-500">{pesoRestante.toFixed(0)}g / {capacidade}g</span>
                                    </div>
                                    <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
                                        <div
                                            className={cn(
                                                "h-full rounded-full transition-all duration-700",
                                                Number(percentualRestante) < 20 ? "bg-danger" : "bg-primary-500"
                                            )}
                                            style={{ width: `${percentualRestante}%` }}
                                        ></div>
                                    </div>
                                    <div className="flex justify-between text-[10px] text-gray-400 font-bold uppercase tracking-tighter">
                                        <span>R$ {(filament.custoPorGrama * 1000).toFixed(0)}/kg</span>
                                        {filament.quantidadeCarreteis > 1 && <span>{filament.quantidadeCarreteis} carretéis</span>}
                                    </div>
                                </div>

                                <div className="flex gap-2 pt-2 border-t border-gray-50">
                                    <Button
                                        onClick={() => setWriteTargetId(filament.id)}
                                        variant="outline"
                                        className="flex-1 h-10 text-sm"
                                        leftIcon={<FaWifi size={14} className="rotate-90" />}
                                    >
                                        NFC
                                    </Button>
                                    <Button
                                        onClick={() => openModal(filament)}
                                        variant="secondary"
                                        className="flex-1 h-10 text-sm"
                                        leftIcon={<FaEdit size={14} />}
                                    >
                                        Editar
                                    </Button>
                                    <button
                                        onClick={() => handleDelete(filament.id)}
                                        className="p-3 text-danger bg-danger-soft rounded-xl hover:brightness-95 transition-all"
                                    >
                                        <FaTrash size={14} />
                                    </button>
                                </div>
                            </div>
                        );
                    })
                )}
            </div>

            <Modal
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={currentFilament ? 'Editar Filamento' : 'Novo Filamento'}
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <Input
                        label="Material/Nome"
                        required
                        value={formData.nome}
                        onChange={(e) => setFormData({ ...formData, nome: e.target.value })}
                        placeholder="Ex: PLA Premium 3D Fila"
                    />
                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-1">
                            <label className="block text-sm font-medium text-gray-700">Cor</label>
                            <div className="flex gap-2">
                                <input
                                    type="color"
                                    className="w-10 h-10 border border-gray-300 rounded-lg cursor-pointer p-0 overflow-hidden"
                                    value={formData.cor.startsWith('#') ? formData.cor : '#94a3b8'}
                                    onChange={(e) => setFormData({ ...formData, cor: e.target.value })}
                                />
                                <CameraColorButton onClick={() => setCameraTarget('main')} />
                                <Input
                                    value={formData.cor}
                                    onChange={(e) => setFormData({ ...formData, cor: e.target.value })}
                                    placeholder="#RRGGBB"
                                    className="flex-1"
                                />
                            </div>
                        </div>
                        <div className="space-y-1">
                            <label className="block text-sm font-medium text-gray-700">Status</label>
                            <select
                                className="w-full px-4 py-2 bg-white border border-input rounded-input focus:ring-2 focus:ring-primary focus:border-transparent outline-none transition-all"
                                value={formData.status}
                                onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                            >
                                <option value="Disponível">Disponível</option>
                                <option value="Acabando">Acabando</option>
                                <option value="Esgotado">Esgotado</option>
                            </select>
                        </div>
                    </div>
                    <div className="p-4 rounded-lg space-y-4 border" style={{ borderColor: 'var(--border)' }}>
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <h3 className="text-sm font-semibold" style={{ color: 'var(--text)' }}>Etiqueta NFC · OpenSpool</h3>
                                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                                    Dados lidos pela Snapmaker U1 (firmware estendido). Nome no Orca:{' '}
                                    <strong style={{ color: 'var(--text-2)' }}>{orcaName(formData)}</strong>
                                </p>
                            </div>
                            <SpoolSwatch color={formData.cor} extra={formData.coresAdicionais} alpha={formData.alpha} size={36} />
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <div className="space-y-1">
                                <label className="block text-sm font-medium mb-2" style={{ color: 'var(--text)' }}>Marca</label>
                                <select className="input-base" value={formData.marca} onChange={(e) => setProfile({ marca: e.target.value })}>
                                    {!KNOWN_BRANDS.includes(formData.marca) && <option value={formData.marca}>{formData.marca} (sem perfil no Orca)</option>}
                                    {KNOWN_BRANDS.map((b) => <option key={b} value={b}>{b}</option>)}
                                </select>
                            </div>
                            <div className="space-y-1">
                                <label className="block text-sm font-medium mb-2" style={{ color: 'var(--text)' }}>Material</label>
                                <select className="input-base" value={formData.tipoMaterial} onChange={(e) => setProfile({ tipoMaterial: e.target.value })}>
                                    {!materialPreset(formData.tipoMaterial) && <option value={formData.tipoMaterial}>{formData.tipoMaterial}</option>}
                                    {MATERIALS.map((m) => <option key={m.type} value={m.type}>{m.type}</option>)}
                                </select>
                            </div>
                            <div className="space-y-1">
                                <label className="block text-sm font-medium mb-2" style={{ color: 'var(--text)' }}>Variação</label>
                                <select className="input-base" value={formData.subtipo} onChange={(e) => setProfile({ subtipo: e.target.value })}>
                                    {!subtypesFor(formData.tipoMaterial).includes(formData.subtipo) && <option value={formData.subtipo}>{formData.subtipo} (inválida)</option>}
                                    {subtypesFor(formData.tipoMaterial).map((st) => <option key={st} value={st}>{st}</option>)}
                                </select>
                            </div>
                        </div>
                        <p className={cn('text-xs', hasOrcaProfile(formData.marca, formData.tipoMaterial, formData.subtipo) ? 'text-success' : 'text-filament')}>
                            {hasOrcaProfile(formData.marca, formData.tipoMaterial, formData.subtipo)
                                ? `✓ Perfil "${orcaName(formData)}" existe no Snapmaker Orca`
                                : `Sem perfil "${orcaName(formData)}" no Snapmaker Orca: o carretel pode ficar oculto. Use Generic ou o modo "force generic vendor" da U1.`}
                        </p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                            <Input
                                label="Temp. impressão (°C)"
                                type="number" min="150" max="300"
                                value={formData.tempBicoMin}
                                onChange={(e) => setFormData({ ...formData, tempBicoMin: e.target.value === '' ? '' : Number(e.target.value) })}
                                hint="A U1 imprime nesta"
                            />
                            <Input
                                label="Bico máx. (°C)"
                                type="number" min="150" max="300"
                                value={formData.tempBicoMax}
                                onChange={(e) => setFormData({ ...formData, tempBicoMax: e.target.value === '' ? '' : Number(e.target.value) })}
                            />
                            <Input
                                label="Mesa (°C)"
                                type="number" min="0" max="120"
                                value={formData.tempMesaMin}
                                onChange={(e) => setFormData({ ...formData, tempMesaMin: e.target.value === '' ? '' : Number(e.target.value) })}
                                hint="Usada pela U1"
                            />
                            <Input
                                label="Mesa máx. (°C)"
                                type="number" min="0" max="120"
                                value={formData.tempMesaMax}
                                onChange={(e) => setFormData({ ...formData, tempMesaMax: e.target.value === '' ? '' : Number(e.target.value) })}
                            />
                        </div>
                        {profileTemps(formData.marca, formData.tipoMaterial, formData.subtipo) && (() => {
                            const p = profileTemps(formData.marca, formData.tipoMaterial, formData.subtipo);
                            const isDefault = Number(formData.tempBicoMin) === p.print && Number(formData.tempBicoMax) === p.max
                                && Number(formData.tempMesaMin) === p.bed && Number(formData.tempMesaMax) === p.bed;
                            return (
                                <p className="text-xs" style={{ color: 'var(--muted)' }}>
                                    {isDefault
                                        ? <>Temperaturas do perfil <strong style={{ color: 'var(--text-2)' }}>{p.source}</strong> (Snapmaker Orca). Ajuste se o fabricante indicar outras.</>
                                        : <>Valores ajustados manualmente.{' '}
                                            <button type="button" className="font-semibold text-primary-500 hover:underline"
                                                onClick={() => setFormData({ ...formData, ...profileTempFields(formData.marca, formData.tipoMaterial, formData.subtipo) })}>
                                                Voltar ao perfil {p.source} ({p.print} °C / mesa {p.bed} °C)
                                            </button></>}
                                </p>
                            );
                        })()}
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-1">
                                <label className="block text-sm font-medium mb-2" style={{ color: 'var(--text)' }}>Diâmetro</label>
                                <div className="input-base flex items-center" style={{ color: 'var(--text-2)' }} title="A Snapmaker U1 usa apenas filamento de 1,75 mm">
                                    1,75 mm <span className="ml-2 text-xs" style={{ color: 'var(--muted)' }}>(padrão da U1)</span>
                                </div>
                            </div>
                            <div className="space-y-1">
                                <label className="block text-sm font-medium mb-2" style={{ color: 'var(--text)' }}>
                                    Opacidade: {Math.round((Number(formData.alpha) / 255) * 100)}%
                                </label>
                                <input
                                    type="range" min="0" max="255" step="1"
                                    className="w-full accent-[rgb(var(--c-filament))]"
                                    value={formData.alpha}
                                    onChange={(e) => setFormData({ ...formData, alpha: Number(e.target.value) })}
                                    aria-label="Opacidade do filamento"
                                />
                            </div>
                        </div>
                        <div>
                            <label className="block text-sm font-medium mb-2" style={{ color: 'var(--text)' }}>Cores adicionais (multicolor, até 4)</label>
                            <div className="flex flex-wrap items-center gap-2">
                                {formData.coresAdicionais.map((c, i) => (
                                    <span key={i} className="inline-flex items-center gap-1">
                                        <input
                                            type="color"
                                            className="w-9 h-9 border border-gray-300 rounded-lg cursor-pointer p-0 overflow-hidden"
                                            value={c && c.startsWith('#') && c.length === 7 ? c : '#ffffff'}
                                            onChange={(e) => setExtraColor(i, e.target.value)}
                                            aria-label={`Cor adicional ${i + 1}`}
                                        />
                                        <button
                                            type="button"
                                            className="text-xs text-danger px-1"
                                            onClick={() => setFormData({ ...formData, coresAdicionais: formData.coresAdicionais.filter((_, j) => j !== i) })}
                                            aria-label={`Remover cor ${i + 1}`}
                                        >✕</button>
                                    </span>
                                ))}
                                {formData.coresAdicionais.length < 4 && (
                                    <>
                                        <Button type="button" variant="ghost" size="sm" onClick={() => setFormData({ ...formData, coresAdicionais: [...formData.coresAdicionais, '#ffffff'] })}>
                                            + Cor
                                        </Button>
                                        {isCameraSupported() && (
                                            <Button type="button" variant="ghost" size="sm" onClick={() => setCameraTarget('new')}>
                                                + Cor pela câmera
                                            </Button>
                                        )}
                                    </>
                                )}
                            </div>
                        </div>
                        {pendingUid && (
                            <p className="text-xs text-success">A etiqueta <code>{pendingUid}</code> será vinculada a este filamento ao salvar.</p>
                        )}
                    </div>
                    <div className="p-4 bg-gray-50 rounded-lg space-y-3">
                        <h3 className="text-sm font-semibold text-gray-600">Calculadora de Custo (Opcional)</h3>
                        <div className="grid grid-cols-2 gap-4">
                            <Input
                                label="Custo do Carretel (R$)"
                                type="number"
                                min="0"
                                step="0.01"
                                value={formData.precoPago}
                                onChange={(e) => {
                                    const preco = Number(e.target.value);
                                    const custoG = formData.pesoCarretel > 0 ? (preco / formData.pesoCarretel) : 0;
                                    setFormData({ ...formData, precoPago: preco, custoPorGrama: Number(custoG.toFixed(4)) });
                                }}
                            />
                            <Input
                                label="Peso de 1 Carretel (g)"
                                type="number"
                                min="1"
                                value={formData.pesoCarretel}
                                onChange={(e) => {
                                    const peso = Number(e.target.value);
                                    const custoG = peso > 0 ? (formData.precoPago / peso) : 0;
                                    const nextState = {
                                        ...formData,
                                        pesoCarretel: peso,
                                        custoPorGrama: Number(custoG.toFixed(4))
                                    };
                                    if (!currentFilament) {
                                        nextState.pesoTotal = peso * formData.quantidadeCarreteis;
                                    }
                                    setFormData(nextState);
                                }}
                            />
                            <Input
                                label="Qtd de Carretéis"
                                type="number"
                                min="1"
                                value={formData.quantidadeCarreteis}
                                onChange={(e) => {
                                    const qtd = Number(e.target.value);
                                    const nextState = { ...formData, quantidadeCarreteis: qtd };
                                    if (!currentFilament) {
                                        nextState.pesoTotal = formData.pesoCarretel * qtd;
                                    }
                                    setFormData(nextState);
                                }}
                            />
                        </div>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                        <Input
                            label="Estoque Atual (g)"
                            type="number"
                            required
                            min="1"
                            step="1"
                            value={formData.pesoTotal}
                            onChange={(e) => setFormData({ ...formData, pesoTotal: Number(e.target.value) })}
                        />
                        <Input
                            label="Custo Final por Grama (R$)"
                            type="number"
                            required
                            min="0.0001"
                            step="0.0001"
                            value={formData.custoPorGrama}
                            onChange={(e) => setFormData({ ...formData, custoPorGrama: Number(e.target.value) })}
                        />
                    </div>
                    <div className="flex justify-end gap-3 pt-4">
                        <Button type="button" variant="outline" onClick={() => setIsModalOpen(false)}>
                            Cancelar
                        </Button>
                        <Button type="submit">
                            Salvar
                        </Button>
                    </div>
                </form>
            </Modal>

            <NfcWriteModal
                isOpen={Boolean(writeTarget)}
                filament={writeTarget}
                filaments={filaments}
                onClose={() => setWriteTargetId(null)}
                onChanged={fetchFilaments}
            />

            <CameraColorPicker
                isOpen={cameraTarget !== null}
                title={cameraTarget === 'main' ? 'Cor do filamento pela câmera' : 'Cor adicional pela câmera'}
                onClose={() => setCameraTarget(null)}
                onPick={applyCameraColor}
            />

            <NfcScanModal
                isOpen={isScanOpen}
                filaments={filaments}
                onClose={() => setIsScanOpen(false)}
                onChanged={fetchFilaments}
                onEdit={(f) => { setIsScanOpen(false); openModal(filaments.find((x) => x.id === f.id) || f); }}
                onWrite={(f) => { setIsScanOpen(false); setWriteTargetId(f.id); }}
                onCreateFromTag={(prefill, uid) => { setIsScanOpen(false); openModal(null, prefill, uid); }}
            />
        </div>
    );
}
