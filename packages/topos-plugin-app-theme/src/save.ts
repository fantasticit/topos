/**
 * `theme_save`：新建一套主题并存起来。**存下来不等于用上。**
 *
 * ## 壁纸这一条是本轮真正变了的地方
 *
 * 从前这件工具收不到壁纸——`checkThemeDraft` 硬写 `hero: null`，理由是「那是几 MB
 * 的图，它编不出来」。本仓现在有 `image_generate`，前半句不成立了。
 *
 * 但正解**不是**放开 data URL：那份 base64 会原样进会话日志（「模型可见即已记录」），
 * 一次换肤把整个上下文烧掉。正解是收一条**引用**——模型画图 → 产物落在工作区里 →
 * 主题引用那个落点，取字节的那一手由组合根交进来（`HeroSource`）。
 *
 * **取不到就整份不落盘**：半份主题比没有主题坏，它会出现在选择器里，点下去是一套
 * 没有壁纸的配色，而用户不知道自己看到的不是他存的那一份。
 */
import type { Tool, ToolContext, ToolResult } from '@topos/core';
import { guardWriteMode } from '@topos/core/tool-guard';

import { checkThemeDraft } from './check.js';
import {
  MAX_RADIUS,
  RADIUS_KEYS,
  SAFE_AREAS,
  TONE_KEYS,
  TYPE_SCALE_MAX,
  TYPE_SCALE_MIN,
} from './schema.js';
import {
  THEME_APPLY_TOOL_NAME,
  THEME_LIST_TOOL_NAME,
  THEME_SAVE_TOOL_NAME,
  type AppThemeConfig,
} from './config.js';
import { readUserSkin, writeUserSkin, type StoredSkin } from './store.js';
import { failure } from './tools.js';

/*
 * ## 这份 schema 是本包**每一轮都要发一遍**的东西，所以它按字数管
 *
 * 工具定义与系统提示词一样进每一次模型请求。这一件曾经是全仓最大的一个工具定义
 * （1,650 字符，其中 1,478 在 schema 上），比当时最大的那节提示词还大。裁的判据
 * 与提示词那边同一条：**留「怎么调」，撤「怎么审美」**——「辅色要与主色拉开色相」
 * 「语义色调不做大面积底色」这类是设计建议，模型少读一句不会把参数填错。
 *
 * 另外撤掉的一句是 `hero` 上的「比如 `image_generate` 刚写出来的那个落点」：
 * **它点名了另一个插件的工具**，而生图与外观是两个互不相干的开关。没配生图的机器上
 * 那句话教的是一件手上没有的工具，而模型会反复重试直到把步数耗光（本仓实测过）。
 */
const COLOR_SCHEMA = {
  type: 'object',
  description: '色值都写成 #RRGGBB。accent / secondary / surface / text 必填，accentAlt 可选。',
  properties: {
    /*
     * **这两句必须照落点写，不能照直觉写。** 按钮与链接吃的是 `brand`，而 `brand` 取的是
     * `accentAlt ?? accent`——也就是说给了第二强调色之后，`accent` 在界面上只剩一条
     * `inset 2px` 描边，外加 automation 插件面上一处边框色。选中态两个都不归——本仓自己的行走 `--active-bg`，
     * antd 的 `controlItemBgActive` / `optionSelectedBg` 走 `fill`，
     * `Menu` 与 `Segmented` 的 `itemSelectedBg` 走 `muted`。
     *
     * 初稿这里写的是「accent：按钮与选中态」「accentAlt：链接与主操作」，两句都不对。
     * 照那个描述，模型把 accent 设成橙、accentAlt 设成蓝，会得到一整屏蓝，
     * 而没有任何一处说得出为什么。独立评审点出来的。
     */
    accent: { type: 'string', description: '主色。不给 accentAlt 时，按钮与链接也用它。' },
    accentAlt: {
      type: 'string',
      description: '第二强调色：给了它，按钮与链接就用它；不给则退回主色。',
    },
    secondary: { type: 'string', description: '辅色：次级强调。' },
    /*
     * **只有这一格说得出「还可以带透明度」**：面板底下是壁纸，别的通道底下没有东西
     * 可透。说清写法（两种都收）与后果（门槛按合成之后那层底算），否则模型会先试一次
     * `rgba()` 被拒，再把四个色值挨个换一遍——那是四轮白跑的请求。
     */
    surface: {
      type: 'string',
      description:
        '卡片与面板的底色。有壁纸时可以带透明度让壁纸透出来，写成 #RRGGBBAA 或 rgba(r, g, b, a)；' +
        '此时对比度按面板合成到界面兜底色之后的那层底算，不按壁纸算。',
    },
    text: { type: 'string', description: '正文色。与 surface 对比度不足 4.5:1 会被拒。' },
  },
  required: ['accent', 'secondary', 'surface', 'text'],
} as const;

const SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', description: '主题标识：小写字母、数字与连字符，如 ocean-night。' },
    name: { type: 'string', description: '给人看的名字，显示在主题选择器里。' },
    appearance: { type: 'string', description: 'light 或 dark。' },
    colors: COLOR_SCHEMA,
    fonts: {
      type: 'object',
      description: 'CSS font-family 的写法（逗号分隔的后备链），不要写分号或 url()。',
      properties: {
        sans: { type: 'string', description: '正文，如 Inter, system-ui, sans-serif。' },
        mono: { type: 'string', description: '代码与路径那一档，如 IBM Plex Mono, monospace。' },
      },
    },
    typeScale: {
      type: 'number',
      description:
        `字号倍率，${String(TYPE_SCALE_MIN)} 到 ${String(TYPE_SCALE_MAX)}，**乘在用户自己调过的字号上**，` +
        '不是字号本身。不给即不动用户那一档。',
    },
    radius: {
      type: 'object',
      description: `圆角，整数像素 0 到 ${String(MAX_RADIUS)}。档位：${RADIUS_KEYS.join(' / ')}。`,
    },
    tones: {
      type: 'object',
      description: `语义色调，每个 #RRGGBB。档位：${TONE_KEYS.join(' / ')}。`,
    },
    hero: {
      type: 'string',
      description:
        '壁纸：工作区内那张图的路径。**不要塞 data URL 或 base64**——那会原样进会话日志。',
    },
    /*
     * **不说的话模型不知道有这几个字段**，而一个模型看不见的字段与没有这个字段是
     * 同一件事。留「怎么调」、撤「怎么审美」这条裁字判据照旧：说清两个轴的量纲、
     * 缺省是什么、`left` 让的是哪一条，不讲「好构图应该把主体放在三分线上」。
     */
    heroComposition: {
      type: 'object',
      description:
        '壁纸构图与叠加，只在给了 hero 时有意义。focusX / focusY 是主体在这张图上的位置（0 到 1，' +
        '不给即正中，也就是今天的行为）：窗口被拉窄时先裁的是离焦点远的那一边。' +
        `safeArea 写 ${SAFE_AREAS.join(' 或 ')}，left 把焦点让到侧栏右边那一块里。` +
        'maskColor（#RRGGBB，不带透明度）与 maskOpacity（0 到 1）是压在壁纸上那一层：' +
        '浅色图配深色遮罩，深色图配浅色遮罩，压得越实壁纸越淡、正文越清晰。' +
        'panelOpacity（0 到 1）是工作区里的面板压得多实，越大壁纸透出得越少。' +
        /*
         * **这几个数必须与 `wallpaper-overlay.ts` 的 `DEFAULT_OVERLAY` 逐一对得上。**
         * 面板那格从前抄的是 `tokens.css` 里那段论证（52%），而真值是 40%——
         * 论证当初算的是 52，值被用户推翻退回 40，论证没跟着退。
         * **这是给模型读的 schema**：写错一个数，模型省略该格时拿到的是另一个数。
         */
        '这三格不给即用界面自带的那一档（遮罩浅色主题白 46% / 深色主题黑 52%，面板 40%）。',
    },
  },
  required: ['id', 'name', 'appearance', 'colors'],
} as const;

