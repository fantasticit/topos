import path from 'node:path';
import { describeAsset } from '@topos/core';
import { findSkillFile, SKILL_FILE_NAME } from './source.js';
import { readResourceBytes } from './document-files.js';

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/u;
const MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};
function unquote(value: string): string {
  return value.replace(/^(["'])([\s\S]*)\1$/u, '$2').trim();
}
function paragraphOf(body: string): string | undefined {
  return body
    .replace(FRONTMATTER, '')
    .replace(/^#{1,6}[^\n]*(?:\n|$)/gmu, '')
    .split(/\r?\n\s*\r?\n/u)
    .map((block) => block.trim())
    .find((block) => block !== '' && !/^(?:#|```|~~~|<!--|\||[-*] )/u.test(block))
    ?.replace(/\s+/gu, ' ')
    .slice(0, 400);
}
async function iconOf(root: string, header: string): Promise<string | undefined> {
  let declared = header.match(/^(?:icon|avatar):\s*(.+)$/mu)?.[1];
  for (const file of ['skill.json', '_skillhub_meta.json']) {
    try {
      const bytes = await readResourceBytes(root, file, 64 * 1024);
      const metadata = bytes === null ? {} : JSON.parse(bytes.toString('utf8'));
      declared ??= typeof metadata.avatar === 'string' ? metadata.avatar : metadata.icon;
    } catch {
      // 可选图像声明损坏时使用分类或名称图标。
    }
  }
  const candidates =
    typeof declared === 'string'
      ? [unquote(declared)]
      : Object.keys(MEDIA_TYPES).map((extension) => `_icon${extension}`);
  for (const file of candidates) {
    const media = MEDIA_TYPES[path.extname(file).toLowerCase()];
    if (media === undefined) {
      continue;
    }
    try {
      const bytes = await readResourceBytes(root, file, 256 * 1024);
      if (bytes?.length) {
        return `data:${media};base64,${bytes.toString('base64')}`;
      }
    } catch {
      // 沿用资源读取的路径和符号链接限制，缺图不影响技能可用性。
    }
  }
  return undefined;
}
/** 展示摘要只读当前技能的有界文件，不用旧目录描述覆盖已编辑的正文。 */
export async function localSkillSummary(root: string) {
  const file = await findSkillFile(root, SKILL_FILE_NAME);
  const bytes = file === null ? null : await readResourceBytes(root, path.basename(file));
  const body = bytes?.toString('utf8') ?? '';
  const declared = describeAsset(body);
  const description = declared === undefined ? paragraphOf(body) : unquote(declared);
  const icon = await iconOf(root, FRONTMATTER.exec(body)?.[1] ?? '');
  return {
    ...(description ? { description } : {}),
    ...(icon === undefined ? {} : { icon }),
  };
}
