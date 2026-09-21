/** 浏览器可用的知识库契约与派生索引；Markdown 文件始终是真相来源。 */
/*
 * 页面的元数据住在这里、不住在页面入口里：桌面端侧栏与布局要同步读它，而页面组件本身
 * 是按需加载的（`@topos/app` 的 `plugin-surfaces.ts`）。
 */
export const WIKI_SURFACE = {
  id: 'wiki',
  capabilityId: 'wiki',
  title: '知识库',
  icon: 'book-open',
  /*
   * **不声明任何布局开关：页边距吃宿主那一档。**
   *
   * 这里从前是 `flush: true`（宿主不出左右页边距，这一屏自己出另一档 20px），
   * 理由是"自带分栏的工作台，外面再套一圈就是框里又一个框"。理由不算错，
   * 代价是屏幕上并着两档页边距——用户点名：这一屏与「我的文件」的左边界对不上。
   * 裁决（用户）：统一吃 `--space-page-inline`，代价是分栏表变窄、分隔线不再拉到
   * 窗口两侧。机检见 `test/surface/page-gutter.test.ts`。
   */
} as const;

export interface WikiFile {
  readonly path: string;
  readonly text: string | null;
}
export interface WikiPage extends WikiFile {
  readonly title: string;
  readonly kind: 'page' | 'source' | 'schema' | 'index' | 'log';
}
export interface WikiLink {
  readonly from: string;
  readonly target: string;
  readonly to: string | null;
}
export interface WikiSnapshot {
  readonly initialized: boolean;
  readonly pages: readonly WikiPage[];
  readonly links: readonly WikiLink[];
}

/** 跳过代码块与行内代码，避免示例文字成为知识关系。 */
function mapProse(text: string, transform: (part: string) => string): string {
  return text
    .split(/(`{3,}[^\n]*\n[\s\S]*?`{3,}|~{3,}[^\n]*\n[\s\S]*?~{3,}|`+[^`\n]*`+)/g)
    .map((part, index) => (index % 2 === 0 ? transform(part) : part))
    .join('');
}

export function wikiMarkdown(text: string): string {
  return mapProse(text, (part) =>
    part.replace(/\[\[([^\]\n]+)\]\]/g, (_match, body: string) => {
      const [target = '', label = target] = body.split('|');
      return `[${label.replace(/[[\]]/g, '')}](${encodeURI(target).replace(/\(/g, '%28').replace(/\)/g, '%29')})`;
    }),
  );
}

function normalizedPath(value: string): string | null {
  const parts: string[] = [];
  for (const part of value.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) {
        return null;
      }
    } else if (part !== '' && part !== '.') {
      parts.push(part);
    }
  }
  return parts.join('/');
}

export function resolveWikiLink(
  target: string,
  from: string,
  paths: readonly string[],
): string | null {
  let value: string;
  try {
    value = decodeURIComponent(target.split('#')[0] ?? '').replace(/\\/g, '/');
  } catch {
    return null;
  }
  if (/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(value)) {
    return null;
  }
  if (value === '') {
    return from;
  }
  const file = /\.[^/]+$/.test(value) ? value : `${value}.md`;
  const relative = normalizedPath(`${from.slice(0, from.lastIndexOf('/') + 1)}${file}`);
  const root = file.replace(/^wiki\//, '');
  const exact = [relative, root, `gen/${file}`].find(
    (candidate) => candidate !== null && paths.includes(candidate),
  );
  if (exact !== undefined) {
    return exact;
  }
  if (file.includes('/')) {
    return null;
  }
  const matches = paths.filter((path) => path.startsWith('gen/') && path.endsWith(`/${file}`));
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

function kindOf(path: string): WikiPage['kind'] {
  if (path.startsWith('raw/')) {
    return 'source';
  }
  if (path === 'SCHEMA.md') {
    return 'schema';
  }
  if (path === 'gen/index.md') {
    return 'index';
  }
  return path === 'gen/log.md' ? 'log' : 'page';
}

function referenceTargets(text: string): string[] {
  const definitions = new Map<string, string>();
  const normalize = (label: string) => label.trim().replace(/\s+/g, ' ').toLowerCase();
  mapProse(text, (part) => {
    for (const match of part.matchAll(/^ {0,3}\[([^\]]+)\]:\s*<?([^\s>]+)>?/gm)) {
      definitions.set(normalize(match[1] ?? ''), match[2] ?? '');
    }
    return part;
  });
  const targets: string[] = [];
  mapProse(text, (part) => {
    const body = part.replace(/^ {0,3}\[[^\]]+\]:.*$/gm, '');
    for (const match of body.matchAll(
      /(?<!!)(?<!\[)\[([^\]\n]+)\](?:\[([^\]\n]*)\])?(?![(:\]])/g,
    )) {
      const target = definitions.get(normalize(match[2] || match[1] || ''));
      if (target !== undefined) {
        targets.push(target);
      }
    }
    return part;
  });
  return targets;
}

function mentionsSource(text: string, target: string): boolean {
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${escaped}(?![\\p{L}\\p{N}_./-])`, 'u').test(text);
}

/** Markdown 目标允许尖括号包装和嵌套括号；不能在第一个右括号处截断。 */
function inlineTarget(text: string): string | undefined {
  if (text.startsWith('<')) {
    return /^<([^<>\n]*)>\s*(?:["'][^\n]*["']\s*)?\)/.exec(text)?.[1];
  }
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '\\') {
      index += 1;
    } else if (char === '(') {
      depth += 1;
    } else if (char === ')' && depth > 0) {
      depth -= 1;
    } else if (char === ')' || /\s/.test(char ?? '')) {
      return text.slice(0, index).replace(/\\([()])/g, '$1');
    }
  }
  return undefined;
}

function linksOf(file: WikiFile, paths: readonly string[]): WikiLink[] {
  const links: WikiLink[] = [];
  mapProse(file.text ?? '', (part) => {
    const pattern = /\[\[([^\]\n]+)\]\]|(?<!!)\[[^\]\n]*\]\(/g;
    for (const match of part.matchAll(pattern)) {
      const target =
        match[1]?.split('|')[0] ?? inlineTarget(part.slice(match.index + match[0].length));
      if (target === undefined || /^[a-z][a-z\d+.-]*:/i.test(target)) {
        continue;
      }
      links.push({ from: file.path, target, to: resolveWikiLink(target, file.path, paths) });
    }
    return part;
  });
  for (const target of referenceTargets(file.text ?? '')) {
    if (!/^[a-z][a-z\d+.-]*:/i.test(target)) {
      links.push({ from: file.path, target, to: resolveWikiLink(target, file.path, paths) });
    }
  }
  // 兼容既有整理约定中的来源路径文字；只认真实存在的原始资料。
  for (const target of paths.filter((path) => path.startsWith('raw/'))) {
    if (
      file.path !== target &&
      mentionsSource(file.text ?? '', target) &&
      !links.some((link) => link.to === target)
    ) {
      links.push({ from: file.path, target, to: target });
    }
  }
  return links;
}

export function buildWikiSnapshot(files: readonly WikiFile[], initialized = true): WikiSnapshot {
  const paths = files.map((file) => file.path);
  return {
    initialized,
    pages: files.map((file) => ({
      ...file,
      kind: kindOf(file.path),
      title:
        /^#\s+(.+)$/m.exec(file.text ?? '')?.[1]?.trim() ??
        file.path.split('/').at(-1)?.replace(/\.md$/i, '') ??
        file.path,
    })),
    links: files.flatMap((file) => linksOf(file, paths)),
  };
}
