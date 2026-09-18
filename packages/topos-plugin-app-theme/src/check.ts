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
 * ## 桌面那条 RPC 也吃本层，不只是模型
 *
 * `desktop.skin.save` 从前**够不到这一层**，它自己先挑后判，于是闭集外的键静默消失、
 * 对比度那道闸压根不在那条路上。收口在 {@link skinDraftProblem}——本层唯一对外的那份
 * 判定，宿主只负责调它并把那句中文转成一条 RPC 失败。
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

/**
 * 盘上同 id 的那一份主题，**懒取**。
 *
 * 是一个函数而不是一份现成的值：判定这一层不认识文件系统（它要能在没有盘的地方跑），
 * 而调用方也不该为每一次保存都白读一遍盘。由谁去读、读不读得到，都是调用方的事——
 * 不给即当作盘上没有，判定退回它今天的样子。见 {@link unchangedFrom}。
 */
export type StoredSkinLookup = () => StoredSkin | undefined;

function fieldOf(input: unknown, name: string): unknown {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  return (input as Record<string, unknown>)[name];
}

/**
 * 一份**还没落盘的主题**能不能收：标识、名字、明暗、整份色板、对比度，加上那几组
 * 可选字段。**返回一句点名的中文，不抛**。
 *
 * ## 它为什么是导出的
 *
 * 因为判定有**两个**调用方，而此前只有一个走得到它：
 *
 *  - 模型那条路（{@link checkThemeDraft}）——本层从头就服务它；
 *  - 桌面客户端那条 RPC（`desktop.skin.save` → 宿主的 `storedSkinOf`）——它从前是
 *    **先挑后判**：手工枚举必填四通道、`pickPaletteExtras`、`pickThemeExtras`，挑完
 *    才交给 `writeUserSkin` 去校验。于是闭集外的键在「挑」那一步就没了，`writeUserSkin`
 *    拿到的是一份干净清单：**保存成功，坏键静默消失**。对比度那道闸更彻底，它压根
 *    不在那条路上。
 *
 * 同一份坏输入在一条路上被点名拒绝、在另一条路上悄悄变成半份主题，而**两条路都不会
 * 红**——这正是本文件头上那条「判定只有一份」要防的东西，只是此前它只管住了半边。
 *
 * ## `hero` 不在这里，那是故意的
 *
 * 两条路对壁纸的规矩**必须不同**：模型不许塞 data URL（几 MB base64 原样进会话日志），
 * 而桌面客户端送的正是一段 data URL——用户传的图由 webview 读成 base64，除此之外它
 * 没有别的形态可送（webview 读不了磁盘上的图）。合进来等于让界面上「上传一张壁纸」
 * 百分之百失败。所以壁纸由各自那一层判，见 {@link heroRefOf} 与 `store.ts` 的
 * `heroBytesOf`。
 */
export function skinDraftProblem(input: unknown, stored?: StoredSkinLookup): string | undefined {
  const id = fieldOf(input, 'id');
  if (typeof id !== 'string' || !THEME_ID.test(id)) {
    return `id 只能是小写字母、数字与连字符（如 ocean-night）：它要当目录名用。收到 ${String(id)}。`;
  }
  const name = fieldOf(input, 'name');
  if (typeof name !== 'string' || name.trim() === '') {
    return 'name 不能为空：主题选择器里会显示它，空的就是一条无名的行。';
  }
  const appearance = fieldOf(input, 'appearance');
  if (appearance !== 'light' && appearance !== 'dark') {
    return `appearance 只能是 light 或 dark，收到 ${String(appearance)}。`;
  }
  const colors = fieldOf(input, 'colors');
  const palette = paletteProblem(colors);
  return palette ?? restProblemOf(input, pickPalette(colors), appearance, stored);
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
  const problem = skinDraftProblem(input);
  if (problem !== undefined) {
    return { ok: false, problem };
  }
  const hero = heroRefOf(fieldOf(input, 'hero'));
  if (hero.problem !== undefined) {
    return { ok: false, problem: hero.problem };
  }
  /*
   * **判定刚刚过了，所以这三项就是它说的那个样子。** 断言一次而不是把
   * `typeof` 再写一遍：写一遍就是第二份判定，而两份判定迟早给出两个答案——那正是
   * {@link skinDraftProblem} 存在的理由。
   */
  const row = input as {
    readonly id: string;
    readonly name: string;
    readonly appearance: 'light' | 'dark';
    readonly colors: unknown;
  };
  return {
    ok: true,
    theme: {
      schemaVersion: 1,
      id: row.id,
      name: row.name.trim(),
      origin: 'user',
      appearance: row.appearance,
      // 清单里的 `hero` 到这一刻必然是空的：图还没取到手（见文件头）。
      hero: null,
      colors: pickPalette(row.colors),
      ...pickThemeExtras(input),
    },
    ...(hero.ref === undefined ? {} : { heroRef: hero.ref }),
  };
}

