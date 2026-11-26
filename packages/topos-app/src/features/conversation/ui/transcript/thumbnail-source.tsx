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
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import type { FileThumbnail } from '@/platform/host/contracts/file-thumbnail.js';
// 走功能模块的公开门面，不摸它的私有文件——`module-boundaries` 那条门禁拦着。
import type { RetrievedPayload } from '@/features/file-preview/index.js';

export type ThumbnailSource = ((id: string) => Promise<FileThumbnail>) & {
  /** 公开文件身份与会话作用域；答不出身份时禁止缓存。 */
  readonly keyOf?: ((id: string) => string | undefined) | undefined;
};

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
 * **穷举，不留暗档**（`control/rules/ux-design-principles.md` §2.1）：没有"没列到的落进某个
 * 缺省档"这种形态，每一档在界面上各有各的样子。
 */
export type ThumbnailPhase = 'pending' | 'ready' | 'unavailable' | 'failed' | 'none';

export interface ThumbnailView {
  readonly phase: ThumbnailPhase;
  /** 可直接进 `img` 的 `data:` URL；只有 `ready` 那一档有。 */
  readonly src?: string | undefined;
  /** 本次刚取到的内容，即使浏览器已解码也需要一次渐显。 */
  readonly revealOnMount?: boolean | undefined;
}

const NONE: ThumbnailView = { phase: 'none' };

// 以提供方隔离不同连接和作用域；虚拟轮次卸载后仍可复用已成功加载的图片。
const readyViews = new WeakMap<ThumbnailSource, Map<string, ThumbnailView>>();
const MAX_CACHED_IMAGE_CHARS = 16 * 1024 * 1024;
const MAX_CACHED_IMAGES = 64;

function cachedThumbnail(source: ThumbnailSource | undefined, key: string | undefined) {
  if (source === undefined) {
    return NONE;
  }
  return key === undefined ? undefined : readyViews.get(source)?.get(key);
}

function rememberThumbnail(
  source: ThumbnailSource,
  id: string | undefined,
  view: ThumbnailView,
): void {
  if (
    id === undefined ||
    view.phase !== 'ready' ||
    (view.src?.length ?? 0) > MAX_CACHED_IMAGE_CHARS
  ) {
    return;
  }
  const cache = readyViews.get(source) ?? new Map<string, ThumbnailView>();
  cache.delete(id);
  cache.set(id, { ...view, revealOnMount: false });
  let chars = [...cache.values()].reduce((sum, item) => sum + (item.src?.length ?? 0), 0);
  for (const [key, item] of cache) {
    if (chars <= MAX_CACHED_IMAGE_CHARS && cache.size <= MAX_CACHED_IMAGES) {
      break;
    }
    chars -= item.src?.length ?? 0;
    cache.delete(key);
  }
  readyViews.set(source, cache);
}

/**
 * 宿主答不出缩略图时，**最大到多少还愿意直接搬原图**。
 *
 * 8 MiB 是这么定的：这条退路只在一格 350 像素见方的位置上用，而 webview 自己解码
 * 再由 CSS 缩下去；一屏十来张、每张一兆上下都在预算里，而一张几十兆的原图搬进来
 * 只会把整条对话卡住——那一档仍旧摆占位，说得出多大、指得出下一步。
 */
export const THUMBNAIL_FALLBACK_MAX_BYTES = 8 * 1024 * 1024;

/**
 * 取这一件产物的缩略图。
 *
 * **没有提供方时同步落到 `none`**，不发请求、不闪一下骨架：那一档的答案在渲染之前
 * 就已经知道了，让它先转一圈骨架再退回文件行是白闪一次。
 *
 * ## 宿主答不出时退回原图
 *
 * 宿主那一侧只解得了 PNG（`image-preview.ts` 写着：JPEG 的 DCT 解码不是几十行能写对
 * 的东西，而引一棵原生依赖会把交叉编译打成"装得上、起不来"的包），且超过 256 KiB
 * 才走重编码——于是**一张 700 KB 的 JPEG 必然答不出**，屏幕上一排全是占位。
 *
 * 而这件事在 webview 里根本不是问题：浏览器引擎自己解 JPEG / WebP / AVIF / GIF，
 * 预览栏走的就是这条路。所以这里补一条退路：宿主说"缩不出来"时，**把原件取回来当
 * 缩略图用**，交给浏览器去解、交给 CSS 去缩。
 *
 * 它不是"绕过宿主"：宿主那一档仍然是首选（真缩过的图只有几十 KB，省的是传输与内存），
 * 这一条只在首选答不出时兜底，且有 {@link THUMBNAIL_FALLBACK_MAX_BYTES} 封顶。
 */
