import path from 'node:path';
import { ControlError } from '@topos/core/plugin-control';
import { listResourceFiles, readResourceBytes } from './document-files.js';

const EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.csv',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.sh',
  '.ps1',
  '.html',
  '.css',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.pdf',
  '.xml',
  '.ipynb',
  '.r',
  '.sql',
  '.go',
  '.rs',
  '.java',
  '.c',
  '.h',
]);
function invalid(): never {
  throw new ControlError(
    'HUB_PACKAGE_INVALID',
    '技能包的正文、文件类型或大小不受支持。请联系来源维护者提供完整且有效的技能包。',
  );
}
function validateFlow(value: string): void {
  if (!['[', '{'].includes(value[0] ?? '')) {
    return;
  }
  const stack: string[] = [];
  let quote = '';
  let escaped = false;
  for (const char of value) {
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\' && quote === '"') {
        escaped = true;
      } else if (char === quote) {
        quote = '';
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '[' || char === '{') {
      stack.push(char);
    } else if (char === ']' || char === '}') {
      const open = stack.pop();
      if (open !== (char === ']' ? '[' : '{')) {
        invalid();
      }
    }
  }
  if (quote || stack.length) {
    invalid();
  }
}
function fieldLine(
  line: string,
  fields: ReadonlyMap<string, string>,
): { key: string; value: string; block: boolean } {
  const match = /^([a-zA-Z][\w-]*):(?:[ \t]+(.*))?$/u.exec(line);
  if (!match || fields.has(match[1]!)) {
    return invalid();
  }
  const key = match[1]!;
  const value = (match[2] ?? '').trim();
  validateFlow(value);
  if ('!&*[{'.includes(value[0] ?? '\0') && ['name', 'description'].includes(key)) {
    return invalid();
  }
  for (const quote of ['"', "'"]) {
    if (value.startsWith(quote) && (value.length < 2 || !value.endsWith(quote))) {
      return invalid();
    }
  }
  return { key, value: value.replace(/^(['"])(.*)\1$/u, '$2'), block: /^[>|][+-]?$/u.test(value) };
}
/** 安装只接受标量名称和描述；不执行 YAML 标签、别名或包内程序。 */
export function skillFrontmatter(body: string): { name: string; description: string } {
  const block = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u.exec(body)?.[1];
  if (block === undefined || block.length > 64 * 1024 || /\t/u.test(block)) {
    return invalid();
  }
  const fields = new Map<string, string>();
  let active: string | undefined;
  for (const line of block.split(/\r?\n/u)) {
    if (!line.trim() || line.trimStart().startsWith('#')) {
      continue;
    }
    if (/^\s/u.test(line)) {
      if (active) {
        fields.set(active, `${fields.get(active) ?? ''} ${line.trim()}`);
      } else {
        const nested = line.trim();
        if (nested.startsWith('- ')) {
          validateFlow(nested.slice(2).trim());
        } else {
          fieldLine(nested, new Map());
        }
      }
      continue;
    }
    const parsed = fieldLine(line, fields);
    active = parsed.block ? parsed.key : undefined;
    fields.set(parsed.key, parsed.block ? '' : parsed.value);
  }
  const name = fields.get('name') ?? '';
  const description = fields.get('description') ?? '';
  if (
    !/^[a-z0-9][a-z0-9-]{0,63}$/u.test(name) ||
    !description.trim() ||
    /^(?:null|true|false|~|\d+)$/u.test(description)
  ) {
    return invalid();
  }
  return { name, description };
}
export async function validateHubPackage(root: string) {
  const listing = await listResourceFiles(root, 2000);
  let total = 0;
  if (listing.truncated || listing.links || listing.files.length > 2000) {
    return invalid();
  }
  for (const file of listing.files) {
    total += file.bytes;
    if (
      !EXTENSIONS.has(path.extname(file.path).toLowerCase()) ||
      file.path.split('/').some((part) => part.startsWith('.')) ||
      file.bytes > 16 * 1024 * 1024 ||
      total > 64 * 1024 * 1024
    ) {
      return invalid();
    }
  }
  const main = listing.files.find((one) => one.path.toLowerCase() === 'skill.md');
  if (!main) {
    return invalid();
  }
  const bytes = await readResourceBytes(root, main.path);
  if (bytes === null) {
    return invalid();
  }
  const body = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return { ...skillFrontmatter(body), body, main: main.path, files: listing.files };
}
