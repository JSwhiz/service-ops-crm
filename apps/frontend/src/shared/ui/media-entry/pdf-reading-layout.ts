export type PdfReadingLayout = 'pdf' | 'slides' | 'word';

export function getPdfReadingLayout(mimeType: string): PdfReadingLayout {
  switch (mimeType) {
    case 'application/vnd.openxmlformats-officedocument.presentationml.presentation':
    case 'application/vnd.ms-powerpoint':
    case 'application/vnd.oasis.opendocument.presentation':
      return 'slides';
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/msword':
    case 'application/vnd.oasis.opendocument.text':
      return 'word';
    default:
      return 'pdf';
  }
}

export function getPdfPageWidth(layout: PdfReadingLayout, width: number, height: number, aspect: number, zoom: number): number {
  const innerWidth = Math.max(1, width - 24);
  const fitted = layout === 'slides' || layout === 'pdf' && aspect >= 0.45
    ? Math.min(innerWidth, Math.max(1, height - 24) * aspect)
    : Math.min(innerWidth, layout === 'word' ? 800 : 920);
  return Math.max(1, Math.floor(fitted * zoom / 100));
}

/** Use the foremost page intersecting the reading line without walking the whole PDF. */
export function getPdfPageAt(count: number, line: number, topOf: (index: number) => number): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (topOf(middle) <= line) low = middle + 1;
    else high = middle;
  }
  return Math.max(1, low);
}

export function getPdfCanvasScale(width: number, height: number, deviceScale: number): number {
  return Math.min(deviceScale, 2, Math.sqrt(16_000_000 / (width * height)), 8192 / width, 8192 / height);
}
