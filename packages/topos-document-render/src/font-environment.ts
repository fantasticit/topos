/** macOS LibreOffice 使用的字体目录与缓存身份同源，避免新增字体后继续读旧 PDF。 */
import { createHash } from 'node:crypto';
import { readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

export function macFontDirectories(homedir: string | undefined): readonly string[] {
  return [
    '/System/Library/Fonts',
    '/System/Library/Fonts/Supplemental',
    '/Library/Fonts',
    ...(homedir === undefined ? [] : [path.join(homedir, 'Library', 'Fonts')]),
  ];
}

function errorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : 'unknown';
}

async function entriesOf(dir: string, seen: Set<string>): Promise<readonly string[]> {
  let canonical: string;
  try {
    canonical = await realpath(dir);
  } catch (error) {
    return [`${dir}\0${errorCode(error)}`];
  }
  if (seen.has(canonical)) {
    return [`${dir}\0already-scanned`];
  }
  seen.add(canonical);
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    return [`${dir}\0${errorCode(error)}`];
  }
  entries.sort((left, right) => left.name.localeCompare(right.name));
  const details: string[] = [];
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    try {
      const info = await stat(file);
      if (info.isDirectory()) {
        details.push(...(await entriesOf(file, seen)));
      } else {
        details.push(
          `${file}\0${String(info.size)}\0${String(info.mtimeMs)}\0${String(info.ctimeMs)}`,
        );
      }
    } catch (error) {
      details.push(`${file}\0${errorCode(error)}`);
    }
  }
  return details;
}

export async function macFontEnvironmentSignature(homedir: string): Promise<string> {
  const seen = new Set<string>();
  const hash = createHash('sha256');
  for (const dir of macFontDirectories(homedir)) {
    for (const entry of await entriesOf(dir, seen)) {
      hash.update(entry).update('\n');
    }
  }
  return hash.digest('hex');
}
