import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { FaCube, FaExpand, FaLayerGroup } from 'react-icons/fa';
import api from '../../../services/api';
import { apiError } from '../../../lib/printer';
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
  return { positions, colors, offsets, layerOfSegment };
}

export function PrintSimulation({ filename, filePosition, position, live, className }) {
  const mountRef = useRef(null);
  const sceneRef = useRef(null);
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('idle'); // idle | loading | ready | error
  const [error, setError] = useState('');
  const [manualLayer, setManualLayer] = useState(null); // null = acompanha a impressão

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
    printedGeo.setAttribute('color', new THREE.BufferAttribute(built.colors, 3));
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

    sceneRef.current = {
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

      {status === 'ready' && totalLayers > 0 && (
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
            Simulação · arraste para girar
          </span>
          {data.skippedSparseInfill && (
            <span className="rounded-full bg-night/70 px-2.5 py-1 text-xs text-on-night/70 backdrop-blur">preenchimento interno oculto</span>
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
