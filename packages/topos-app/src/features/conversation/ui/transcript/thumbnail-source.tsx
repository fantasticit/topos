/**
 * 转录里那张缩略图**从哪儿来**。
 *
 * ## 为什么是一个上下文，而不是又一个 prop
 *
 * 产物棚拿得到的东西是一路 prop 传下来的（`AppWorkspace` → 转录 → 棚）。再加一格
 * 意味着中间每一层都要改一遍，而中间那几层**对缩略图这件事一无所知**——它们只是
 * 管道。上下文让"谁提供"与"谁消费"直接对上，中间层一个字不改。
 *
 * ## 缺省一个都不接
 *
 * 这与 `preview.seam` 那条纪律同源，也是本仓唯一一个把「能力外置」做对了的样板：
 * **定义在这里、提供方由装配点传、缺省不接、不接的结果是明确的降级而不是错误。**
 * 命令行那一侧压根没有这一层界面；桌面端在宿主还没起来时也拿不到。两种情形下
 * 图片产物**退回既有的内嵌文件行**——那仍然是一个能用的入口，不是一张打不开的图。
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import type { ArtifactThumbnail } from '@/platform/host/contracts/artifact-listings.js';

export type ThumbnailSource = (id: string) => Promise<ArtifactThumbnail>;

const ThumbnailSourceContext = createContext<ThumbnailSource | undefined>(undefined);

export function ThumbnailSourceProvider(props: {
  source?: ThumbnailSource | undefined;
  children: ReactNode;
}) {
  return (
    <ThumbnailSourceContext.Provider value={props.source}>
      {props.children}
    </ThumbnailSourceContext.Provider>
  );
}

export function useThumbnailSource(): ThumbnailSource | undefined {
  return useContext(ThumbnailSourceContext);
}

/**
 * 一格缩略图的五档状态。
 *
 * **穷举，不留暗档**（`rules/ux-design-principles.md` §2.1）：没有"没列到的落进某个
 * 缺省档"这种形态，每一档在界面上各有各的样子。
 */
export type ThumbnailPhase = 'pending' | 'ready' | 'unavailable' | 'failed' | 'none';

export interface ThumbnailView {
  readonly phase: ThumbnailPhase;
  /** 可直接进 `img` 的 `data:` URL；只有 `ready` 那一档有。 */
  readonly src?: string | undefined;
}

const NONE: ThumbnailView = { phase: 'none' };

/**
 * 取这一件产物的缩略图。
 *
 * **没有提供方时同步落到 `none`**，不发请求、不闪一下骨架：那一档的答案在渲染之前
 * 就已经知道了，让它先转一圈骨架再退回文件行是白闪一次。
 */
export function useArtifactThumbnail(id: string): ThumbnailView {
  const source = useThumbnailSource();
  const [view, setView] = useState<ThumbnailView>(
    source === undefined ? NONE : { phase: 'pending' },
  );

  useEffect(() => {
    if (source === undefined) {
      setView(NONE);
      return;
    }
    let live = true;
    setView({ phase: 'pending' });
    source(id).then(
      (result) => {
        if (!live) {
          return;
        }
        if (result.state === 'ready') {
          setView({ phase: 'ready', src: `data:${result.mediaType};base64,${result.bytes}` });
          return;
        }
        setView({ phase: result.state === 'none' ? 'none' : 'unavailable' });
      },
      () => {
        /*
         * **失败那一档不把宿主的原文抬到屏幕上。**
         *
         * 一格缩略图只有一行字的地方，摆不下一句完整的原因；更要紧的是这条路上的
         * 失败里有一种是"这个宿主还不认识这条方法"，它的原文是一个内部标识
         * （`未知方法 library.thumbnail`），而内部标识任何情况下都不许露给用户。
         * 所以这一档只说那句三段式的通用话，真正的原因由展开原件那一路去说。
         */
        if (live) {
          setView({ phase: 'failed' });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [id, source]);

  return view;
}
