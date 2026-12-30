/**
 * Client-side SVG -> transparent PNG rasterizer via Android WebView Canvas.
 * Mirrors MORPH's zero-dependency vector rendering pipeline.
 */
export async function renderSvgToPngBytes(svgText: string, targetPx = 1024): Promise<number[]> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, 'image/svg+xml');
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.nodeName.toLowerCase() !== 'svg') {
    throw new Error('Il file SVG non è valido.');
  }

  let naturalW = parseFloat(svgEl.getAttribute('width') || '0') || 0;
  let naturalH = parseFloat(svgEl.getAttribute('height') || '0') || 0;
  const vb = svgEl.getAttribute('viewBox');
  if ((!naturalW || !naturalH) && vb) {
    const parts = vb
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      naturalW = parts[2];
      naturalH = parts[3];
    }
  }
  if (!naturalW || !naturalH) {
    naturalW = targetPx;
    naturalH = targetPx;
  }

  const clampedPx = Math.max(16, Math.min(4096, Math.round(targetPx)));
  const ratio = naturalW / naturalH;
  const outW = ratio >= 1 ? clampedPx : Math.max(1, Math.round(clampedPx * ratio));
  const outH = ratio >= 1 ? Math.max(1, Math.round(clampedPx / ratio)) : clampedPx;

  svgEl.setAttribute('width', String(outW));
  svgEl.setAttribute('height', String(outH));
  if (!svgEl.getAttribute('xmlns')) {
    svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }

  const serialized = new XMLSerializer().serializeToString(svgEl);
  const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Impossibile renderizzare l'SVG nel canvas."));
      el.src = blobUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contesto Canvas 2D non disponibile.');
    }
    ctx.clearRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);

    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Esportazione PNG fallita.'))),
        'image/png',
      );
    });
    const buf = await pngBlob.arrayBuffer();
    return Array.from(new Uint8Array(buf));
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
