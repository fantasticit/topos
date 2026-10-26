import { useEffect, useRef } from 'react';

/**
 * 插件界面的统一加载超时（design §23.26）：**全部 surface 槽共用这一个平台常量**。
 *
 * 从请求界面会话起算，到界面完成握手（`topos.surface.connect`）为止；缓存页隐藏时暂停计时，
 * 返回后对仍未就绪的界面重新起算。超过时限即转入该槽既有的
 * 「未能加载」态，不再无限停在加载占位上。界面资源经本机回环地址交付，正常冷启动在数百毫秒
 * 到两三秒之间，十秒留足余量而不至于让用户对着一块占位干等。会话检视分区另以「首次上报」为
 * 就绪判据，同样用这个常量（`InspectorSections`）。
 */
export const SURFACE_LOAD_TIMEOUT_MS = 10_000;

/** 界面没能打开的阶段：会话、地址、资源加载与启动，或在时限内没有就绪。 */
export type SurfaceFailureReason = 'open' | 'address' | 'resource' | 'timeout';

/**
 * `pending` 为真期间计时，超过 `SURFACE_LOAD_TIMEOUT_MS` 即调用 `onTimeout`；`pending` 转假
 * （已就绪、已失败或已卸下）即撤销。`restartKey` 变化即重新起算（换了一次加载）。
 */
export function useSurfaceLoadTimeout(
  pending: boolean,
  restartKey: unknown,
  onTimeout: () => void,
): void {
  const latest = useRef(onTimeout);
  latest.current = onTimeout;
  useEffect(() => {
    if (!pending) {
      return;
    }
    const timer = setTimeout(() => latest.current(), SURFACE_LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [pending, restartKey]);
}
