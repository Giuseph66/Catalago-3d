import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { FaCube, FaExpand, FaLayerGroup, FaChevronLeft, FaChevronRight, FaListUl, FaTimes, FaForward } from 'react-icons/fa';
import api from '../../../services/api';
import { apiError, objectLabel } from '../../../lib/printer';
import { cn } from '../../../lib/utils';

const BED = 270; // mesa da U1: 270 x 270 mm
const HALF = BED / 2;
const DEFAULT_TOOL_COLORS = ['#ff5a1f', '#3b82f6', '#22c55e', '#eab308'];

const b64 = (s) => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out.buffer;
};

// Maior índice i com offsets[i] <= pos (quantos segmentos já foram impressos)
const printedCount = (offsets, pos) => {
  let lo = 0;
  let hi = offsets.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid] <= pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

// gcode (X, Y, Z) -> cena (Y para cima, mesa centrada)
const toScene = (x, y, z, v) => v.set(x - HALF, z, HALF - y);

function buildToolpath(data) {
  const n = data.segments;
  const coords = new Int16Array(b64(data.coords));
  const tools = new Uint8Array(b64(data.tools));
  const offsets = new Uint32Array(b64(data.offsets));
  const k = 1 / data.scale;

  const palette = (data.colors?.length ? data.colors : DEFAULT_TOOL_COLORS).map((hex) => {
    const c = new THREE.Color(hex);
    const hsl = {};
    c.getHSL(hsl);
    // Filamento preto/escuro sumiria no fundo escuro
    if (hsl.l < 0.32) c.setHSL(hsl.h, hsl.s, 0.32);
    return c;
  });

  const positions = new Float32Array(n * 6);
  const colors = new Float32Array(n * 6);
  const layerOfSegment = new Uint16Array(n);
  const c = new THREE.Color();
  data.layers.forEach((layer, li) => {
    const shade = li % 2 ? 1 : 0.86; // listras sutis entre camadas dão leitura de profundidade
    for (let i = layer.start; i < layer.start + layer.count; i += 1) {
      const j = i * 4;
      const p = i * 6;
      positions[p] = coords[j] * k - HALF;
      positions[p + 1] = layer.z;
      positions[p + 2] = HALF - coords[j + 1] * k;
      positions[p + 3] = coords[j + 2] * k - HALF;
      positions[p + 4] = layer.z;
      positions[p + 5] = HALF - coords[j + 3] * k;
      c.copy(palette[tools[i] % palette.length]).multiplyScalar(shade);
      colors[p] = colors[p + 3] = c.r;
      colors[p + 1] = colors[p + 4] = c.g;
      colors[p + 2] = colors[p + 5] = c.b;
      layerOfSegment[i] = li;
    }
  });
  // Peça de cada segmento (0 = fora de peça), para pintar as canceladas
  const objectIds = data.objectIds ? new Uint8Array(b64(data.objectIds)) : null;
  return { positions, colors, baseColors: colors.slice(), offsets, layerOfSegment, objectIds, objectNames: data.objects || [] };
}

const EXCLUDED_COLOR = [0.5, 0.13, 0.13];

