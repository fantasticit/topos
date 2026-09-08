export interface RetrievedPayload {
  readonly name?: string;
  readonly mediaType: string;
  readonly bytes: string;
}

export type PreviewMode = 'html' | 'image' | 'markdown' | 'text' | 'pdf' | 'degraded';

const TEXTUAL = new Set([
  'application/json',
  'application/x-ndjson',
  'application/yaml',
  'application/x-yaml',
  'application/xml',
  'application/sql',
  'application/javascript',
  'application/x-sh',
  'application/toml',
  'application/graphql',
  'application/wasm-text',
]);

const MARKDOWN_EXTENSIONS = new Set(['md', 'mdx', 'markdown', 'mdown', 'mkd']);

const TEXT_EXTENSIONS = new Set([
  'astro',
  'bash',
  'c',
  'cc',
  'cfg',
  'clj',
  'cljs',
  'conf',
  'cpp',
  'cs',
  'css',
  'csv',
  'dart',
  'diff',
  'editorconfig',
  'env',
  'erl',
  'ex',
  'exs',
  'fish',
  'fs',
  'fsx',
  'go',
  'gradle',
  'graphql',
  'groovy',
  'h',
  'hpp',
  'hs',
  'htm',
  'html',
  'ini',
  'java',
  'js',
  'json',
  'json5',
  'jsonc',
  'jsx',
  'kt',
  'kts',
  'less',
  'lua',
  'm',
  'make',
  'mjs',
  'ml',
  'mli',
  'php',
  'pl',
  'properties',
  'ps1',
  'py',
  'r',
  'rb',
  'rs',
  'sass',
  'scala',
  'scss',
  'sh',
  'sql',
  'svelte',
  'swift',
  'toml',
  'ts',
  'tsx',
  'txt',
  'vue',
  'xml',
  'yaml',
  'yml',
  'zsh',
]);

const TEXT_FILENAMES = new Set([
  'cmakelists.txt',
  'dockerfile',
  'gemfile',
  'makefile',
  'procfile',
  'rakefile',
]);

function extensionOf(name: string): string {
  const leaf = name.replaceAll('\\', '/').split('/').pop()?.toLowerCase() ?? '';
  const dot = leaf.lastIndexOf('.');
  return dot <= 0 ? '' : leaf.slice(dot + 1);
}

function filenameModeOf(name: string): PreviewMode | undefined {
  const leaf = name.replaceAll('\\', '/').split('/').pop()?.toLowerCase() ?? '';
  const extension = extensionOf(leaf);
  if (extension === 'html' || extension === 'htm') {
    return 'html';
  }
  if (MARKDOWN_EXTENSIONS.has(extension)) {
    return 'markdown';
  }
  return TEXT_EXTENSIONS.has(extension) || TEXT_FILENAMES.has(leaf) ? 'text' : undefined;
}

export function previewModeOf(mediaType: string, name: string = ''): PreviewMode {
  const normalized = mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (normalized.startsWith('image/')) {
    return 'image';
  }
  if (normalized === 'application/pdf') {
    return 'pdf';
  }
  if (normalized === 'text/markdown' || normalized === 'text/x-markdown') {
    return 'markdown';
  }
  if (
    normalized === 'text/html' ||
    normalized === 'application/xhtml+xml' ||
    (normalized === 'text/plain' && filenameModeOf(name) === 'html')
  ) {
    return 'html';
  }
  if (normalized.startsWith('text/') || TEXTUAL.has(normalized)) {
    return 'text';
  }
  return normalized === '' || normalized === 'application/octet-stream'
    ? (filenameModeOf(name) ?? 'degraded')
    : 'degraded';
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
