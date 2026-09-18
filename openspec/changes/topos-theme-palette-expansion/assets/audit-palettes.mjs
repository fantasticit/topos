/**
 * 拿 50 份真实主题当测试向量，压一遍本仓的四色派生模型。
 *
 * 向量来源：DreamSkin 主题库的公开接口（`/v1/themes`，站点当时共 611 份，取默认排序
 * 前 50）。落在 `reference-palettes.json` 的只有做对照要用的事实字段——配色、构图、
 * 明暗。作者姓名、用户标识与包哈希没有收进来，它们与本 change 的判断无关。
 *
 * **派生公式是照抄的，不是 import 的**：那几行住在
 * `packages/topos-app/src/shared/theme/skin.ts` 的 `skinToChannels` 里，是 TS，
 * 而本脚本要能脱离构建单跑。照抄的代价是它会过期——**改了那边就要改这边**，
 * 否则本脚本给出的是一份对着旧公式的体检报告。
 *
 * 跑法：node audit-palettes.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const themes = JSON.parse(readFileSync(join(here, 'reference-palettes.json'), 'utf8'));

const HEX6 = /^#[0-9A-Fa-f]{6}$/;

/** 六位十六进制或 `rgba()` 都收，统一成 `[r, g, b, a]`。 */
function parse(value) {
  const rgba = /rgba?\(([^)]*)\)/.exec(value.trim());
  if (rgba) {
    const parts = rgba[1].split(',').map((part) => Number(part.trim()));
    return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
  }
  const int = Number.parseInt(value.trim().slice(1), 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255, 1];
}

/** 把半透明色合成到底色上，得到它在屏幕上实际呈现的那个颜色。 */
function over(front, back) {
  const alpha = front[3];
  return [0, 1, 2].map((i) => front[i] * alpha + back[i] * (1 - alpha));
}

function mix(left, right, amount) {
  return [0, 1, 2].map((i) => left[i] + (right[i] - left[i]) * amount);
}

