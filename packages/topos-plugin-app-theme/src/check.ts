/**
 * 模型写出来的主题**先过这一关，再谈落盘**。
 *
 * ## 为什么单独一层，而不是复用 `store.ts` 里那个校验
 *
 * 那一个是**写盘前的最后一道守卫**，服务的是客户端——客户端发来的东西已经过了一遍
 * 界面，它只需要知道「合不合法」，抛一句 `invalid hex` 就够了。这一层服务的是模型：
 * 拒绝要说清**是哪一项**不对，否则它只会把四个色值挨个换一遍再试，每一次都是一轮
 * 白跑的请求，而用户看到的是 agent 卡在原地反复保存。
 *
 * 两层都留着：本层过了之后仍然走 `writeUserSkin`，写盘的规矩只有一份实现。
 * 而**判定只有一份**（`schema.ts`），两层各自决定怎么把它交出去。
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
import type { StoredSkin } from './store.js';
import {
  REQUIRED_CHANNELS,
  paletteExtrasProblem,
  pickPaletteExtras,
  pickThemeExtras,
  themeExtrasProblem,
} from './schema.js';

/** 与 `store.ts` 同一条：主题标识要当目录名用。 */
const THEME_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX = /^#[0-9A-Fa-f]{6}$/;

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
 * 四个色值。**一次只报第一个坏的**：一口气报四条，模型多半只改第一条然后重试，
 * 而剩下三条会在下一轮原样回来——分不清「改了没生效」与「还有别的没改」。
 */
function colorsOf(value: unknown): {
  readonly colors?: StoredSkin['colors'];
  readonly problem?: string;
} {
  const palette: Record<string, string> = {};
  for (const channel of REQUIRED_CHANNELS) {
    const raw = fieldOf(value, channel);
    if (typeof raw !== 'string' || raw.trim() === '') {
      return {
        problem: `colors.${channel} 缺失：四个通道（accent / secondary / surface / text）都要给。`,
      };
    }
    if (!HEX.test(raw.trim())) {
      return {
        problem: `colors.${channel} 不是六位十六进制颜色（收到 ${raw.trim()}），要写成 #RRGGBB。`,
      };
    }
    palette[channel] = raw.trim().toUpperCase();
  }
  /*
   * 可选通道走同一份判定（`schema.ts`），只是这一层**返回**而不是抛：模型收到的
   * 必须是「哪一项不对」，否则它只会把四个色值挨个换一遍再试。
   */
  const channels = paletteExtrasProblem(value);
  if (channels !== undefined) {
    return { problem: channels };
  }
  return {
    colors: {
      accent: palette.accent as string,
      secondary: palette.secondary as string,
      surface: palette.surface as string,
      text: palette.text as string,
      ...pickPaletteExtras(value),
    },
  };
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
  const rest = restProblemOf(input, palette.colors);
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
function restProblemOf(input: unknown, colors: StoredSkin['colors']): string | undefined {
  const ratio = contrastRatio(colors.text, colors.surface);
  if (ratio < MIN_TEXT_CONTRAST) {
    return (
      `colors.text 与 colors.surface 的对比度只有 ${ratio.toFixed(1)}:1，` +
      `低于 ${String(MIN_TEXT_CONTRAST)}:1。这样的主题一旦生效，用户连改回来的入口都看不见——` +
      '把文字调深或把底色调浅再试。'
    );
  }
  const extras = themeExtrasProblem(input);
  if (extras !== undefined) {
    return extras;
  }
  return heroRefOf(fieldOf(input, 'hero')).problem;
}

/**
 * 两个颜色的对比度（WCAG 2.x 定义）。
 *
 * 与顺序无关——谁深谁浅由公式自己分辨，调用方不必先排序。
 */
export function contrastRatio(left: string, right: string): number {
  const one = relativeLuminance(left);
  const two = relativeLuminance(right);
  const light = Math.max(one, two);
  const dark = Math.min(one, two);
  return (light + 0.05) / (dark + 0.05);
}

function relativeLuminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const red = channelLuminance((value >> 16) & 255);
  const green = channelLuminance((value >> 8) & 255);
  const blue = channelLuminance(value & 255);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function channelLuminance(byte: number): number {
  const ratio = byte / 255;
  return ratio <= 0.03928 ? ratio / 12.92 : ((ratio + 0.055) / 1.055) ** 2.4;
}
