import { hexToChannel, isChannelHex, type SkinComposition } from './skin.js';
import { type ColorScheme } from './theme.js';

/**
 * **壁纸叠加**：压在壁纸上的遮罩，与工作区面板那层薄纱。
 *
 * ## 为什么这三格挂在皮肤上，而不是一格全局设置
 *
 * 用户原话：「也许你要考虑下不同的图片要不同颜色的 mask 和不透明度。」这句是对的，
 * 而且它直接决定了这几格该存在哪儿——一张浅色的雪景要深色遮罩，一张夜景要浅色遮罩，
 * 做成全局的话换一张壁纸就得重调一遍，而上一张调好的那一套没有任何地方记着。
 * 所以它们与焦点住在同一张表（`SkinComposition`）上：**那是这张图自己的合成参数**。
 *
 * ## 缺省不许动
 *
 * 遮罩亮档白 46%、暗档黑 52%，面板那层薄纱 52%——三个数都是按最坏情况（纯黑与纯白
 * 两端的壁纸）算出来的，判据写在 `wallpaper-surfaces.test.ts`。可调不等于可以把它们
 * 改松：没设过的用户看到的必须与今天逐位相同，`wallpaper-overlay.test.ts` 第一节
 * 拿样式表里那三条逐位对账。
 *
 * ## 为什么面板那一格只交百分比
 *
 * `--card` 存的通道串**自己可能带 alpha**（用户主题允许半透明面板），
 * `hsl(var(--card) / N%)` 会拼成 `hsl(H S% L% / A / N%)`——**整条声明作废且不报错**。
 * 带透明度一律 `color-mix`，而那条式子只写在 `tokens.css` 里一份；这一层交出去的是
 * 一个百分比，拼式子的活不在这儿做第二遍。
 */
export interface WallpaperOverlay {
  /** 遮罩颜色，`#RRGGBB`。浓度另有一格，这里不带透明度。 */
  readonly maskColor: string;
  /** 遮罩压得多实，0 到 1。 */
  readonly maskOpacity: number;
  /** 工作区面板压得多实，0 到 1。越大壁纸透出得越少。 */
  readonly panelOpacity: number;
}

/**
 * 两档各自的缺省。**必须与 `tokens.css` 里那三条逐位相同**，有用例对账。
 *
 * 面板那一档亮暗共用：它的下界由「暗色档配纯白壁纸」那一端给出，而那一端在两档里
 * 是同一个数。
 */
export const DEFAULT_OVERLAY: Readonly<Record<ColorScheme, WallpaperOverlay>> = {
  light: { maskColor: '#FFFFFF', maskOpacity: 0.46, panelOpacity: 0.52 },
  dark: { maskColor: '#000000', maskOpacity: 0.52, panelOpacity: 0.52 },
};

/** 要写到根节点上的那两格。值是 `undefined` 即**撤掉这一格**，让样式表接管。 */
export interface OverlayProperties {
  readonly '--bg-mask': string | undefined;
  readonly '--surface-veil-opacity': string | undefined;
}

/**
 * 这份构图上的叠加，逐格补上缺省。**逐格补，不是整组落回**：只调了颜色的用户，
 * 另外两格必须还是缺省——整组落回的写法在缺省态下看不出差别，等到用户只动一格时
 * 才会把另外两格一起重置。
 *
 * **认不出写法的颜色当没设过**：它下游要进 `hexToChannel`，那一层只认六位、认不出
 * 直接抛，而调 `applyAppearance` 的那条 effect 上一个 `try/catch` 都没有——一格颜色
 * 写错炸掉的是整棵渲染树。判据用的是 `isChannelHex`，与 `hexToChannel` 同一条正则，
 * 不在这里另抄一份；这一道守的是「这一层不许炸」，不是第二份校验。
 */
export function resolveOverlay(
  composition: SkinComposition | undefined,
  scheme: ColorScheme,
): WallpaperOverlay {
  const fallback = DEFAULT_OVERLAY[scheme];
  return {
    maskColor: usableColor(composition?.maskColor) ?? fallback.maskColor,
    maskOpacity: usableUnit(composition?.maskOpacity) ?? fallback.maskOpacity,
    panelOpacity: usableUnit(composition?.panelOpacity) ?? fallback.panelOpacity,
  };
}

/**
 * 算出要写到根节点上的那两格。
 *
 * **两层各自判「设过没有」**：只动了面板那一格时遮罩不跟着被钉死成缺省——钉死之后
 * 样式表里那两档就再也轮不到生效，用户切一次明暗会发现遮罩颜色没跟着换。
 *
 * **遮罩这一格颜色与浓度必须一起写**：`--bg-mask` 是一条完整的通道串，写一半的那一半
 * 会从样式表里取，而用户调的是「这个颜色压这么实」这一对。
 */
export function overlayProperties(
  composition: SkinComposition | undefined,
  scheme: ColorScheme,
): OverlayProperties {
  const resolved = resolveOverlay(composition, scheme);
  const maskSet =
    usableColor(composition?.maskColor) !== undefined ||
    usableUnit(composition?.maskOpacity) !== undefined;
  const panelSet = usableUnit(composition?.panelOpacity) !== undefined;
  return {
    '--bg-mask': maskSet
      ? `${hexToChannel(resolved.maskColor)} / ${String(resolved.maskOpacity)}`
      : undefined,
    '--surface-veil-opacity': panelSet ? `${String(resolved.panelOpacity * 100)}%` : undefined,
  };
}

/**
 * 把这两格写到一个节点的内联样式上。**没设过的那一格一定要撤**——内联样式压过一切，
 * 留着会让样式表里那两档永远轮不到生效，现象是换了一张壁纸、遮罩还是上一张那个颜色。
 *
 * 两个调用方共用这一份：换主题那条路（`applyAppearance`）与「外观 → 壁纸叠加」里
 * **拖动期间那条预览路**。写成两份的话，拖出来的那一档与松手落下去的那一档会在某天
 * 对不上，而屏幕上不会有任何一处说得出为什么。
 */
export function applyOverlay(
  root: HTMLElement,
  composition: SkinComposition | undefined,
  scheme: ColorScheme,
): void {
  for (const [property, value] of Object.entries(overlayProperties(composition, scheme))) {
    if (value === undefined) {
      root.style.removeProperty(property);
      continue;
    }
    root.style.setProperty(property, value);
  }
}

function usableColor(value: string | undefined): string | undefined {
  return typeof value === 'string' && isChannelHex(value) ? value : undefined;
}

/**
 * 一个浓度收不收。**两端都算数**：0 是「这一层完全不压」、1 是「把它整个盖住」，
 * 都是正经的设置，不是「没设过」。
 *
 * 越界与非有限数当没设过而不是夹到边上——**夹的那条路由校验那一层走**
 * （`heroCompositionProblem` 会点名拒绝），这里是读盘之后的最后一道，逐格降级。
 */
function usableUnit(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
    ? value
    : undefined;
}
