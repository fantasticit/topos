import {
  useContext,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { ImageZoomContext } from './ImageZoomGroup.js';
import { ProgressiveImage } from './ProgressiveImage.js';

/**
 * **markdown 里的图片，自己画。**
 *
 * Streamdown 那份把每张图包进一层壳：
 *
 * ```html
 * <div class="group relative my-4 inline-block" data-streamdown="image-wrapper">
 *   <img data-streamdown="image" …>
 *   <div class="… group-hover:block"></div>   <!-- 悬停蒙版 -->
 *   <button title="Download image">…</button>  <!-- 固定带着，没有开关 -->
 * </div>
 * ```
 *
 * **那颗下载按钮不可配置**：`ControlsConfig` 只有 `table` / `code` / `mermaid` 三档，
 * 图片不在其中，唯一的门是"图片加载成功了没有"。后果在一份 GitHub README 上看得最清楚：
 * 同一行里的三枚 shields.io 徽章各占一整行，每一枚下面挂一个没人要的下载按钮
 * （`my-4` 的上下外边距 + 绝对定位的按钮，把 20px 高的行内徽章撑成了一整行）。
 *
 * 接管它与当初接管 `a`（见 `MarkdownLink`）是同一步棋，理由也是同一条：那层壳按 Tailwind
 * 排版，而本仓没有 Tailwind——它的类名一条都不生效，剩下的只有 DOM 结构带来的副作用。
 *
 * **下载按钮一张都不留**：这里是转录与预览，不是文件面板；要把图存下来的路子在资料库
 * 那一条。一颗 `fetch(src)` 出来的按钮在桌面壳里既没有落点，也和"转录只读"相冲。
 *
 * ## 按块还是按行内
 *
 * 这个组件**不做这个判断**，它只留下 `data-md-image` 这个抓手；判据落在 `markdown.css`
 * 的一条结构选择器上（"独占一段的才是插图"），理由写在那里。
 *
 * 不在这里判是因为**判据要看兄弟节点**，而组件只看得见自己；而经语法树标记的路子实测
 * 走不通——Streamdown 的 `rehype-sanitize` 会把 `hProperties` 里的 `data-*` 与 `className`
 * 一并抹掉（实测只有 `title` 这类白名单属性活得下来）。
 */
export function MarkdownImage(props: ComponentProps<'img'> & { node?: unknown }): ReactNode {
  const zoom = useContext(ImageZoomContext);
  const [failed, setFailed] = useState(false);
  const rest = { ...props };
  delete rest.node;
  /*
   * **在可放大的组里，图片就是一颗按钮**（U06，`ImageZoomGroup`）。加载失败的图退回
   * 普通图片：点开一张裂图没有任何可看的。
   */
  const zoomable = zoom !== undefined && !failed && Boolean(props.src);
  const open = (image: HTMLImageElement) => zoom?.open(image);
  /*
   * `loading="lazy"` 摆在展开之前：一份 README 里徽章能有几十枚，一次全开请求会把首屏
   * 挤满；写在前面是为了让调用方仍然覆盖得掉。
   */
  return (
    <ProgressiveImage
      loading="lazy"
      decoding="async"
      {...rest}
      alt={props.alt ?? ''}
      data-md-image=""
      onError={(event) => {
        setFailed(true);
        props.onError?.(event);
      }}
      {...(zoomable
        ? {
            role: 'button',
            tabIndex: 0,
            'aria-label': props.alt ? `查看大图：${props.alt}` : '查看大图',
            'data-image-zoomable': '',
            onClick: (event: MouseEvent<HTMLImageElement>) => open(event.currentTarget),
            onKeyDown: (event: KeyboardEvent<HTMLImageElement>) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                open(event.currentTarget);
              }
            },
          }
        : {})}
    />
  );
}