// Ponto dentro do polígono (coordenadas do gcode)
function insidePolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// onSkipObject(name) -> Promise: pula (exclui) a peça na impressora
export function PrintSimulation({ filename, filePosition, position, live, className, objects = [], excluded = [], currentObject, onSkipObject }) {
  const mountRef = useRef(null);
  const sceneRef = useRef(null);
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('idle'); // idle | loading | ready | error
  const [error, setError] = useState('');
  const [manualLayer, setManualLayer] = useState(null); // null = acompanha a impressão
  // Modo "Pular peças": tudo acontece DENTRO da simulação (funciona em tela cheia)
  const [skipMode, setSkipMode] = useState(false);
  const [selected, setSelected] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [notice, setNotice] = useState(null); // { tone: 'ok'|'error', text }

  // Baixa o toolpath do job
  useEffect(() => {
    setData(null);
    setManualLayer(null);
    if (!filename) {
      setStatus('idle');
      return undefined;
    }
    let alive = true;
    setStatus('loading');
    api
      .get('/printer/toolpath', { params: { file: filename }, timeout: 10 * 60 * 1000 })
      .then((res) => {
        if (!alive) return;
        setData(res.data);
        setStatus('ready');
      })
      .catch((e) => {
        if (!alive) return;
        setError(apiError(e, 'Não consegui ler o gcode'));
        setStatus('error');
      });
    return () => {
      alive = false;
    };
  }, [filename]);

  const built = useMemo(() => (data ? buildToolpath(data) : null), [data]);

  // Peças só valem para o arquivo que está imprimindo agora (vêm do status da impressora)
  const canSkip = Boolean(live && objects.length && onSkipObject);
  const pickRef = useRef({ objects: [], onPick: null });
  pickRef.current = {
    objects: canSkip ? objects : [],
    onPick: canSkip && skipMode ? (name) => {
      setSelected(name);
      setConfirming(false);
      setListOpen(false);
    } : null,
  };

  // Sai do modo se a impressão acabou ou as peças sumiram
  useEffect(() => {
    if (!canSkip) {
      setSkipMode(false);
      setSelected(null);
      setConfirming(false);
    }
  }, [canSkip]);

  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  // Monta a cena uma vez por toolpath
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !built || !data) return undefined;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x14161a);
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, 1, 5000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.495;

    // Mesa
    const bed = new THREE.Mesh(
      new THREE.PlaneGeometry(BED, BED),
      new THREE.MeshBasicMaterial({ color: 0x24272d })
    );
    bed.rotation.x = -Math.PI / 2;
    bed.position.y = -0.05;
    scene.add(bed);
    const grid = new THREE.GridHelper(BED, 27, 0x3a3e46, 0x2c2f36);
    grid.position.y = 0;
    scene.add(grid);

    // Peça: fantasma (tudo) + impresso (até a posição atual)
    const posAttr = new THREE.BufferAttribute(built.positions, 3);
    const ghostGeo = new THREE.BufferGeometry();
    ghostGeo.setAttribute('position', posAttr);
    const ghost = new THREE.LineSegments(
      ghostGeo,
      new THREE.LineBasicMaterial({ color: 0x8a8f98, transparent: true, opacity: 0.1, depthWrite: false })
    );
    scene.add(ghost);

    const printedGeo = new THREE.BufferGeometry();
    printedGeo.setAttribute('position', posAttr);
    const colorAttr = new THREE.BufferAttribute(built.colors, 3);
    printedGeo.setAttribute('color', colorAttr);
    const printed = new THREE.LineSegments(printedGeo, new THREE.LineBasicMaterial({ vertexColors: true }));
    scene.add(printed);

    // Bico
    const nozzle = new THREE.Group();
    const cone = new THREE.Mesh(new THREE.ConeGeometry(3.2, 9, 20), new THREE.MeshBasicMaterial({ color: 0xff5a1f }));
    cone.rotation.x = Math.PI;
    cone.position.y = 4.5;
    nozzle.add(cone);
    const ring = new THREE.Mesh(new THREE.RingGeometry(4, 5.2, 32), new THREE.MeshBasicMaterial({ color: 0xff5a1f, side: THREE.DoubleSide, transparent: true, opacity: 0.6 }));
    ring.rotation.x = -Math.PI / 2;
    nozzle.add(ring);
    nozzle.visible = false;
    scene.add(nozzle);

    // Enquadra a peça
    const b = data.bounds;
    const valid = Number.isFinite(b.minX);
    const center = valid
      ? new THREE.Vector3((b.minX + b.maxX) / 2 - HALF, b.maxZ / 3, HALF - (b.minY + b.maxY) / 2)
      : new THREE.Vector3(0, 0, 0);
    const size = valid ? Math.max(b.maxX - b.minX, b.maxY - b.minY, b.maxZ, 40) : BED;
    camera.position.copy(center).add(new THREE.Vector3(0.75, 0.85, 1.05).multiplyScalar(size * 1.15));
    controls.target.copy(center);
    controls.update();

    const resize = () => {
      const w = mount.clientWidth;
      const h = mount.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    const nozzleTarget = new THREE.Vector3();
    let raf;
    const animate = () => {
      raf = requestAnimationFrame(animate);
      if (document.hidden) return;
      nozzle.position.lerp(nozzleTarget, 0.18);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    // Contornos das peças (exclude_object) desenhados sobre a mesa
    const overlay = new THREE.Group();
    scene.add(overlay);
    const clearOverlay = () => {
      overlay.children.forEach((o) => {
        o.geometry.dispose();
        o.material.dispose();
      });
      overlay.clear();
    };

    // Toque/clique (sem arrastar) seleciona a peça sob o cursor
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const hit = new THREE.Vector3();
    const topZ = valid ? b.maxZ : 0;
    const planes = [0, topZ / 2, topZ].map((h) => new THREE.Plane(new THREE.Vector3(0, 1, 0), -h));
    let down = null;
    const onDown = (e) => {
      down = { x: e.clientX, y: e.clientY };
    };
    const onUp = (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      const { objects: objs, onPick } = pickRef.current;
      if (moved > 6 || !onPick || !objs.length) return;
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      for (const plane of planes) {
        if (!raycaster.ray.intersectPlane(plane, hit)) continue;
        const gx = hit.x + HALF;
        const gy = HALF - hit.z;
        const obj = objs.find((o) => o.polygon?.length > 2 && insidePolygon(gx, gy, o.polygon));
        if (obj) {
          onPick(obj.name);
          return;
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    sceneRef.current = {
      setObjects: (objs, excludedSet, current, selectedName) => {
        clearOverlay();
        for (const o of objs) {
          if (!o.polygon || o.polygon.length < 3) continue;
          const pts = o.polygon.map(([px, py]) => new THREE.Vector3(px - HALF, 0.15, HALF - py));
          const isExcluded = excludedSet.has(o.name);
          const isSelected = o.name === selectedName;
          const color = isSelected ? 0xffd166 : isExcluded ? 0xef4444 : o.name === current ? 0xff5a1f : 0x9aa0a8;
          overlay.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color })));
          if (isSelected) {
            // caixa até o topo da peça + base preenchida: destaque visível de qualquer ângulo
            const h = Math.max(topZ, 2);
            const top = pts.map((p) => p.clone().setY(h));
            overlay.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(top), new THREE.LineBasicMaterial({ color })));
            const edges = [];
            pts.forEach((p, i) => edges.push(p, top[i]));
            overlay.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(edges), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.7 })));
            const shape = new THREE.Shape(o.polygon.map(([px, py]) => new THREE.Vector2(px - HALF, py - HALF)));
            const fill = new THREE.Mesh(
              new THREE.ShapeGeometry(shape),
              new THREE.MeshBasicMaterial({ color: isExcluded ? 0xef4444 : 0xff5a1f, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false })
            );
            fill.rotation.x = -Math.PI / 2;
            fill.position.y = 0.1;
            overlay.add(fill);
          }
        }
      },
      // Canceladas em vermelho; com uma peça selecionada, as outras ficam apagadas
      recolor: (excludedSet, selectedName) => {
        const { objectIds, objectNames, baseColors } = built;
        if (!objectIds) return;
        const arr = colorAttr.array;
        arr.set(baseColors);
        if (!excludedSet.size && !selectedName) {
          colorAttr.needsUpdate = true;
          return;
        }
        for (let i = 0; i < objectIds.length; i += 1) {
          const id = objectIds[i];
          const name = id ? objectNames[id - 1] : null;
          const p = i * 6;
          if (name && excludedSet.has(name)) {
            arr[p] = arr[p + 3] = EXCLUDED_COLOR[0];
            arr[p + 1] = arr[p + 4] = EXCLUDED_COLOR[1];
            arr[p + 2] = arr[p + 5] = EXCLUDED_COLOR[2];
          } else if (selectedName && name !== selectedName) {
            for (let k = 0; k < 6; k += 1) arr[p + k] *= 0.28;
          }
        }
        colorAttr.needsUpdate = true;
      },
      setPrinted: (count) => printedGeo.setDrawRange(0, count * 2),
      setNozzle: (p) => {
        if (!p) {
          nozzle.visible = false;
          return;
        }
        toScene(p[0], p[1], p[2], nozzleTarget);
        if (!nozzle.visible) nozzle.position.copy(nozzleTarget);
        nozzle.visible = true;
      },
    };

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      clearOverlay();
      controls.dispose();
      [ghostGeo, printedGeo, bed.geometry, cone.geometry, ring.geometry].forEach((g) => g.dispose());
      [ghost.material, printed.material, bed.material, cone.material, ring.material].forEach((m) => m.dispose());
      grid.geometry.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      sceneRef.current = null;
    };
  }, [built, data]);

  const liveCount = built ? (live ? printedCount(built.offsets, filePosition || 0) : built.offsets.length) : 0;
  const liveLayer = built && liveCount > 0 ? built.layerOfSegment[Math.min(liveCount, built.offsets.length) - 1] : 0;

  // Aplica posição (ao vivo ou camada escolhida no slider)
  useEffect(() => {
    if (!sceneRef.current || !data) return;
    if (manualLayer !== null) {
      const layer = data.layers[manualLayer];
      sceneRef.current.setPrinted(layer ? layer.start + layer.count : 0);
      sceneRef.current.setNozzle(null);
    } else {
      sceneRef.current.setPrinted(liveCount);
      sceneRef.current.setNozzle(live ? position : null);
    }
  }, [liveCount, manualLayer, data, live, position]);

  // Contornos e cores das peças (canceladas em vermelho)
  const objectsKey = objects.map((o) => o.name).join('|');
  const excludedKey = excluded.join('|');
  useEffect(() => {
    if (!sceneRef.current) return;
    const set = new Set(live ? excluded : []);
    const sel = skipMode ? selected : null;
    sceneRef.current.setObjects(live ? objects : [], set, currentObject, sel);
    sceneRef.current.recolor(set, sel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [built, objectsKey, excludedKey, currentObject, live, selected, skipMode]);

  // ---------- modo Pular peças ----------
  const remaining = objects.filter((o) => !excluded.includes(o.name));
  const selIndex = objects.findIndex((o) => o.name === selected);
  const selExcluded = selected && excluded.includes(selected);
  const isLast = remaining.length <= 1;
  const step = (dir) => {
    if (!objects.length) return;
    const start = selIndex === -1 ? (dir > 0 ? -1 : 0) : selIndex;
    const next = (start + dir + objects.length) % objects.length;
    setSelected(objects[next].name);
    setConfirming(false);
  };
  const enterSkip = () => {
    setSkipMode(true);
    setSelected(remaining[0]?.name || objects[0]?.name || null);
    setManualLayer(null);
  };
  const exitSkip = () => {
    setSkipMode(false);
    setSelected(null);
    setConfirming(false);
    setListOpen(false);
  };
  const doSkip = async () => {
    setSkipping(true);
    try {
      await onSkipObject(selected);
      setNotice({ tone: 'ok', text: `${objectLabel(selected)} será pulada a partir da próxima camada` });
      setConfirming(false);
    } catch (e) {
      setNotice({ tone: 'error', text: apiError(e, 'Não consegui pular a peça') });
    } finally {
      setSkipping(false);
    }
  };

  const shownLayer = manualLayer ?? liveLayer;
  const totalLayers = data?.layers.length || 0;

  return (
    <div className={cn('relative aspect-video w-full overflow-hidden bg-[#14161a]', className)}>
      <div ref={mountRef} className="absolute inset-0 touch-none" />

      {status !== 'ready' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-sm text-on-night/70">
          <FaCube size={26} className={status === 'loading' ? 'animate-pulse text-filament' : 'text-on-night/30'} />
          {status === 'loading' && <span>Lendo o gcode da impressora… arquivos grandes levam alguns segundos na primeira vez.</span>}
          {status === 'idle' && <span>Nenhum arquivo em impressão. Escolha um arquivo para visualizar.</span>}
          {status === 'error' && <span className="text-danger">{error}</span>}
        </div>
      )}

      {status === 'ready' && totalLayers > 0 && !skipMode && (
        <div className="absolute inset-x-3 bottom-3 flex items-center gap-3 rounded-xl bg-night/75 px-3 py-2 text-on-night backdrop-blur">
          <FaLayerGroup size={12} className="shrink-0 text-on-night/60" />
          <input
            type="range"
            min={0}
            max={totalLayers - 1}
            value={shownLayer}
            onChange={(e) => setManualLayer(Number(e.target.value))}
            className="h-1 min-w-0 flex-1 accent-[#ff5a1f]"
            aria-label="Camada"
          />
          <span className="shrink-0 font-mono text-xs tabular-nums">
            {shownLayer + 1}/{totalLayers}
          </span>
          {manualLayer !== null && live && (
            <button type="button" onClick={() => setManualLayer(null)} className="shrink-0 rounded-full bg-filament px-2.5 py-1 text-xs font-semibold text-white">
              Ao vivo
            </button>
          )}
        </div>
      )}

      {status === 'ready' && (
        <div className="absolute left-3 top-3 flex flex-wrap gap-2">
          <span className="rounded-full bg-night/70 px-2.5 py-1 text-xs font-semibold text-on-night backdrop-blur">
            {skipMode ? 'Toque numa peça para selecionar' : 'Simulação · arraste para girar'}
          </span>
          {canSkip && !skipMode && (
            <button
              type="button"
              onClick={enterSkip}
              className="inline-flex items-center gap-1.5 rounded-full bg-filament px-3 py-1 text-xs font-semibold text-white shadow hover:brightness-110"
            >
              <FaForward size={9} /> Pular peças ({remaining.length})
            </button>
          )}
          {(data.skippedSparseInfill || data.layerStride > 1) && (
            <span className="rounded-full bg-night/70 px-2.5 py-1 text-xs text-on-night/70 backdrop-blur">
              arquivo grande: {data.layerStride > 1 ? `1 a cada ${data.layerStride} camadas, ` : ''}só a parte visível
            </span>
          )}
        </div>
      )}

      {/* ---------- Modo Pular peças (dentro da simulação: funciona em tela cheia) ---------- */}
      {skipMode && (
        <div className="absolute inset-x-2 bottom-2 sm:inset-x-3 sm:bottom-3">
          {listOpen && (
            <ul className="mb-2 max-h-[45%] overflow-y-auto rounded-xl bg-night/90 p-1 text-on-night backdrop-blur" style={{ maxHeight: '45vh' }}>
              {objects.map((o, i) => {
                const ex = excluded.includes(o.name);
                return (
                  <li key={o.name}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(o.name);
                        setListOpen(false);
                        setConfirming(false);
                      }}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-on-night/10',
                        o.name === selected && 'bg-on-night/15'
                      )}
                    >
                      <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold', ex ? 'bg-danger text-white' : o.name === currentObject ? 'bg-filament text-white' : 'bg-on-night/15')}>
                        {i + 1}
                      </span>
                      <span className={cn('min-w-0 flex-1 truncate', ex && 'text-on-night/50 line-through')}>{objectLabel(o.name)}</span>
                      <span className="shrink-0 text-[11px] text-on-night/50">{ex ? 'pulada' : o.name === currentObject ? 'imprimindo' : ''}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {confirming && selected && (
            <div className="mb-2 rounded-xl border border-danger/50 bg-night/95 p-3 text-on-night backdrop-blur">
              <p className="text-sm">
                Pular <strong>{objectLabel(selected)}</strong>? Ela deixa de ser impressa a partir da próxima camada; as outras continuam. Não dá
                para desfazer.
              </p>
              <div className="mt-3 flex justify-end gap-2">
                <button type="button" onClick={() => setConfirming(false)} disabled={skipping} className="rounded-full px-3 py-1.5 text-sm font-semibold text-on-night/70 hover:text-on-night">
                  Voltar
                </button>
                <button
                  type="button"
                  onClick={doSkip}
                  disabled={skipping}
                  className="inline-flex items-center gap-1.5 rounded-full bg-danger px-3.5 py-1.5 text-sm font-semibold text-white disabled:opacity-60"
                >
                  <FaForward size={10} /> {skipping ? 'Pulando…' : 'Pular peça'}
                </button>
              </div>
            </div>
          )}

          {notice && (
            <div className={cn('mb-2 rounded-xl px-3 py-2 text-sm backdrop-blur', notice.tone === 'ok' ? 'bg-success/90 text-white' : 'bg-danger/90 text-white')}>
              {notice.text}
            </div>
          )}

          <div className="flex items-center gap-1.5 rounded-xl bg-night/85 p-1.5 text-on-night backdrop-blur">
            <button type="button" onClick={() => step(-1)} className="rounded-lg p-2.5 hover:bg-on-night/10" aria-label="Peça anterior">
              <FaChevronLeft size={12} />
            </button>
            <button
              type="button"
              onClick={() => {
                setListOpen((o) => !o);
                setConfirming(false);
              }}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-on-night/10"
              aria-label="Lista de peças"
            >
              <FaListUl size={11} className="shrink-0 text-on-night/60" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{selected ? objectLabel(selected) : 'Escolha uma peça'}</span>
                <span className="block text-[11px] text-on-night/60">
                  {selIndex >= 0 ? `peça ${selIndex + 1} de ${objects.length}` : `${objects.length} peças`} · {remaining.length} restantes
                </span>
              </span>
            </button>
            <button type="button" onClick={() => step(1)} className="rounded-lg p-2.5 hover:bg-on-night/10" aria-label="Próxima peça">
              <FaChevronRight size={12} />
            </button>
            <button
              type="button"
              disabled={!selected || selExcluded || isLast || skipping}
              title={isLast ? 'Última peça: use Cancelar impressão' : selExcluded ? 'Já foi pulada' : undefined}
              onClick={() => {
                setConfirming(true);
                setListOpen(false);
              }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white disabled:opacity-35"
            >
              <FaForward size={10} /> <span className="hidden sm:inline">{selExcluded ? 'Pulada' : 'Pular'}</span>
            </button>
            <button type="button" onClick={exitSkip} className="rounded-lg p-2.5 text-on-night/70 hover:bg-on-night/10 hover:text-on-night" aria-label="Sair do modo pular peças">
              <FaTimes size={12} />
            </button>
          </div>
          {isLast && (
            <p className="mt-1.5 rounded-lg bg-night/80 px-2.5 py-1 text-center text-[11px] text-on-night/70">
              Só resta uma peça: para parar, use “Cancelar impressão”.
            </p>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={(e) => {
          const box = e.currentTarget.parentElement;
          if (document.fullscreenElement) document.exitFullscreen();
          else box?.requestFullscreen?.();
        }}
        className="absolute right-3 top-3 rounded-full bg-night/70 p-2.5 text-on-night backdrop-blur hover:bg-night"
        aria-label="Tela cheia"
      >
        <FaExpand size={13} />
      </button>
    </div>
  );
}
