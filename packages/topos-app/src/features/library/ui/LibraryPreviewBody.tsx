import { memo } from 'react';
import { CodePreview } from './CodePreview.js';
import { HtmlPreview } from './HtmlPreview.js';
import { Empty } from 'antd';
import { ZoomableImage } from '@/shared/ui/ZoomableImage.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import {
  bytesFromBase64,
  decodePreviewText,
  imageMediaTypeOf,
  type PreviewMode,
} from '../model/library-preview.js';
import type { RetrievedPayload } from '../model/library-preview.js';
import styles from './app-library.module.css';

/**
 * **`memo` 过**：它挂在右侧预览栏与转录里展开的文件卡上，两处都随根组件每帧重渲，
 * 而这里每渲染一次就要把整份文件从 base64 解一遍。取回来的那份内容一次加载整体替换、
 * 身份稳定，按入参比较就够了。
 */
export const LibraryPreviewBody = memo(function LibraryPreviewBody(props: {
  item: RetrievedPayload;
  mode: PreviewMode;
  /**
   * 这件产物的名字。**取回来的那份未必带着它**（`RetrievedPayload.name` 是可缺省的），
   * 而它是图片类型兜底的唯一依据，所以让调用方能单独给一份。
   */
  name?: string | undefined;
}) {
  if (props.mode === 'image') {
    /*
     * **不照抄内容对自己类型的说法。** 对象库认不出来那一档会回 `application/octet-stream`，
     * 原样拼进 `data:` URL 得到的是一张永远画不出来的图——而文件名早就说了它是什么。
     */
    const name = props.name ?? props.item.name ?? '';
    const mediaType = imageMediaTypeOf(props.item.mediaType, name);
    /*
     * **`alt` 给的是文件名，不是「我的文件图片」。** 点开之后那串字就是放大层标题栏上
     * 写的东西——一整屏只写着"我的文件图片"，用户认不出自己打开的是哪一份。
     */
    return <ZoomableImage alt={name} src={`data:${mediaType};base64,${props.item.bytes}`} />;
  }
  if (props.mode === 'html') {
    return <HtmlPreview content={decodePreviewText(bytesFromBase64(props.item.bytes))} />;
  }
  if (props.mode === 'pdf') {
    return (
      <iframe
        data-preview-pdf="true"
        title="pdf"
        src={`data:application/pdf;base64,${props.item.bytes}`}
      />
    );
  }
  if (props.mode === 'markdown') {
    return (
      <div
        className={styles.previewMarkdown}
        data-preview-markdown="true"
        data-md="true"
        data-selectable
      >
        <MarkdownBody text={decodePreviewText(bytesFromBase64(props.item.bytes))} live={false} />
      </div>
    );
  }
  if (props.mode === 'text') {
    // 这张面板存在的唯一理由就是把内容读出来、抄出去；桌面壳整页禁选，得放开。
    return (
      /*
       * `data-md` **必须在**：`markdown.css` 里代码块那一整组规则
       * （`overflow-x: auto`、`max-width: 100%`、表格滚动壳）全部挂在 `[data-md]` 下。
       * 少了它，一行长代码会按 min-content 撑开，把外面那张内嵌卡和整条转录列一起推宽。
       */
      <div data-preview-text="true" data-md="true" data-selectable>
        <CodePreview
          name={props.item.name ?? ''}
          text={decodePreviewText(bytesFromBase64(props.item.bytes))}
        />
      </div>
    );
  }
  return (
    <div data-preview-degraded="true">
      <Empty />
    </div>
  );
});
