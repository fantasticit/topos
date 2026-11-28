import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CARD =
  /(?:^|[.\s,#-])(?:[\w-]*(?:card|panel|tile|list|row|item|notice|empty|failure|failed)[\w-]*)\b/i;
const CONTENT = /avatar|icon|badge|mark|thumb|handle|skeleton|::before|::after|\b(?:pre|code)\b/i;
const STABLE = /dialog|modal|popover|tooltip|dropdown/i;
const LEGACY =
  /var\(--(?:surface-solid|settings-card-surface)\)|hsl\(var\(--(?:card|background|muted)\)\)/;

/** 检查卡片底板，图像内容、状态标记与浮层由各自语义角色管理。 */
export function opaqueCardBackgrounds(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const findings = [];
  for (const rule of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = rule[1].trim();
    if (!CARD.test(selector) || CONTENT.test(selector) || STABLE.test(selector)) {
      continue;
    }
    for (const declaration of rule[2].matchAll(/\bbackground(?:-color)?\s*:\s*([^;{}]+)/g)) {
      const value = declaration[1].trim();
      const literal =
        /^(?:#[\da-f]{3,8}\b|(?:rgba?|hsla?)\(|(?:black|white)\b)/i.test(value) &&
        !/\/\s*0?\.\d|transparent/.test(value) &&
        !/(?:rgba|hsla)\([^)]*,\s*0?\.\d+\s*\)/.test(value);
      if (LEGACY.test(value) || literal) {
        findings.push({ selector, value });
      }
    }
  }
  return findings;
}

async function cssFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(
    entries.map((entry) => {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return cssFiles(file);
      }
      return entry.name.endsWith('.css') ? [file] : [];
    }),
  );
  return nested.flat();
}

export async function scanSurfaceBackgrounds(
  root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
) {
  const packages = path.join(root, 'packages');
  const entries = await readdir(packages, { withFileTypes: true });
  const files = [];
  for (const entry of entries.filter((one) => one.isDirectory())) {
    const dir = path.join(packages, entry.name, 'src');
    const platform = ['topos-app', 'topos-ui'].includes(entry.name);
    files.push(...(await cssFiles(platform ? dir : path.join(dir, 'surface'))));
  }
  const findings = [];
  for (const file of files.filter((one) => !one.includes('/shared/theme/'))) {
    for (const result of opaqueCardBackgrounds(await readFile(file, 'utf8'))) {
      findings.push({ file: path.relative(root, file), ...result });
    }
  }
  return { files: files.length, findings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await scanSurfaceBackgrounds();
  for (const item of result.findings) {
    process.stdout.write(`${item.file} | ${item.selector} | ${item.value}\n`);
  }
  process.stdout.write(`表面审计：${result.files} 个CSS文件，${result.findings.length} 个违规\n`);
  process.exitCode = result.findings.length ? 1 : 0;
}