export function useFileThumbnail(
  id: string,
  fallback?: {
    readonly retrieve?: ((id: string) => Promise<RetrievedPayload | undefined>) | undefined;
    readonly bytes?: number | undefined;
    /**
     * 现在就取吗。**缺省取**；给 `false` 的意思是"这一格还没滚到眼前"。
     *
     * 那一档停在 `pending`——也就是那块占住最终尺寸的骨架，行高因此不跳，
     * 而它与"正在取"在屏幕上是同一个样子，这正确：对用户来说两者没有区别。
     */
    readonly enabled?: boolean | undefined;
  },
): ThumbnailView {
  const source = useThumbnailSource();
  const enabled = fallback?.enabled ?? true;
  const key = source?.keyOf === undefined ? id : source.keyOf(id);
  const [snapshot, setSnapshot] = useState(() => ({
    source,
    key,
    view: cachedThumbnail(source, key) ?? { phase: 'pending' as const },
  }));
  /*
   * 退路那两样**走 ref，不进依赖表**。`onRetrieve` 是上层每次渲染新建的闭包，
   * 放进依赖表等于每渲染一次就重取一遍缩略图——而它要取的是同一件东西。
   * ref 让效应只由 `id` 与提供方决定，取的时候再读当下那一份。
   */
  const escape = useRef(fallback);
  escape.current = fallback;

  useEffect(() => {
    const setView = (view: ThumbnailView) => setSnapshot({ source, key, view });
    if (source === undefined) {
      setView(NONE);
      return;
    }
    const cached = cachedThumbnail(source, key);
    if (cached !== undefined) {
      setView(cached);
      return;
    }
    if (!enabled) {
      return;
    }
    let live = true;
    const publish = (next: ThumbnailView) => {
      rememberThumbnail(source, key, next);
      setView({ ...next, revealOnMount: true });
    };
    setView({ phase: 'pending' });
    /** 宿主缩不出来时的那一步：取原件，够小就当缩略图使。 */
    const tryOriginal = async (): Promise<boolean> => {
      const { retrieve, bytes } = escape.current ?? {};
      if (retrieve === undefined || (bytes !== undefined && bytes > THUMBNAIL_FALLBACK_MAX_BYTES)) {
        return false;
      }
      const payload = await retrieve(id).catch(() => undefined);
      if (!live || payload === undefined || !payload.mediaType.startsWith('image/')) {
        return false;
      }
      publish({ phase: 'ready', src: `data:${payload.mediaType};base64,${payload.bytes}` });
      return true;
    };
    source(id).then(
      (result) => {
        if (!live) {
          return;
        }
        if (result.state === 'ready') {
          publish({ phase: 'ready', src: `data:${result.mediaType};base64,${result.bytes}` });
          return;
        }
        if (result.state === 'none') {
          setView(NONE);
          return;
        }
        void tryOriginal().then((ok) => {
          if (live && !ok) {
            setView({ phase: 'unavailable' });
          }
        });
      },
      () => {
        /*
         * **失败那一档不把宿主的原文抬到屏幕上。**
         *
         * 一格缩略图只有一行字的地方，摆不下一句完整的原因；更要紧的是这条路上的
         * 失败里有一种是"这个宿主还不认识这条方法"，它的原文是一个内部标识
         * （形如「未知方法 <插件方法名>」），而内部标识任何情况下都不许露给用户。
         * 所以这一档只说那句三段式的通用话，真正的原因由展开原件那一路去说。
         */
        if (!live) {
          return;
        }
        void tryOriginal().then((ok) => {
          if (live && !ok) {
            setView({ phase: 'failed' });
          }
        });
      },
    );
    return () => {
      live = false;
    };
  }, [id, source, enabled, key]);

  return snapshot.source === source && snapshot.key === key
    ? snapshot.view
    : (cachedThumbnail(source, key) ?? { phase: 'pending' });
}
