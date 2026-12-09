export interface FilePreviewItem {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  imageDimensions?: { width: number; height: number };
  viewUrl?: string;
  downloadUrl?: string;
}

export type AttachedFile = FilePreviewItem;

export interface FileView {
  capabilities?: { canPreview: boolean; canDownload: boolean; canRetryPreview: boolean };
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  previewType: 'image' | 'pdf' | 'text' | 'unsupported';
  previewStatus: 'pending' | 'processing' | 'ready' | 'failed';
  thumbnailUrl: string | null;
  imagePlaceholderWebp?: string;
  inlineContentUrl: string | null;
  downloadUrl: string;
  errorMessage: string | null;
}
