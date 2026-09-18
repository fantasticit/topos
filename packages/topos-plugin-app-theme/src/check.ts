/**
 * 模型写出来的主题**先过这一关，再谈落盘**。
 *
 * ## 为什么单独一层，而不是复用 `store.ts` 里那个校验
 *
 * 那一个是**写盘前的最后一道守卫**，服务的是客户端——客户端发来的东西已经过了一遍
 * 界面，它只需要知道「合不合法」，抛一句就够了。这一层服务的是模型：拒绝要说清
 * **是哪一项**不对，否则它只会把四个色值挨个换一遍再试，每一次都是一轮白跑的请求，
 * 而用户看到的是 agent 卡在原地反复保存。
 *
 * 两层都留着：本层过了之后仍然走 `writeUserSkin`，写盘的规矩只有一份实现。
 * 而**判定只有一份**（结构在 `schema.ts`、颜色在 `color.ts`），两层各自决定怎么把它
 * 交出去——这一层返回一句话，那一层抛。必填那四个色值此前是个例外：两边各有一条
 * `HEX`。面板色放开透明度时把它收上来了，因为漏改一处的现象不是报错，是「界面存
 * 得进、模型存不进」，而两条路都不会红。
 *
 * ## 为什么要算对比度
 *
 * 结构合法不代表能用。四个色值都是正经十六进制、明暗也填对了，白底配上近白的文字
 * 照样是**一片空白**——而它一旦生效，用户连「改回去」的入口都点不到：设置面板自己
 * 也用同一套色板画。这条门槛是本层存在的全部理由，别的都是顺手。
 *
 * ## 壁纸这一条今天变了
 *
 * 从前这里硬写 `hero: null`，注释理由是「那是几 MB 的图，它编不出来，也不该由它凭空
 * 拼一个 data URL」。**前半句今天不成立了**——本仓有 `image_generate`，模型画得出图。
 * 后半句仍然成立，而且更硬：让模型往工具入参里塞几 MB 的 base64，那份 base64 会**原样
 * 进会话日志**（「模型可见即已记录」），一次换肤把整个上下文烧掉。
 *
 * 所以正解不是放开 data URL，是**收一条引用**：模型画图 → 产物落在工作区里 → 主题
 * 引用那个落点。取字节的那一手由组合根交进来（`tools.ts` 的 `hero` 端口），本层只
 * 负责把引用从草稿里择出来，并且把「你不该自己拼 data URL」这句话说清楚。
 */
import { compositeOver, contrastRatio, rgbaOf } from './color.js';
import { paletteProblem, pickPalette, pickThemeExtras, themeExtrasProblem } from './schema.js';
import type { StoredSkin } from './store.js';

/*
 * **对比度这件事的入口仍然在本层。** 算法搬去了 `color.ts`（那里还住着解析与合成，
 * 三件是一件事），但「拿谁跟谁比、比多少算过」是本层的判断，所以调用方照旧从这里拿。
 */
export { contrastRatio } from './color.js';

/** 与 `store.ts` 同一条：主题标识要当目录名用。 */
const THEME_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * 文字与底色的最低对比度：**WCAG AA 正文档（4.5:1）**。
 *
 * 不取更松的 3:1（那一档是给大字号与图形控件的）：这里守的是转录正文，
 * 一整屏都是它。取一个「看着还行」的经验值也不行——门槛要说得出出处，
 * 否则下一次有人嫌它烦就把它调松了。
 */
export const MIN_TEXT_CONTRAST = 4.5;

/** 一条壁纸引用的长度上限。它是一个工作区内的路径，不是一段内容。 */
const MAX_HERO_REF = 512;

export type ThemeCheck =
  | {
      readonly ok: true;
      readonly theme: StoredSkin;
      /**
       * 模型点名的那张图。**与 `theme.hero` 分开是必需的**：这一刻图还没取到手，
       * 而 `theme` 是一份随时可以落盘的清单。合成一个字段的话，取图失败时落下去的
       * 会是一份 `hero` 指向不存在的东西的主题，而界面上只是「壁纸没出来」。
       */
      readonly heroRef?: string | undefined;
    }
  | { readonly ok: false; readonly problem: string };

function fieldOf(input: unknown, name: string): unknown {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  return (input as Record<string, unknown>)[name];
}

/**
 * 整份色板。判定只有 `schema.ts` 那一份，这一层**返回**而不是抛：模型收到的必须是
 * 「哪一项不对」，否则它只会把四个色值挨个换一遍再试，每一次都是一轮白跑的请求。
 */
function colorsOf(value: unknown): {
  readonly colors?: StoredSkin['colors'];
  readonly problem?: string;
} {
  const problem = paletteProblem(value);
  return problem === undefined ? { colors: pickPalette(value) } : { problem };
}

/**
 * 壁纸那一项。**返回三态**：没给、给了一条引用、给的东西不能收。
 */
function heroRefOf(value: unknown): { readonly ref?: string; readonly problem?: string } {
  if (value === undefined || value === null || value === '') {
    return {};
  }
  if (typeof value !== 'string') {
    return { problem: 'hero 要么不给，要么是一条指向工作区内那张图的路径。' };
  }
  if (value.startsWith('data:')) {
    return {
      problem:
        'hero 不收 data URL：那几 MB 的 base64 会原样进会话日志，一次换肤就把上下文烧掉。' +
        '先用 image_generate 画一张（或让用户指一个已有的文件），再把那个路径填进 hero。',
    };
  }
  if (value.length > MAX_HERO_REF) {
    return { problem: `hero 超过 ${String(MAX_HERO_REF)} 个字符：它是一个路径，不是一段内容。` };
  }
  return { ref: value };
}