function relativeLuminance(rgb) {
  const channel = (byte) => {
    const ratio = byte / 255;
    return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

function contrastRatio(left, right) {
  const one = relativeLuminance(left);
  const two = relativeLuminance(right);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

/**
 * 感知色差（Redmean 加权欧氏）。不是 CIEDE2000，**够用来排量级不够用来定阈值**：
 * 本 change 的结论全部建立在「中位差是 11 还是 41」这种量级区分上，没有一条依赖
 * 某个精确的阈值，所以不值得为它引一个色彩库。
 */
function distance(left, right) {
  const redMean = (left[0] + right[0]) / 2;
  const [dr, dg, db] = [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
  return Math.sqrt(
    (2 + redMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - redMean) / 256) * db * db,
  );
}

function saturation(rgb) {
  const [max, min] = [Math.max(...rgb.slice(0, 3)), Math.min(...rgb.slice(0, 3))];
  if (max === min) {
    return 0;
  }
  const light = (max + min) / 2 / 255;
  return light > 0.5 ? (max - min) / (510 - max - min) : (max - min) / (max + min);
}

/**
 * 照抄 `skin.ts::skinToChannels`。改了那边，这里要跟着改。
 *
 * **面板色带 alpha 时，派生通道吃的是合成之后那层底**，而兜底色自己仍由面板的原色派生
 * ——它是被合成上去的那个东西。alpha 满格时合成是恒等的，于是不透明主题一个通道都不动。
 */
function toposChannels({
  surface,
  surfaceAlpha = 1,
  accent,
  accentAlt,
  secondary,
  text,
  appearance,
}) {
  const background = mix(surface, [0, 0, 0], appearance === 'light' ? 0.06 : 0.22);
  const base = surfaceAlpha >= 1 ? surface : over([...surface, surfaceAlpha], background);
  return {
    background,
    card: base,
    muted: mix(base, secondary, 0.16),
    border: mix(base, text, 0.14),
    subtle: mix(base, text, 0.62),
    accent,
    brand: accentAlt ?? accent, // 不给第二强调色时退回主色，也就是改动之前的行为
  };
}

/** 把一份十色主题降到本仓收的那四个通道上。 */
function downcast(theme) {
  const colors = theme.colors;
  const background = parse(colors.background);
  const panel = parse(colors.panel);
  const line = parse(colors.line);
  return {
    /*
     * **面板色原样带下来，合成交给 `toposChannels`。** 从前这里先把面板压到作者声明的
     * `background` 上再交出去——那是本仓收不下 alpha 的年代的权宜。现在面板收得下
     * 透明度，而本仓的兜底色是**从面板派生的**（作者声明的那一条没有对应通道），
     * 所以合成的底跟着实现走，不跟着作者的清单走。
     */
    surface: panel.slice(0, 3),
    surfaceAlpha: panel[3],
    background: background.slice(0, 3),
    accent: parse(colors.accent).slice(0, 3),
    accentAlt: colors.accentAlt === undefined ? undefined : parse(colors.accentAlt).slice(0, 3),
    secondary: parse(colors.secondary).slice(0, 3),
    text: parse(colors.text).slice(0, 3),
    muted: parse(colors.muted).slice(0, 3),
    line:
      line[3] < 1
        ? over(line, panel[3] < 1 ? over(panel, background) : panel.slice(0, 3))
        : line.slice(0, 3),
    appearance: theme.appearance === 'auto' ? 'dark' : theme.appearance,
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

const rows = themes.map((theme) => {
  const cast = downcast(theme);
  return { theme, cast, channels: toposChannels(cast) };
});

const report = [];
const line = (text) => report.push(text);

line(`对照向量：${String(themes.length)} 份主题`);
line('');
line('一、本仓收不下的表达');
const alphaPanel = themes.filter((t) => !HEX6.test(t.colors.panel)).length;
const alphaLine = themes.filter((t) => !HEX6.test(t.colors.line)).length;
line(
  `  半透明 panel            ${String(alphaPanel)}/50   已收（#RRGGBBAA / rgba()），门槛按合成后算`,
);
line(`  半透明 line             ${String(alphaLine)}/50   本仓没有 line 这个通道，border 是派生的`);
line(
  `  appearance = auto       ${String(themes.filter((t) => t.appearance === 'auto').length)}/50   check.ts 只收 light|dark`,
);
line('');
line('二、缺失的通道，作者是不是真当独立颜色在用');
for (const [name, pick, against] of [
  ['accentAlt vs accent', (t) => t.colors.accentAlt, (r) => r.cast.accent],
  ['highlight vs accent', (t) => t.colors.highlight, (r) => r.cast.accent],
  ['panelAlt  vs panel ', (t) => t.colors.panelAlt, (r) => r.cast.surface],
]) {
  const gaps = rows.map((r) => distance(parse(pick(r.theme)).slice(0, 3), against(r)));
  const distinct = gaps.filter((gap) => gap > 25).length;
  line(
    `  ${name}   中位距离 ${median(gaps).toFixed(1).padStart(6)}   肉眼可分 ${String(distinct)}/50`,
  );
}
line('');
line('三、派生公式对不对得上作者手定的值');
for (const [name, derived, authored] of [
  ['background = mix(surface, 黑, 6%/22%)', (r) => r.channels.background, (r) => r.cast.background],
  ['border     = mix(surface, text, 14%)  ', (r) => r.channels.border, (r) => r.cast.line],
  ['subtle     = mix(surface, text, 62%)  ', (r) => r.channels.subtle, (r) => r.cast.muted],
]) {
  const gaps = rows.map((r) => distance(derived(r), authored(r)));
  line(
    `  ${name}  中位差 ${median(gaps).toFixed(1).padStart(6)}   最大 ${Math.max(...gaps)
      .toFixed(1)
      .padStart(6)}`,
  );
}
const bluntlyWrong = rows.filter(
  (r) => relativeLuminance(r.cast.background) > relativeLuminance(r.cast.surface),
).length;
line(`  其中 background 混黑方向与作者相反的：${String(bluntlyWrong)}/50`);
line('');
line('四、border 还掺不掺得出一条彩色分割线');
const satGaps = rows.map((r) => saturation(r.channels.border) - saturation(r.cast.line));
line(
  `  派生边框明显更彩（饱和度高出 0.05 以上）：${String(satGaps.filter((gap) => gap > 0.05).length)}/50`,
);
line(
  `  饱和度差中位 ${satGaps.length ? median(satGaps).toFixed(3) : '-'}   最大 ${Math.max(...satGaps).toFixed(3)}`,
);
line(
  `  作者把 line 定成近中性（饱和度 < 0.15）的：${String(rows.filter((r) => saturation(r.cast.line) < 0.15).length)}/50`,
);
line('');
line('五、对比度门槛（MIN_TEXT_CONTRAST = 4.5）拦下几个');
/* 判据：把面板按它自己的 alpha 合成到派生兜底色上，再拿合成结果去比。 */
const ratios = rows.map((r) => contrastRatio(r.cast.text, r.channels.card));
line(`  低于 4.5:1 的：${String(ratios.filter((ratio) => ratio < 4.5).length)}/50`);
line(`  中位 ${median(ratios).toFixed(2)}:1   最低 ${Math.min(...ratios).toFixed(2)}:1`);
/*
 * **把 alpha 一路推到 0 的最坏情况。** 本仓的兜底色由面板混黑得到，所以它与面板永远
 * 是同一个明暗极性——推到 0 最多把面板压暗 6%（亮）或 22%（暗）。这一行答的是
 * 「新判据在现有向量集上拦不拦得下东西」。
 */
const worst = rows.map((r) =>
  contrastRatio(r.cast.text, over([...r.cast.surface, 0], r.channels.background)),
);
line(
  `  把 alpha 推到 0 之后低于 4.5:1 的：${String(worst.filter((ratio) => ratio < 4.5).length)}/50`,
);
line(`  最坏那一份 ${Math.min(...worst).toFixed(2)}:1`);
line('');
line('六、壁纸构图，本仓一个字段都没有');
const art = themes.map((t) => t.art);
line(
  `  焦点不在正中     ${String(art.filter((a) => a.focusX !== 0.5 || a.focusY !== 0.5).length)}/50`,
);
line(`  safeArea = left  ${String(art.filter((a) => a.safeArea === 'left').length)}/50`);
line(
  `  taskMode 分布    ${JSON.stringify(art.reduce((acc, a) => ({ ...acc, [a.taskMode]: (acc[a.taskMode] ?? 0) + 1 }), {}))}`,
);

process.stdout.write(`${report.join('\n')}\n`);
