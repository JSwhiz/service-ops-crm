interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 6;

export function getMessageMenuPosition({ anchor, viewport, menuWidth, menuHeight, point, incoming, compact }: {
  anchor: Bounds;
  viewport: Bounds;
  menuWidth: number;
  menuHeight: number;
  point?: { x: number; y: number };
  incoming: boolean;
  compact: boolean;
}) {
  const leftEdge = viewport.left + VIEWPORT_MARGIN;
  const rightEdge = viewport.right - VIEWPORT_MARGIN;
  const topEdge = viewport.top + VIEWPORT_MARGIN;
  const bottomEdge = viewport.bottom - VIEWPORT_MARGIN;
  const width = Math.min(menuWidth, Math.max(0, rightEdge - leftEdge));
  const maxHeight = Math.max(0, bottomEdge - topEdge);
  const height = Math.min(menuHeight, maxHeight);
  const cursor = !compact && point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : undefined;
  const below = (cursor?.y ?? anchor.bottom) + ANCHOR_GAP;
  const above = (cursor?.y ?? anchor.top) - ANCHOR_GAP - height;
  const fitsBelow = below + height <= bottomEdge;
  const fitsAbove = above >= topEdge;
  const sheet = compact && !fitsBelow && !fitsAbove;
  const originX = cursor?.x ?? (incoming ? anchor.left : anchor.right - width);
  const left = sheet ? (leftEdge + rightEdge - width) / 2 : Math.max(leftEdge, Math.min(originX, rightEdge - width));
  const chosenTop = sheet ? bottomEdge - height : fitsBelow ? below : above;
  const top = Math.max(topEdge, Math.min(chosenTop, bottomEdge - height));
  return { left, top, maxHeight, width, sheet, transformOrigin: sheet ? 'center bottom' : `${incoming ? 'left' : 'right'} ${fitsBelow ? 'top' : 'bottom'}` };
}
