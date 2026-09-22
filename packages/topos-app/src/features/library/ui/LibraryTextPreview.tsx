import { Alert, Empty } from 'antd';

import { humanBytes } from '@/shared/lib/human-bytes.js';
import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';
import {
  TEXT_PREVIEW_BYTE_LIMIT,
  textPreviewOf,
  type TextPreview,
} from '../model/library-preview-text.js';
import { CodePreview } from './CodePreview.js';

/**
 * **纯文本族那一档的正文**：`.txt` / `.log` / `.csv` / `.json` / `.yaml` 与所有按代码
 * 高亮的后缀，连同 Markdown，全部经过这里。渲染细节的差别只有最后那一格
 * （等宽高亮还是 Markdown 排版），**判定与降级是同一份**。
 *
 * 它存在的理由是那三种「安静地坏掉」的形态——空文件、非 UTF-8、超大文件——从前在屏幕上
 * 长得一模一样：一片空白。用户读到的是「预览不支持」，而没有任何一处说得出为什么。
 * 判定住在 `library-preview-text.ts`，那里记着每一条的来路。
 */
export function LibraryTextPreview(props: {
  name: string;
  bytes: string;
  variant: 'markdown' | 'code';
}) {
  const preview = textPreviewOf(props.bytes);
  if (preview.state !== 'ready') {
    return <TextPreviewNotice state={preview.state} />;
  }
  return (
    <div
      data-preview-variant={props.variant}
      data-preview-text-state="ready"
      {...(preview.omittedBytes === 0
        ? {}
        : { 'data-preview-omitted-bytes': String(preview.omittedBytes) })}
    >
      {preview.omittedBytes === 0 ? null : <TruncationNotice omittedBytes={preview.omittedBytes} />}
      {props.variant === 'markdown' ? (
        <MarkdownBody text={preview.text} live={false} />
      ) : (
        <CodePreview name={props.name} text={preview.text} />
      )}
    </div>
  );
}

/**
 * 空与解不出来这两档。
 *
 * **空不是错误**，所以只说一句事实；**解不出来是错误**，三段齐全
 * （`rules/user-facing-copy.md`）：不是 UTF-8、因此显示不了、下载后用能指定编码的
 * 编辑器打开。措辞里不提 GBK / Big5 之类的具体编码——这里从来就没有判出是哪一种，
 * 说一个猜的名字只会把用户引到错的方向。
 */
function TextPreviewNotice(props: { state: Exclude<TextPreview['state'], 'ready'> }) {
  if (props.state === 'empty') {
    return (
      <div data-preview-text-state="empty">
        <Empty description="这份文件没有内容。" />
      </div>
    );
  }
  return (
    <div data-preview-text-state="undecodable">
      <Empty
        description={
          <>
            <span>这份文件不是 UTF-8 编码，无法在此正确显示。</span>
            <br />
            <span data-preview-next-step="true">
              请将它下载到本地，用可以指定编码的编辑器打开。
            </span>
          </>
        }
      />
    </div>
  );
}

/**
 * **少显示了就得说出来**——与「我的文件」列表那条截断提示同一条规矩
 * （`LibraryTruncationNotice` 的头上记着它的来路）。
 *
 * 这里不摆按钮：下载入口已经在这张面板的标题栏上，再摆一个是同一个动作的第二个入口。
 */
function TruncationNotice(props: { omittedBytes: number }) {
  return (
    <Alert
      type="info"
      showIcon
      data-preview-truncated="true"
      message={
        `文件较大，此处仅显示前 ${humanBytes(TEXT_PREVIEW_BYTE_LIMIT)}，` +
        `其余 ${humanBytes(props.omittedBytes)} 未显示。完整内容请下载到本地后查看。`
      }
    />
  );
}
