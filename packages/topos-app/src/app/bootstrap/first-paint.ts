import { useEffect } from 'react';

import { isDesktopPetScale } from '@topos/plugin-desktop-pet/browser';
import type { ColorScheme } from '@/shared/theme/theme.js';

/**
 * **上一次画出来是什么样。**
 *
 * ## 它治的是什么
 *
 * 桌面端起来的时候，外壳先按出厂缺省画一遍：亮色、没有插件入口；几百毫秒之后宿主
 * 首轮拉取回话，整副外壳被换掉。用户原话是「先是白的，再是黑的」，而实测下来那不只
 * 是颜色——侧栏少一半入口、任务计数写着两个零，都是同一件事的不同侧面。
 *
 * 配色、字体、侧栏有哪些入口，这几样**本来就该预知**：它们上一次开机时已经定下来了，
 * 这一次不会平白改变。记住那一次的结论，下一次第一帧就照它画。
 *
 * ## 它**不是**第二个真相来源
 *
 * 盘上那份（宿主的 `desktop/config.json` 与能力块清单）才是。这里存的只是**上一次的
 * 绘制结果**，作用域严格限定在「首轮拉取还没回话」那一窗口：
 *
 *  - 拉取一到，无条件覆盖——不比较、不合并、不"以新的为准"这种需要判断的说法；
 *  - 两者不一致时以拉取为准，并当场把这一份改写成拉取说的那样；
 *  - **缺失、损坏、被清空、存储压根不让碰**，一律退回今天的行为（亮色 + 无插件入口），
 *    不报错、不白屏。配色是整份提示的锚点，读不出来就整份作废；后加的宠物字段逐格降级，
 *    让旧缓存继续可用，也不让一格损坏拖掉已经有效的配色与入口。
 *
 * 因此它永远不会让屏幕停在一个盘上没有的状态上：最坏的情况是第一帧画错一次，
 * 而那恰好就是不装它时每一次开机的样子。
 *
 * ## 不记什么
 *
 * **不记壁纸**。用户皮肤带着整张图的 data URL，几 MB，`localStorage` 放不下，
 * 放得下也不该每次开机都从那里搬一遍。图晚到几百毫秒的观感代价远小于白转黑。
 *
 * **不记任务与工作区**。那两样是真的要等数据——记住上一次的清单，等于在启动瞬间
 * 摆出一份可能已经过期的列表，而用户会去点它。该有的是加载态，不是旧答案。
 *
 * **会记桌宠选择、显隐和倍率**。它们与配色一样是稳定的绘制偏好；不预知的结果是先画
 * 默认宠物，再在宿主回话后突然替换，正是这份提示要消除的启动闪烁。
 */
export const FIRST_PAINT_KEY = 'topos.first-paint.v2';

export interface FirstPaintHint {
  readonly scheme: ColorScheme;
  /** 上一次亮着的通用插件入口；只用于权威目录到达前的首帧。 */
  readonly surfaces: readonly FirstPaintSurfaceHint[];
  readonly petVisible?: boolean;
  readonly selectedPetId?: string;
  readonly petScale?: number;
}

export interface FirstPaintSurfaceHint {
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  /** 入口进侧栏一级（design §23.19 裁决 1）；缺省即插件扩展组。 */
  readonly navPlacement?: 'primary' | undefined;
  readonly order?: number | undefined;
}

export interface FirstPaintPetHint {
  readonly petVisible: boolean;
  readonly selectedPetId: string;
  readonly petScale: number;
}

/**
 * 够用的存储面。**只要这两格**，因此用例给得出一条会抛的假存储——而"存储抛异常"
 * 正是这一份必须扛住的那一类（隐私窗口、WebView 关掉本地存储、配额满）。
 */
export interface FirstPaintStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): FirstPaintStorage | undefined {
  return typeof localStorage === 'undefined' ? undefined : localStorage;
}

function surfacesOf(value: unknown): readonly FirstPaintSurfaceHint[] {
  return (Array.isArray(value) ? value : []).flatMap((one) => {
    if (typeof one !== 'object' || one === null) {
      return [];
    }
    const row = one as Record<string, unknown>;
    return typeof row.id === 'string' &&
      typeof row.title === 'string' &&
      typeof row.icon === 'string'
      ? [
          {
            id: row.id,
            title: row.title,
            icon: row.icon,
            ...(row.navPlacement === 'primary' && typeof row.order === 'number'
              ? { navPlacement: 'primary' as const, order: row.order }
              : {}),
          },
        ]
      : [];
  });
}

