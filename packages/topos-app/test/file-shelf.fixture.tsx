/**
 * 转录文件块的前后对照页（硬切 C3b）。
 *
 * `?scheme=light|dark`。同一段帧链：一轮里两份文档、两张图、一份被取代过一次的代码，
 * 第二轮十二份文件（超过一轮上限，出折叠行）。分段前后各截一次，像素一致即等价；
 * 帧的线上编码由 `test/fixtures/file-frames.ts` 给出（分段前是资料库插件的旧载荷，
 * 分段后是通用 `files` 文件块），这一页本身不认识任何插件。
 */
import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';

import { REPLAY_NOTICE_CODES, type ServerFrame } from '@topos/core/protocol';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { ThumbnailSourceProvider } from '@/features/conversation/ui/transcript/thumbnail-source.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';
import { publishedFileFrame, supersededFileFrame } from '@/../test/fixtures/file-frames';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const PNG =
  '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';

function frame(seq: number, event: unknown, runId = 'r1'): ServerFrame {
  return { v: 2, runId, seq, ts: seq, kind: 'event', event } as never;
}

function fileOf(id: string, name: string, mediaType: string, bytes: number, runId = 'r1') {
  return {
    id,
    name,
    kind: 'document',
    mediaType,
    bytes,
    digest: `sha256-${id}`,
    createdAt: 1,
    labels: [],
    origin: { runId },
    locator: `blob://${id}`,
  };
}

const frames: readonly ServerFrame[] = [
  frame(1, {
    type: 'notice',
    code: REPLAY_NOTICE_CODES.user,
    level: 'info',
    message: '整理本季度交付材料。',
  }),
  frame(2, { type: 'message.delta', text: '材料已整理完毕，见下方文件。', channel: 'answer' }),
  frame(3, { type: 'message.end' }),
  frame(
    4,
    publishedFileFrame(
      fileOf(
        'd1',
        '2026-第三季度经营复盘与下一阶段行动方案.pptx',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        2_416_000,
      ),
    ),
  ),
  frame(5, publishedFileFrame(fileOf('d2', '项目交付验收记录.pdf', 'application/pdf', 842_000))),
  frame(6, publishedFileFrame(fileOf('i1', '界面验收截图.png', 'image/png', 23_456))),
  frame(7, publishedFileFrame(fileOf('i2', '暗色界面截图.png', 'image/png', 31_002))),
  frame(8, publishedFileFrame(fileOf('v1', 'src/answer.ts', 'text/plain', 42))),
  frame(9, publishedFileFrame(fileOf('v2', 'src/answer.ts', 'text/plain', 64))),
  frame(10, supersededFileFrame('v1', fileOf('v2', 'src/answer.ts', 'text/plain', 64))),
  frame(
    11,
    {
      type: 'notice',
      code: REPLAY_NOTICE_CODES.user,
      level: 'info',
      message: '把原始数据也导出来。',
    },
    'r2',
  ),
  frame(12, { type: 'message.delta', text: '已导出。', channel: 'answer' }, 'r2'),
  frame(13, { type: 'message.end' }, 'r2'),
  ...Array.from({ length: 12 }, (_, index) =>
    frame(
      14 + index,
      publishedFileFrame(
        fileOf(
          `x${String(index)}`,
          `数据-${String(index + 1)}.csv`,
          'text/csv',
          1_200 + index,
          'r2',
        ),
      ),
      'r2',
    ),
  ),
];

const transcript = frames.reduce(applyFrame, emptyTranscript());
const TEXT: Readonly<Record<string, string>> = {
  v1: btoa('export const answer = 41;\n'),
  v2: btoa('export const answer = 42;\nexport const ready = true;\n'),
};

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider locale={zhCN} theme={antdTheme(scheme)}>
    <ThumbnailSourceProvider
      source={async () => Promise.resolve({ state: 'ready', mediaType: 'image/png', bytes: PNG })}
    >
      <main data-file-shelf-shot style={{ width: '100vw', height: '100vh' }}>
        <TranscriptPane
          transcript={transcript}
          session={undefined}
          onOpenFile={() => undefined}
          onRetrieve={async (id) =>
            Promise.resolve(
              TEXT[id] === undefined
                ? { mediaType: 'image/png', bytes: PNG }
                : { mediaType: 'text/plain', bytes: TEXT[id] },
            )
          }
        />
      </main>
    </ThumbnailSourceProvider>
  </ConfigProvider>,
);