/**
 * 一份草稿能不能落盘。
 *
 * **返回而不是抛**：这是模型给的输入，拒绝是一个结果，不是一个异常
 * （`tools/types.ts` 顶上那条第 1 款）。
 */
export function checkThemeDraft(input: unknown): ThemeCheck {
  const id = fieldOf(input, 'id');
  if (typeof id !== 'string' || !THEME_ID.test(id)) {
    return {
      ok: false,
      problem: `id 只能是小写字母、数字与连字符（如 ocean-night）：它要当目录名用。收到 ${String(id)}。`,
    };
  }
  const name = fieldOf(input, 'name');
  if (typeof name !== 'string' || name.trim() === '') {
    return { ok: false, problem: 'name 不能为空：主题选择器里会显示它，空的就是一条无名的行。' };
  }
  const appearance = fieldOf(input, 'appearance');
  if (appearance !== 'light' && appearance !== 'dark') {
    return { ok: false, problem: `appearance 只能是 light 或 dark，收到 ${String(appearance)}。` };
  }
  const palette = colorsOf(fieldOf(input, 'colors'));
  if (palette.colors === undefined) {
    return { ok: false, problem: palette.problem as string };
  }
  const rest = restProblemOf(input, palette.colors, appearance);
  if (rest !== undefined) {
    return { ok: false, problem: rest };
  }
  const hero = heroRefOf(fieldOf(input, 'hero'));
  return {
    ok: true,
    theme: {
      schemaVersion: 1,
      id,
      name: name.trim(),
      origin: 'user',
      appearance,
      // 清单里的 `hero` 到这一刻必然是空的：图还没取到手（见文件头）。
      hero: null,
      colors: palette.colors,
      ...pickThemeExtras(input),
    },
    ...(hero.ref === undefined ? {} : { heroRef: hero.ref }),
  };
}

/** 对比度与四组新字段。抽出来是行数逼的，但顺序有意义：先答「能不能看」。 */
function restProblemOf(
  input: unknown,
  colors: StoredSkin['colors'],
  appearance: 'light' | 'dark',
): string | undefined {
  const under = compositeOver(colors.surface, backdropOf(colors.surface, appearance));
  const ratio = contrastRatio(colors.text, under);
  if (ratio < MIN_TEXT_CONTRAST) {
    return contrastProblem(ratio, colors.surface, under);
  }
  const extras = themeExtrasProblem(input);
  if (extras !== undefined) {
    return extras;
  }
  return heroRefOf(fieldOf(input, 'hero')).problem;
}

/**
 * **面板之下那层兜底色。** 照抄界面那一侧的派生公式
 * （`packages/topos-app/src/shared/theme/skin.ts` 的 `skinToChannels`：
 * `mix(surface, 黑, 亮 6% / 暗 22%)`）——**改了那边要改这里**，否则这道门槛算的是
 * 一层界面上并不存在的底色。
 *
 * 照抄而不是 import：界面包跑在 webview 里，与本包之间只有一条 JSON-RPC，
 * 而 ESLint 明令禁止让它依赖一个 Node 包。
 *
 * **壁纸不参与**：它是一张任意的图，算不出一个数来，而要求主题作者为任意壁纸保证
 * 对比度是做不到的事。
 *
 * **按兜底色算是一个双向都可能偏的近似，不是最坏情况。** 壁纸比兜底**亮**时它偏严
 * （真实底色更亮，门槛比实际更严）；比兜底**暗**时它偏松，而偏松那一半是实测出来的：
 * 用例里那份构造主题（面板 `#F5F0EAD1`、正文 `#7A6257`、声明 `dark`）按兜底算得
 * 4.56:1 判过，配一张近黑壁纸时真实对比度只有 3.29:1。
 *
 * 要让这道门槛真正守住那个形状，只有一条路——让主题**显式声明**一条兜底色，
 * 那是新通道、新裁决。在那之前，别把这里的判过当作「任何壁纸下都可读」。
 */
function backdropOf(surface: string, appearance: 'light' | 'dark'): string {
  const [red, green, blue] = rgbaOf(surface);
  const keep = appearance === 'light' ? 1 - 0.06 : 1 - 0.22;
  const byte = (value: number): string =>
    Math.round(value * keep)
      .toString(16)
      .padStart(2, '0');
  return `#${byte(red)}${byte(green)}${byte(blue)}`.toUpperCase();
}

/**
 * 拒绝理由按三段式给：发生了什么 · 为什么 · 下一步。
 *
 * 半透明那一档要**多说一句「不是壁纸」**：不说的话，作者看到「对比度不够」第一反应
 * 是去换一张壁纸，而换多少张都不会让这个数动一下。
 */
function contrastProblem(ratio: number, surface: string, under: string): string {
  const frosted = rgbaOf(surface)[3] < 1;
  const why = frosted
    ? `面板是半透明的，算的是它合成到界面兜底色之后的那层底（${under}），不是壁纸——壁纸是一张任意的图，算不出一个数。把面板调实一档，或者把文字调深再试。`
    : '这样的主题一旦生效，用户连改回来的入口都看不见。把文字调深或把底色调浅再试。';
  return `colors.text 与 colors.surface 的对比度只有 ${ratio.toFixed(1)}:1，低于 ${String(MIN_TEXT_CONTRAST)}:1。${why}`;
}
