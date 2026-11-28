import { normalizeHex } from '../../../lib/openspool';

/**
 * Carretel visto de lado: anel com a cor principal (e faixas das cores
 * adicionais, em filamentos multicoloridos) e transparência aplicada.
 */
export function SpoolSwatch({ color, extra = [], alpha = 255, size = 40 }) {
  const main = normalizeHex(color) || 'FFFFFF';
  const colors = [main, ...(extra || []).map(normalizeHex).filter(Boolean)];
  const a = Math.max(0.15, Math.min(1, (Number.isFinite(Number(alpha)) ? Number(alpha) : 255) / 255));
  const step = 360 / colors.length;
  const ring = colors.length > 1
    ? `conic-gradient(${colors.map((c, i) => `#${c} ${i * step}deg ${(i + 1) * step}deg`).join(', ')})`
    : `#${main}`;

  return (
    <span
      className="relative inline-flex shrink-0 items-center justify-center rounded-full"
      style={{ width: size, height: size, background: 'repeating-conic-gradient(var(--border) 0 25%, transparent 0 50%) 0 0 / 8px 8px' }}
      aria-hidden="true"
    >
      <span className="absolute inset-0 rounded-full" style={{ background: ring, opacity: a, boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.12)' }} />
      <span className="relative rounded-full" style={{ width: size * 0.36, height: size * 0.36, background: 'var(--surface)', boxShadow: '0 0 0 1px var(--border)' }} />
    </span>
  );
}
