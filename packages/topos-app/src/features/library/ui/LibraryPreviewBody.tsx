import { CodePreview } from './CodePreview.js';
import { HtmlPreview } from './HtmlPreview.js';
import { Empty } from 'antd';
import { ZoomableImage } from '@/shared/ui/ZoomableImage.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import { decodePreviewText, bytesFromBase64, type PreviewMode } from '../model/library-preview.js';
import type { RetrievedPayload } from '../model/library-preview.js';
import styles from './app-library.module.css';

export function LibraryPreviewBody(props: { item: RetrievedPayload; mode: PreviewMode }) {
  if (props.mode === 'image') {
    return (
      <ZoomableImage
        alt="我的文件图片"
        src={`data:${props.item.mediaType};base64,${props.item.bytes}`}
      />
    );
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
}
