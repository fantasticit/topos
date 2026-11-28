import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SURFACE =
  /card|panel|tile|list|row|item|notice|empty|failure|failed|input|select|button|btn|segment|control|composer|bubble|suggestion|textarea|field|search|track/i;
const CONTENT =
  /avatar|icon|badge|mark(?!ed)|thumb|handle|skeleton|preview|swatch|progress|cacheTrack|laneTrack|rowStatus|rowMissing|stateSwitch|mode-bubble|mode-input|topicTag|\.kind\b|data-diff-|data-phase|\b(?:pre|code)\b/i;
const STABLE = /dialog|modal|popover|tooltip|dropdown|lightbox|ant-btn-primary/i;
const BACKGROUND =
  /^(?:transparent|none|inherit|initial|unset|var\(--surface-(?:card|card-hover|control|input|row-hover|row-selected|overlay)\))$/;

/** 卡片和控件只能消费公开表面角色，不能自行生成 tint 或采样背景。 */
export function opaqueCardBackgrounds(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const findings = [];
  for (const rule of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = rule[1].trim();
    for (const override of rule[2].matchAll(
      /(--surface-(?:card|control|row-hover|row-selected|border))\s*:\s*([^;{}]+)/g,
    )) {
      findings.push({ selector, value: `${override[1]}: ${override[2]}` });
    }
    if (!SURFACE.test(selector) || CONTENT.test(selector) || STABLE.test(selector)) {
      continue;
    }
    for (const declaration of rule[2].matchAll(
      /(?:^|;)\s*((?:-webkit-)?backdrop-filter|background(?:-color)?)\s*:\s*([^;{}]+)/g,
    )) {
      const property = declaration[1];
      const value = declaration[2].trim().replace(/\s*!important$/, '');
      const ornament = /::before|::after/.test(selector) && !/composer/i.test(selector);
      if (
        property.includes('backdrop-filter')
          ? value !== 'none'
          : !ornament && !BACKGROUND.test(value)
      ) {
        findings.push({ selector, value });
      }
    }
  }
  return findings;
}

/** 分隔线和控件边框必须通过专用角色，不借用文字颜色。 */
export function unmanagedSurfaceBorders(css) {
  const findings = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const rule of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const declaration of rule[2].matchAll(/(?:^|;)\s*border[\w-]*\s*:\s*([^;{}]+)/g)) {
      if (
        /currentColor|var\(--(?:foreground|surface-foreground|text-primary)\)/i.test(declaration[1])
      ) {
        findings.push({ selector: rule[1].trim(), value: declaration[1].trim() });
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
    if (platform || entry.name.startsWith('topos-plugin-')) {
      files.push(...(await cssFiles(dir)));
    }
  }
  const findings = [];
  for (const file of files.filter(
    (one) => !one.includes('/shared/theme/') && !one.includes('/illustrated/'),
  )) {
    const css = await readFile(file, 'utf8');
    for (const result of [...opaqueCardBackgrounds(css), ...unmanagedSurfaceBorders(css)]) {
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
