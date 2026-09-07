import { Empty, Typography } from 'antd';
import { ZoomableImage } from '@/shared/ui/ZoomableImage.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import { decodePreviewText, bytesFromBase64, type PreviewMode } from '../model/library-preview.js';
import type { RetrievedPayload } from '../model/library-preview.js';
import styles from './app-library.module.css';

export function LibraryPreviewBody(props: { item: RetrievedPayload; mode: PreviewMode }) {
  if (props.mode === 'image') {
    return (
      <ZoomableImage
        alt="资料库图片"
        src={`data:${props.item.mediaType};base64,${props.item.bytes}`}
      />
    );
  }
  if (props.mode === 'html') {
    return (
      <iframe
        className={styles.htmlPreview}
        title="HTML 预览"
        sandbox=""
        srcDoc={decodePreviewText(bytesFromBase64(props.item.bytes))}
      />
    );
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
      <Typography.Paragraph data-selectable>
        <pre data-preview-text="true">{decodePreviewText(bytesFromBase64(props.item.bytes))}</pre>
      </Typography.Paragraph>
    );
  }
  return (
    <div data-preview-degraded="true">
      <Empty />
    </div>
  );
}