/**
 * 对比度与那几组可选字段。抽出来是行数逼的，但顺序有意义：先答「能不能看」。
 *
 * **壁纸那一项从这里搬走了**：它是两条路唯一不共用的判定（见
 * {@link skinDraftProblem} 的第二节），留在这里会跟着共用判定一起走上桌面那条 RPC。
 */
function restProblemOf(
  input: unknown,
  colors: StoredSkin['colors'],
  appearance: 'light' | 'dark',
  stored?: StoredSkinLookup,
): string | undefined {
  const under = compositeOver(colors.surface, backdropOf(colors.surface, appearance));
  const ratio = contrastRatio(colors.text, under);
  if (ratio < MIN_TEXT_CONTRAST && !unchangedFrom(colors, appearance, stored)) {
    return contrastProblem(ratio, colors.surface, under);
  }
  return themeExtrasProblem(input);
}

/**
 * 这一次写入交出去的，是不是**盘上那一份原封不动的色板**。
 *
 * ## 为什么门槛要放它过去
 *
 * 读盘那条路刻意没有对比度门槛（`readUserSkin` 与 `writeUserSkin` 共用的结构校验里
 * 没有它，见 `control-skin-params.ts` 的第二条理由）：加上去的后果是用户用了半年的
 * 主题从选择器里凭空消失。于是盘上可以躺着一份过不了门槛的主题——用户在文件管理器
 * 里拷一份第三方主题进去就是一条现成的路。
 *
 * 那一份列得出来、却存不回去的话，坏掉的不是「这套主题存不下」这么一件事：界面推送
 * 外观是先存主题、后存字号明暗（`appearance-sync.ts` 的 `pushAppearance`），前一条抛了
 * 后一条根本不发。用户此刻改的是字号，那次改动一个字都不落盘，而报出来的错在讲对比度。
 *
 * 门槛守的是「**一套新色板进来**」，不是「这份主题此刻长什么样」。原样搬回去的那一份
 * 没有引入任何新东西，拦它换不来任何可读性——只换来一个坏掉的设置面板。
 *
 * ## 明暗也要一致，不只是色板
 *
 * 底色是按 `appearance` 派生的（见 {@link backdropOf}），同一份色板换一档明暗算出来
 * 就是另一个数——**但这只在面板半透明时成立**：不透明时合成是恒等的，兜底色根本不参与，
 * 同一份色板两档算出来逐位相同（实测 `#FFFFFF` / `#F8F8F8` 两档都是 1.06:1）。
 * 这一条仍然要留，因为半透明那半是真的；只比色板的话，「把亮档那份改声明成暗档」会被当成没变过而放行，
 * 而那确实是一套没人审过的新组合。
 */
/**
 * 对比度门槛读得到的那几格。**与 `contrastProblem` 的入参一一对应**——那里取的是
 * `colors.surface` 与 `colors.text`，多一格少一格两处一起改。
 */
const GATE_INPUT_CHANNELS = ['surface', 'text'] as const;

function unchangedFrom(
  colors: StoredSkin['colors'],
  appearance: 'light' | 'dark',
  stored?: StoredSkinLookup,
): boolean {
  /*
   * **取盘上那一份是懒的**：这个调用要读文件、还要把壁纸的字节读成 base64，而每一次
   * 外观推送（用户拖一下字号滑块就是一次）都会走到本层。所以只在门槛真的要开火时才
   * 付这份代价——**门槛不开火的那条路上它一次都不发生**。
   *
   * 反过来说：**豁免真正生效的那条路每次都读盘**（实测两次读、把 6 MiB 上限内的壁纸
   * 读成 base64，同步、在宿主的事件循环上，而外观推送没有节流）。也就是说这份代价
   * 落在「盘上躺着一份低对比度主题」的那批用户身上，量级是每次推送零点几毫秒。
   * 记在这里，免得下一个人以为懒回调等于不读盘。
   */
  const known = stored?.();
  if (known === undefined || known.appearance !== appearance) {
    return false;
  }
  /*
   * **判据就是门槛自己的输入：`surface` 与 `text`**（外加上面那道 `appearance`）。
   *
   * 别的通道改了不算「色板变了」，因为它们对这道门槛一个字都不贡献——`accent` /
   * `secondary` / `accentAlt` 改成什么，算出来的对比度逐位不变。把它们纳进比较表，
   * 唯一的效果是：用户做了一件与可读性毫无关系的事（比如挑了个新的第二强调色），
   * 却收到一句「对比度只有 1.1:1」。
   *
   * **这个放宽引入不了新的对比度状态**：凡是走豁免过的写入，它的 `surface` / `text` /
   * `appearance` 与盘上那份逐位相同，因此门槛算出来的也是同一个数——盘上那份当初
   * 怎么进来的，这次就还是那个状态，不会更差。
   *
   * 收窄过一次没收干净：上一版把可选通道摘了出去、必填四色还留着，于是同一个错位
   * 形状在 `accent` 与 `secondary` 上仍然成立。这里一次收到底。
   */
  return GATE_INPUT_CHANNELS.every((channel) => known.colors[channel] === colors[channel]);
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
