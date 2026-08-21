/**
 * **贴底的输入坞把自己的高度报出去**，好让滚动区按实测值给它让位。
 *
 * ## 它换掉的是一个写死的常数
 *
 * 开玻璃时输入坞是 `position: absolute; bottom: 0`，浮在转录之上，滚动区靠一条
 * `padding-bottom` 给它腾地方。那条留白原先是 **168px**，而实测坞高 **222px**
 * （1440×900、气泡主题、无附件无报错的最小形态）——底部 54px 永久压在坞下面，
 * 正好吞掉每条消息末尾那条 34px 的操作栏，用户点不到复制。
 *
 * **把 168 改成 222 治不住**：坞高是变量。加一份附件、冒一条报错、输入换到第二行、
 * 底部那排标签（工作区 / 权限 / 团队）换行——每一样都会把它顶高，而每一次都会重新
 * 出现同一个 bug。常数只能追着布局跑，追不上的那一次没有任何东西会报错，
 * 只有用户点不到按钮。
 *
 * 所以判据换成**量出来的那个数**：坞自己观察自己，把高度写进 `[data-main]` 上的
 * 一个自定义属性，滚动区的留白由它算。
 *
 * ## 为什么写在 `[data-main]` 上
 *
 * 自定义属性沿 DOM 继承，而滚动区（`.body`）是 `[data-main]` 的后代——写在这一层，
 * 中间隔几层容器都不影响。写在 `:root` 上也能work，但那会让"这个数属于哪一块界面"
 * 消失：一个进程里将来若有第二个坞（比如分栏），两份高度会在根上互相覆盖。
 *
 * ## 撤场要清掉
 *
 * 坞不在场时（`hidden` 布局，或换到不带坞的路由）属性必须删掉。留着的现象是滚动区
 * 底部凭空多出一块空白，而那块空白说不出理由——比盖住按钮更难查。
 */
import { useCallback, useEffect, useState } from 'react';

/** 坞高发布在这个自定义属性上。**样式表与这里必须引同一个名字**，所以它是导出的常量。 */
export const DOCK_HEIGHT_VAR = '--dock-height';

/**
 * 返回一个 ref 回调，挂到坞的根元素上。
 *
 * `active` 为假即整条不装（并清掉已发布的值）——居中摆放的那种坞在文档流里，
 * 不盖任何东西，不需要让位。
 */
export function useDockHeight(active: boolean): (node: HTMLElement | null) => void {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const ref = useCallback((next: HTMLElement | null) => {
    setNode(next);
  }, []);

  useEffect(() => {
    if (node === null || !active) {
      return undefined;
    }
    const host = node.closest<HTMLElement>('[data-main]');
    if (host === null) {
      return undefined;
    }
    const publish = (): void => {
      /*
       * **向上取整**：小数高度会让留白差不到一个像素，而那正好够让内容底部露出一条缝
       * ——看起来像是"没对齐"，而不是"算错了"，因此格外难查。
       */
      host.style.setProperty(
        DOCK_HEIGHT_VAR,
        `${String(Math.ceil(node.getBoundingClientRect().height))}px`,
      );
    };
    publish();
    const clear = (): void => {
      host.style.removeProperty(DOCK_HEIGHT_VAR);
    };
    const Observer = globalThis.ResizeObserver;
    if (typeof Observer !== 'function') {
      // 没有观察器就只发布这一次：留白仍然对得上首帧，之后不再跟随。
      return clear;
    }
    const observer = new Observer(publish);
    observer.observe(node);
    return () => {
      observer.disconnect();
      clear();
    };
  }, [node, active]);

  return ref;
}
