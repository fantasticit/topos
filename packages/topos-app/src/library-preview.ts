export type PreviewMode = 'image' | 'text' | 'pdf' | 'degraded';

const TEXTUAL = new Set([
  'application/json',
  'application/x-ndjson',
  'application/yaml',
  'application/x-yaml',
  'application/xml',
  'application/sql',
  'application/javascript',
  'application/x-sh',
]);

export function previewModeOf(mediaType: string): PreviewMode {
  const normalized = mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (normalized.startsWith('image/')) {
    return 'image';
  }
  if (normalized === 'application/pdf') {
    return 'pdf';
  }
  if (normalized.startsWith('text/') || TEXTUAL.has(normalized)) {
    return 'text';
  }
  return 'degraded';
}

export function decodePreviewText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export function bytesFromBase64(value: string): Uint8Array {
  const binary = globalThis.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
