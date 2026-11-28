// Prepara arquivos para upload pelo celular: foto de 4-8 MB vira ~0,5-1 MB antes de sair do aparelho.

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // mesmo limite do servidor (multer)
const MAX_SIDE = 2400;
const QUALITY = 0.85;

export const isVideoFile = (file) => /^video\//.test(file.type) || /\.(mp4|webm|mov)$/i.test(file.name);

export const formatBytes = (n) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

// Reduz e recomprime fotos grandes. Se algo falhar, devolve o original.
export async function compressImage(file) {
  if (isVideoFile(file) || !/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  if (file.size < 600 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

// Executa tarefas com no máximo `limit` ao mesmo tempo
export async function runPool(items, limit, worker) {
  const queue = [...items];
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) await worker(queue.shift());
  });
  await Promise.all(runners);
}
