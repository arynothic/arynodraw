import type { BoardElement } from '@aryno/types';
import { assetUrl } from '@/lib/api';
import { contentBounds, resolveArrow } from './geometry';
import { roughPaths } from './render';

export type ExportFormat = 'png' | 'svg' | 'pdf' | 'json';
type ExportOptions = { format: ExportFormat; scale: number; transparent: boolean; dark: boolean };

function escape(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character] ?? character);
}

function dataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
async function assetsFor(boardId: string, elements: BoardElement[]) {
  const ids = [...new Set(elements.flatMap((element) => element.type === 'image' ? [element.assetId] : []))];
  return Object.fromEntries(await Promise.all(ids.map(async (id) => {
    const response = await fetch(assetUrl(boardId, id), { credentials: 'include' });
    if (!response.ok) throw new Error('An image is unavailable for export.');
    return [id, await dataURL(await response.blob())] as const;
  })));
}
function arrowHead(x: number, y: number, fromX: number, fromY: number, width: number, color: string) {
  const angle = Math.atan2(y - fromY, x - fromX);
  const length = 11 + width;
  const a = [x - length * Math.cos(angle - 0.5), y - length * Math.sin(angle - 0.5)];
  const b = [x - length * Math.cos(angle + 0.5), y - length * Math.sin(angle + 0.5)];
  return `<polygon points="${x},${y} ${a.join(',')} ${b.join(',')}" fill="${color}"/>`;
}
function vectorElement(element: BoardElement, images: Record<string, string>, dark: boolean) {
  const { width, height, fill, strokeWidth, opacity } = element;
  const stroke = dark && fill === 'transparent' && element.stroke === '#232631' ? '#e4e1ed' : element.stroke;
  const dash = element.strokeStyle === 'dashed' ? '10 7' : element.strokeStyle === 'dotted' ? '2 5' : '';
  const style = `stroke="${stroke}" stroke-width="${strokeWidth}" stroke-dasharray="${dash}" fill="${fill}" stroke-linejoin="round" stroke-linecap="round"`;
  const paths = roughPaths({ ...element, stroke });
  let inner = paths?.map((path) => `<path d="${path.d}" stroke="${path.stroke}" fill="${path.fill}" stroke-width="${path.strokeWidth}" stroke-dasharray="${dash}"/>`).join('') ?? '';
  if (!paths) switch (element.type) {
    case 'rectangle': inner = `<rect width="${width}" height="${height}" rx="${element.cornerRadius}" ${style}/>`; break;
    case 'ellipse':
    case 'circle': inner = `<ellipse cx="${width / 2}" cy="${height / 2}" rx="${width / 2}" ry="${height / 2}" ${style}/>`; break;
    case 'diamond': inner = `<polygon points="${width / 2},0 ${width},${height / 2} ${width / 2},${height} 0,${height / 2}" ${style}/>`; break;
    case 'image': inner = `<image width="${width}" height="${height}" href="${images[element.assetId] ?? ''}" preserveAspectRatio="none"/>`; break;
    case 'text':
    case 'sticky': {
      const inset = element.type === 'sticky' ? 12 : 3;
      const { text, fontSize, fontFamily, align } = element;
      const max = Math.max(1, Math.floor((width - inset * 2) / (fontSize * 0.55)));
      const lines = text.split('\n').flatMap((line) => line.match(new RegExp(`.{1,${Math.min(max, 16000)}}(?:\\s|$)|.{1,${Math.min(max, 16000)}}`, 'g')) ?? ['']);
      const x = align === 'center' ? width / 2 : align === 'right' ? width - inset : inset;
      const anchor = align === 'center' ? 'middle' : align === 'right' ? 'end' : 'start';
      inner = element.type === 'sticky' ? `<rect width="${width}" height="${height}" rx="${element.cornerRadius}" ${style}/>` : '';
      inner += `<text x="${x}" y="${inset + fontSize}" font-family="${fontFamily}" font-size="${fontSize}" text-anchor="${anchor}" fill="${stroke}">` +
        lines.slice(0, Math.max(1, Math.floor((height - inset) / (fontSize * 1.26)))).map((line, i) =>
          `<tspan x="${x}" dy="${i ? fontSize * 1.26 : 0}">${escape(line.trimEnd())}</tspan>`).join('') + '</text>';
      break;
    }
    default: {
      const coordinates = element.points.filter((_, index) => index % 2 === 0).map((x, index) => `${x},${element.points[index * 2 + 1]}`).join(' ');
      inner = `<polyline points="${coordinates}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-dasharray="${dash}" stroke-linejoin="round" stroke-linecap="round" fill="none"/>`;
      if (element.type === 'arrow' && element.arrowhead !== 'none') {
        const points = element.points;
        inner += arrowHead(points.at(-2)!, points.at(-1)!, points.at(-4)!, points.at(-3)!, strokeWidth, stroke);
        if (element.arrowhead === 'both') inner += arrowHead(points[0], points[1], points[2], points[3], strokeWidth, stroke);
      }
    }
  }
  return `<g opacity="${opacity}" transform="translate(${element.x} ${element.y}) rotate(${element.rotation})">${inner}</g>`;
}
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const target = document.createElement('a');
  target.href = url; target.download = name; target.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export async function exportBoard(boardId: string, name: string, source: BoardElement[], all: BoardElement[], options: ExportOptions) {
  if (!source.length) throw new Error('Draw or select at least one element first.');
  const images = await assetsFor(boardId, source);
  const fileName = name.replace(/[^a-z0-9_. -]/gi, '_').slice(0, 100) || 'Whiteboard';
  if (options.format === 'json') {
    download(new Blob([JSON.stringify({ format: 'arynodraw', version: 1, elements: source, assets: images }, null, 2)],
      { type: 'application/json' }), fileName + '.json');
    return;
  }
  const index = new Map(all.map((element) => [element.id, element]));
  const elements = source.map((element) => resolveArrow(element, index));
  const content = contentBounds(elements);
  const width = Math.ceil(content.width + 48), height = Math.ceil(content.height + 48);
  const outputWidth = Math.round(width * options.scale), outputHeight = Math.round(height * options.scale);
  const background = options.transparent ? 'none' : options.dark ? '#191922' : '#ffffff';
  const xml = `<svg xmlns="http://www.w3.org/2000/svg" width="${outputWidth}" height="${outputHeight}" viewBox="${content.x - 24} ${content.y - 24} ${width} ${height}">
    <rect x="${content.x - 24}" y="${content.y - 24}" width="${width}" height="${height}" fill="${background}"/>
    ${elements.map((element) => vectorElement(element, images, options.dark)).join('')}
  </svg>`;
  const svg = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  if (options.format === 'svg') { download(svg, fileName + '.svg'); return; }
  if (outputWidth > 8192 || outputHeight > 8192 || outputWidth * outputHeight > 32e6) throw new Error('Choose a lower resolution or a smaller selection.');
  const canvas = document.createElement('canvas');
  canvas.width = outputWidth; canvas.height = outputHeight;
  const objectUrl = URL.createObjectURL(svg);
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();
    canvas.getContext('2d')!.drawImage(image, 0, 0, outputWidth, outputHeight);
  } finally { URL.revokeObjectURL(objectUrl); }
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Export failed.'))));
  if (options.format === 'png') { download(png, fileName + '.png'); return; }
  const { PDFDocument } = await import('pdf-lib');
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([width, height]);
  const image = await pdf.embedPng(await png.arrayBuffer());
  page.drawImage(image, { x: 0, y: 0, width, height });
  download(new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' }), fileName + '.pdf');
}
