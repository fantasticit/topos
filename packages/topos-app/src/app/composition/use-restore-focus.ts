import { useEffect, useRef } from 'react';

/**
 * 从配置二级页返回列表后，把焦点还给触发它的那张卡片的「配置」按钮
 * （按钮以 `data-plugin-config-open="<插件 id>"` 标记自己）。只在挂载时做一次：之后用户把焦点
 * 挪到别处，重渲染不得再抢回来。目标不存在（插件已被停用或列表尚未画出）就什么也不做。
 */
export function useRestoreConfigFocus<T extends HTMLElement>(pluginId: string | undefined) {
  const root = useRef<T>(null);
  useEffect(() => {
    if (pluginId === undefined) {
      return;
    }
    const target = [
      ...(root.current?.querySelectorAll<HTMLElement>('[data-plugin-config-open]') ?? []),
    ].find((node) => node.getAttribute('data-plugin-config-open') === pluginId);
    target?.focus();
    // 只在挂载时恢复一次，见上。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return root;
}