export function readFirstPaintHint(
  storage: FirstPaintStorage | undefined = browserStorage(),
): FirstPaintHint | undefined {
  if (storage === undefined) {
    return undefined;
  }
  try {
    const raw = storage.getItem(FIRST_PAINT_KEY);
    if (raw === null) {
      return undefined;
    }
    const parsed = JSON.parse(raw) as {
      scheme?: unknown;
      surfaces?: unknown;
      petVisible?: unknown;
      selectedPetId?: unknown;
      petScale?: unknown;
    };
    if (parsed.scheme !== 'light' && parsed.scheme !== 'dark') {
      return undefined;
    }
    return {
      scheme: parsed.scheme,
      surfaces: surfacesOf(parsed.surfaces),
      ...(typeof parsed.petVisible === 'boolean' ? { petVisible: parsed.petVisible } : {}),
      ...(typeof parsed.selectedPetId === 'string' && parsed.selectedPetId.length > 0
        ? { selectedPetId: parsed.selectedPetId }
        : {}),
      ...(isDesktopPetScale(parsed.petScale) ? { petScale: parsed.petScale } : {}),
    };
  } catch {
    // 损坏、被清空、存储不让碰——三者的处置相同：当作没记过。
    return undefined;
  }
}

export function writeFirstPaintHint(
  hint: FirstPaintHint,
  storage: FirstPaintStorage | undefined = browserStorage(),
): void {
  if (storage === undefined) {
    return;
  }
  try {
    storage.setItem(
      FIRST_PAINT_KEY,
      JSON.stringify({
        scheme: hint.scheme,
        surfaces: [...hint.surfaces],
        ...(hint.petVisible === undefined ? {} : { petVisible: hint.petVisible }),
        ...(hint.selectedPetId === undefined ? {} : { selectedPetId: hint.selectedPetId }),
        ...(hint.petScale === undefined ? {} : { petScale: hint.petScale }),
      }),
    );
  } catch {
    // 记不下只影响下一次开机的第一帧，本次运行一切照常。
  }
}

/** 首帧要用的配色档。没有提示就是今天那一档。 */
export function firstPaintScheme(
  storage: FirstPaintStorage | undefined = browserStorage(),
): ColorScheme {
  return readFirstPaintHint(storage)?.scheme ?? 'light';
}

/** 首帧要画的插件入口。没有提示就一个都不画——不凭空造一个出来。 */
export function firstPaintSurfaces(
  storage: FirstPaintStorage | undefined = browserStorage(),
): readonly FirstPaintSurfaceHint[] {
  return readFirstPaintHint(storage)?.surfaces ?? [];
}

/**
 * 把屏幕上这一份记下来，给下一次开机的第一帧用。
 *
 * **`ready` 为假时一个字都不写。** 那一刻屏幕上是缓存或出厂缺省，写回去等于把上一次
 * 的结论再抄一遍，而真正要记的（宿主刚说的那一份）还没到——一台关掉了全部插件的
 * 机器会因此永远记着它们开着。
 */
export function useFirstPaintHint(
  scheme: ColorScheme,
  surfaces: readonly FirstPaintSurfaceHint[],
  pet: FirstPaintPetHint,
  ready: boolean,
): void {
  // 依赖表拿拼好的串，不拿数组：入口表每次渲染都是新数组，而根组件每收一帧就渲染一次。
  /*
   * **分隔符写成 `\0` 转义，不许写字面 NUL 字节。**
   *
   * 本仓退役过这个写法：`use-team-board.ts` 当年用了两个字面 NUL，git 因此把整个文件
   * 判成二进制——**那个文件里的任何改动在 PR 上都不可评审**，一轮 1276 字节的修复
   * 没有任何人读得到（整段事故记在 `.gitattributes` 里）。
   *
   * 更具体的后果是它废掉本仓的 Wire 自检：`rules/tdd-workflow.md` 那一步靠
   * `grep -rn "符号"` 扫各包 src 找孤儿，而 `grep` 对含 NUL 的文件只回
   * 「binary file matches」、不吐行，`grep -c` 直接回 0。**这个文件会自带隐身。**
   * prettier / tsc / eslint 三道都不拦它——这一条是评审挖出来的。
   */
  const key = JSON.stringify(surfaces);
  useEffect(() => {
    if (!ready) {
      return;
    }
    writeFirstPaintHint({
      scheme,
      surfaces: surfacesOf(JSON.parse(key)),
      petVisible: pet.petVisible,
      selectedPetId: pet.selectedPetId,
      petScale: pet.petScale,
    });
  }, [scheme, key, pet.petScale, pet.petVisible, pet.selectedPetId, ready]);
}
