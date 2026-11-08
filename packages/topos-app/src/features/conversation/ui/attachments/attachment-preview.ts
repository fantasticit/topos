import { createContext } from 'react';

export interface AttachmentPreview {
  readonly kind: 'image' | 'video';
  readonly url: string;
  readonly release?: () => void;
}

export interface AttachmentPreviewPort {
  readonly read: (path: string, signal: AbortSignal) => Promise<AttachmentPreview | undefined>;
  readonly open?: ((path: string) => void) | undefined;
}

export const AttachmentPreviewContext = createContext<AttachmentPreviewPort | undefined>(undefined);
