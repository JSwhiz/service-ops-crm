import type { Sharp } from 'sharp';

export const IMAGE_PREVIEW_INPUT_OPTIONS = { failOn: 'error', limitInputPixels: 40_000_000 } as const;

export async function readImagePreviewDimensions(image: Sharp): Promise<{ width: number; height: number } | null> {
  const { autoOrient: { width, height } } = await image.metadata();
  return width > 0 && height > 0 ? { width, height } : null;
}
