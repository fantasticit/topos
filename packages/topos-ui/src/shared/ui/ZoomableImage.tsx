import { useState } from 'react';

import { ImageLightbox } from './ImageLightbox.js';
import { ProgressiveImage } from './ProgressiveImage.js';
import styles from './zoomable-image.module.css';

/**
 * **正文里的一张图，点开就是那一份统一的放大层。**
 *
 * 此前这里包的是 antd 的 `Image`，于是全仓有两套放大层：转录里那一套是自己写的，
 * 资料库与其它页面走的是 antd 自带的那一套——同一件事两种布局、两种配色、两套快捷键。
 * 现在它只负责"摆出这张图、点它就放大"，放大那一层是 {@link ImageLightbox}，
 * 与转录里的**同一份**。
 *
 * ## 为什么点一下就开，不是双击
 *
 * 换掉 antd 那一版时顺手改掉的：双击是它自带交互留下的形状，而这张图在页面上除了
 * "看它"没有第二种用途——点一下就是用户想做的那件事，而"双击才开"是一条没人会去
 * 发现的规则。键盘那一侧照旧认回车与空格。
 */
export function ZoomableImage(props: {
  src?: string | undefined;
  alt?: string | undefined;
  onError?: (() => void) | undefined;
}) {
  const [open, setOpen] = useState(false);
  const name = props.alt ?? '图片';
  return (
    <>
      <ProgressiveImage
        className={styles.image ?? ''}
        role="button"
        tabIndex={0}
        aria-label={`放大图片：${name}`}
        data-zoomable-image="true"
        referrerPolicy="no-referrer"
        loading="lazy"
        src={props.src ?? ''}
        alt={props.alt ?? ''}
        onError={props.onError}
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setOpen(true);
          }
        }}
      />
      {props.src === undefined ? null : (
        <ImageLightbox
          open={open}
          items={[{ id: props.src, name, src: props.src }]}
          index={0}
          onIndex={() => undefined}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