export function createSaveTool(config: AppThemeConfig): Tool {
  return {
    name: THEME_SAVE_TOOL_NAME,
    uiPresentation: { title: '新建主题', tone: 'indigo', icon: 'pen-line' },
    description:
      '新建一套桌面主题并存起来。**存下来不等于用上**——要生效得再调 theme_apply。' +
      '同名的主题已存在时本次调用失败：换一个标识，不要覆盖用户手里那一份。' +
      '除了四个色值，还可以给字体栈、圆角与语义色调；壁纸给的是一条工作区内的路径。',
    inputSchema: SCHEMA,
    execute: (input: unknown, context: ToolContext) => saveTheme(config, input, context),
  };
}

async function saveTheme(
  config: AppThemeConfig,
  input: unknown,
  context: ToolContext,
): Promise<ToolResult> {
  // **模式闸排在所有判定之前**：只读是这次运行的属性，与这份主题写得对不对无关。
  const forbidden = guardWriteMode(context.policy, THEME_SAVE_TOOL_NAME);
  if (forbidden !== undefined) {
    return forbidden;
  }
  const checked = checkThemeDraft(input);
  if (!checked.ok) {
    return failure(checked.problem);
  }
  /*
   * **不给模型覆盖既有主题的权力**（与 `skill_install` 的 `force: false` 同一条）：
   * 用户手调出来的那一份没有第二处留存，一次重名保存就把它抹了，盘上不留痕迹。
   */
  if (readUserSkin(config.home, checked.theme.id) !== undefined) {
    return failure(
      `已经有一套叫 ${checked.theme.id} 的主题了。换一个标识——覆盖别人的主题不是这个工具能做的事。`,
    );
  }
  const hero = await heroOf(config, checked.heroRef);
  if (hero.problem !== undefined) {
    return failure(hero.problem);
  }
  return land(config, { ...checked.theme, hero: hero.hero ?? null });
}

/** 落盘。写盘那一层还会再判一次（壁纸上限、四组字段），失败翻成一次工具拒绝。 */
function land(config: AppThemeConfig, theme: StoredSkin): ToolResult {
  try {
    writeUserSkin(config.home, theme);
  } catch (error) {
    return failure(`这份主题写不下去：${error instanceof Error ? error.message : String(error)}。`);
  }
  return {
    ok: true,
    output: `已存下主题 ${theme.id}。它还没有生效：要用上就调 ${THEME_APPLY_TOOL_NAME}。`,
  };
}

/**
 * 取壁纸。三种结局：没要壁纸、取到了、要不成。
 *
 * **必须是三态而不是「字符串或 null」**：取到手的是一段 data URL，那也是字符串——
 * 两者靠类型分不开的话，一句错误信息会被当成壁纸原样写进主题目录。
 *
 * **端口缺省是一次说得清的降级，不是崩**：这台机器上接不了壁纸时明说出来，
 * 而不是安静地存下一份没图的主题——那样模型会以为自己成功了。
 * 这与 `preview.seam` 那条纪律同源：缺省一个都不接，不接的结果是明确的降级。
 */
async function heroOf(
  config: AppThemeConfig,
  ref: string | undefined,
): Promise<{ readonly hero?: string; readonly problem?: string }> {
  if (ref === undefined) {
    return {};
  }
  if (config.hero === undefined) {
    return {
      problem:
        'hero 这一项在当前装配里没有取图的通道：这台机器上接不了壁纸。' +
        `把 hero 去掉再存一次，别的都不受影响（先调 ${THEME_LIST_TOOL_NAME} 看看现有主题有没有带图的）。`,
    };
  }
  let image;
  try {
    image = await config.hero(ref);
  } catch (error) {
    return {
      problem: `取 ${ref} 这张图时出错：${error instanceof Error ? error.message : String(error)}。整份主题都没有存下来。`,
    };
  }
  if (image === undefined) {
    return {
      problem: `读不到 ${ref} 这张图：确认它真的写出来了、且在工作区里。整份主题都没有存下来——半份主题会出现在选择器里，而它没有壁纸。`,
    };
  }
  return { hero: `data:${image.mediaType};base64,${Buffer.from(image.bytes).toString('base64')}` };
}
