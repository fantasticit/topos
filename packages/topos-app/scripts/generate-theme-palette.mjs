import { format, resolveConfig } from 'prettier';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const argument = (name, fallback) => {
  const index = args.indexOf(name);
  return index < 0 ? fallback : args[index + 1];
};
const source = argument('--source', resolve(root, 'theme-palette.json'));
const output = argument('--output', resolve(root, 'src/shared/theme/palette.generated.css'));
const check = args.includes('--check');

function fail(message) {
  throw new Error(message);
}

function resolveValue(raw, primitive, name) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    fail(`${name} 缺少值`);
  }
  const reference = /^\{primitive\.([a-zA-Z][a-zA-Z0-9]*)\}$/.exec(raw);
  if (raw.startsWith('{') && reference === null) {
    fail(`${name} 引用了未知类型`);
  }
  if (reference === null) {
    return raw;
  }
  const value = primitive[reference[1]];
  if (typeof value !== 'string') {
    fail(`${name} 引用了不存在的 primitive`);
  }
  return value;
}

function rgbOf(channel) {
  const match = /^([\d.]+) ([\d.]+)% ([\d.]+)%$/.exec(channel);
  if (match === null) {
    fail(`对比度检查不接受颜色 ${channel}`);
  }
  const h = Number(match[1]) / 60;
  const s = Number(match[2]) / 100;
  const l = Number(match[3]) / 100;
  if (h > 6 || s > 1 || l > 1) {
    fail(`颜色通道越界 ${channel}`);
  }
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = l - c / 2;
  const sectors = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ];
  const triplet = sectors[Math.floor(h) % sectors.length];
  return triplet.map((value) => value + m);
}

function luminance(channel) {
  const rgb = rgbOf(channel).map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}

function contrast(fg, bg) {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function generate(input) {
  if (JSON.stringify(input.modes) !== JSON.stringify(['light', 'dark'])) {
    fail('modes 必须是 light 和 dark');
  }
  const groups = ['semantic', 'component', 'roles'];
  const resolved = { light: {}, dark: {} };
  for (const group of groups) {
    for (const [token, pair] of Object.entries(input[group] ?? {})) {
      if (!/^[a-z][a-z0-9-]*$/.test(token) || pair === null || typeof pair !== 'object') {
        fail(`无效 token ${token}`);
      }
      for (const mode of input.modes) {
        resolved[mode][token] = resolveValue(pair[mode], input.primitive ?? {}, `${token}.${mode}`);
      }
    }
  }
  for (const [foreground, minimum] of [
    ['foreground', 7],
    ['subtle', 4.5],
  ]) {
    for (const background of ['background', 'card', 'muted']) {
      for (const mode of input.modes) {
        const fg = resolved[mode][foreground];
        const bg = resolved[mode][background];
        if (fg === undefined || bg === undefined || contrast(fg, bg) < minimum) {
          fail(`${mode} ${foreground}/${background} 对比度不足 ${String(minimum)}:1`);
        }
      }
    }
  }
  const block = (selector, values) =>
    `${selector} {\n${Object.entries(values)
      .map(([name, value]) => `  --${name}: ${value};`)
      .join('\n')}\n}`;
  return `/* 由 scripts/generate-theme-palette.mjs 生成；修改 theme-palette.json。 */\n${block(':root', resolved.light)}\n\n${block(":root[data-scheme='dark']", resolved.dark)}\n`;
}

function syncNativeBackground(input) {
  const target = resolve(root, '../topos-desktop/src-tauri/src/window_background.rs');
  const original = readFileSync(target, 'utf8');
  let result = original;
  for (const mode of input.modes) {
    const hex = `#${rgbOf(input.semantic.background[mode])
      .map((value) =>
        Math.round(value * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
      .toUpperCase()}`;
    const pattern = new RegExp(`(WINDOW_BACKGROUND_${mode.toUpperCase()}: &str = ")[^"\n]+(")`);
    if (!pattern.test(result)) {
      fail('原生窗口色常量缺失');
    }
    result = result.replace(pattern, `$1${hex}$2`);
  }
  if (check) {
    if (original !== result) {
      fail('原生窗口色与源表不一致');
    }
  } else {
    writeFileSync(target, result);
  }
}

try {
  const input = JSON.parse(readFileSync(source, 'utf8'));
  // 生成物按仓库格式规则落盘，与提交前的格式检查保持一致。
  const css = await format(generate(input), {
    ...(await resolveConfig(output)),
    filepath: output,
  });
  if (!args.includes('--output')) {
    syncNativeBackground(input);
    const target = resolve(root, '../topos-ui/src/shared/theme/palette.generated.ts');
    const value = await format(
      `/* 由 generate-theme-palette.mjs 生成；颜色事实维护于 theme-palette.json。 */\nexport const PALETTE = ${JSON.stringify({ semantic: input.semantic, roles: input.roles }, null, 2)} as const;\n`,
      { parser: 'typescript', singleQuote: true, printWidth: 96 },
    );
    if (check) {
      if (readFileSync(target, 'utf8') !== value) {
        fail('TypeScript 色板与源表不一致');
      }
    } else {
      writeFileSync(target, value);
    }
  }
  if (check) {
    if (readFileSync(output, 'utf8') !== css) {
      fail('生成物与 theme-palette.json 不一致');
    }
  } else {
    writeFileSync(output, css);
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
