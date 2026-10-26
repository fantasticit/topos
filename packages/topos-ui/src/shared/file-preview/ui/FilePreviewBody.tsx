import { memo } from 'react';
import { HtmlPreview } from './HtmlPreview.js';
import { FileTextPreview } from './FileTextPreview.js';
import { Empty } from 'antd';
import { ZoomableImage } from '../../ui/ZoomableImage.js';
import {
  bytesFromBase64,
  decodePreviewText,
  extensionOf,
  imageMediaTypeOf,
  type PreviewMode,
} from '../model/file-preview.js';
import type { RetrievedPayload } from '../model/file-preview.js';
import styles from './file-preview-body.module.css';
import { PptxPreview } from './PptxPreview.js';
import { MediaPreview } from './MediaPreview.js';

/**
 * **`memo` 过**：它挂在右侧预览栏与转录里展开的文件卡上，两处都随根组件每帧重渲，
 * 而这里每渲染一次就要把整份文件从 base64 解一遍。取回来的那份内容一次加载整体替换、
 * 身份稳定，按入参比较就够了。
 */
export const FilePreviewBody = memo(function FilePreviewBody(props: {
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
     * **`alt` 给的是文件名，不是「文件页图片」。** 点开之后那串字就是放大层标题栏上
     * 写的东西——一整屏只写着"文件页图片"，用户认不出自己打开的是哪一份。
     */
    return <ZoomableImage alt={name} src={`data:${mediaType};base64,${props.item.bytes}`} />;
  }
  if (props.mode === 'html') {
    return (
      <HtmlPreview
        content={decodePreviewText(bytesFromBase64(props.item.bytes))}
        src={props.item.htmlPreviewUrl}
      />
    );
  }
  if (props.mode === 'pdf') {
    return (
      <iframe
        data-preview-pdf="true"
        className={styles.previewPdf}
        title={props.name ?? props.item.name ?? 'PDF 预览'}
        src={`data:application/pdf;base64,${props.item.bytes}`}
      />
    );
  }
  if (props.mode === 'pptx') {
    return (
      <PptxPreview
        name={props.name ?? props.item.name ?? ''}
        bytes={props.item.bytes}
        mediaType={props.item.mediaType}
      />
    );
  }
  if (props.mode === 'audio' || props.mode === 'video') {
    return (
      <MediaPreview
        mode={props.mode}
        name={props.name ?? props.item.name ?? ''}
        bytes={props.item.bytes}
        src={props.item.mediaPreviewUrl}
        mediaType={props.item.mediaType}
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
        <FileTextPreview
          name={props.name ?? props.item.name ?? ''}
          bytes={props.item.bytes}
          variant="markdown"
        />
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
        <FileTextPreview
          name={props.name ?? props.item.name ?? ''}
          bytes={props.item.bytes}
          variant="code"
        />
      </div>
    );
  }
  return (
    <UnsupportedPreview
      name={props.name ?? props.item.name ?? ''}
      failed={props.item.previewFailed === true}
    />
  );
});

/**
 * **认不出来的那一档，屏幕上得说得出话。**
 *
 * 这里从前画的是一个裸 `<Empty />`——中文语言包下就是四个字「暂无数据」，而这四个字在
 * 这里是错的：资料是有的，下载按钮就挂在同一张面板的标题栏上，只是这种格式画不出来。
 * 用户读完既不知道发生了什么，也不知道下一步该做什么，于是「打不开」与「不支持」在他
 * 眼里成了同一件事——用户报障的原话正是「预览不支持」。
 *
 * 三段齐全（`control/rules/user-facing-copy.md`）：是什么格式、为什么画不出来、下一步做什么。
 *
 * **下一步不点名某一个按钮。** 这份正文两处在用：文件页右侧那张面板的标题栏上有
 * 「下载文件」，而对话流里的内嵌文件卡上没有（它先要展开到侧栏）。指名一个在其中一处
 * 并不存在的控件，比不指更糟。
 */
function UnsupportedPreview(props: { name: string; failed: boolean }) {
  const format = extensionOf(props.name).toUpperCase();
  const unavailableText =
    format === ''
      ? '这种格式的文件目前没有可用的预览方式。'
      : `${format} 文件目前没有可用的预览方式。`;
  return (
    <div
      data-preview-degraded="true"
      {...(props.failed ? { 'data-preview-degraded-reason': 'processing-failed' } : {})}
      {...(format === '' ? {} : { 'data-preview-unsupported-format': format.toLowerCase() })}
    >
      <Empty
        description={
          <>
            <span>{props.failed ? '文件预览处理失败。' : unavailableText}</span>
            <br />
            <span data-preview-next-step="true">请将它下载到本地，用相应的应用打开。</span>
          </>
        }
      />
    </div>
  );
}
