import { useCallback, useState } from 'react';

/**
 * 处理记录**按轮记住的收起状态**（U02）。
 *
 * 转录是虚拟化的：一轮滚出视口就卸载，滚回来重挂。收起状态若只放在组件实例里，用户收起的
 * 那一段滚一圈回来又整段摊开——「按轮记住」就成了一句空话。所以记在模块级，键是这一轮
 * 的标识（首行 id，会话内唯一）。缺省是展开（用户裁决 Q1=A），这里只记被收起的。
 */
const collapsedTurns = new Set<string>();

export function useTurnCollapsed(turnKey: string): readonly [boolean, (next: boolean) => void] {
  const [collapsed, setCollapsed] = useState(() => collapsedTurns.has(turnKey));
  const update = useCallback(
    (next: boolean) => {
      if (next) {
        collapsedTurns.add(turnKey);
      } else {
        collapsedTurns.delete(turnKey);
      }
      setCollapsed(next);
    },
    [turnKey],
  );
  return [collapsed, update] as const;
}
