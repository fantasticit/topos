import { describe, expect, it } from 'vitest';

import {
  decodePreviewText,
  previewModeOf,
} from '@topos/ui/shared/file-preview/model/file-preview.js';
import { TEXT_PREVIEW_BYTE_LIMIT } from '@topos/ui/shared/file-preview/model/file-preview-text.js';

describe('产物预览形态', () => {
  it('音视频按媒体类型识别，未知类型按文件名兜底', () => {
    expect(previewModeOf('video/mp4', 'clip.bin')).toBe('video');
    expect(previewModeOf('audio/mpeg; charset=binary', 'voice.bin')).toBe('audio');
    expect(previewModeOf('', 'clip.WebM')).toBe('video');
    expect(previewModeOf('application/octet-stream', 'voice.M4A')).toBe('audio');
    expect(previewModeOf('application/zip', 'clip.mp4')).toBe('degraded');
  });
  it('未知后缀仅在内容确实可按文本读取时使用文本预览', () => {
    expect(previewModeOf('application/octet-stream', 'notes.rst', btoa('Heading\n=======\n'))).toBe(
      'text',
    );
    expect(previewModeOf('application/octet-stream', 'archive.zip', btoa('PK'))).toBe('degraded');
    expect(previewModeOf('application/octet-stream', 'data.bin', btoa('\u0000\u0001'))).toBe(
      'degraded',
    );
    expect(previewModeOf('application/zip', 'notes.rst', btoa('Heading'))).toBe('degraded');
    expect(
      previewModeOf('application/octet-stream', 'notes.rst', btoa(`${'A'.repeat(70_000)}\0`)),
    ).toBe('degraded');
    expect(
      previewModeOf(
        'application/octet-stream',
        'notes.rst',
        btoa(`${'A'.repeat(TEXT_PREVIEW_BYTE_LIMIT - 2)}\0`),
      ),
    ).toBe('degraded');
    expect(
      previewModeOf('application/octet-stream', 'notes.rst', btoa(String.fromCharCode(0xe2, 0x82))),
    ).toBe('degraded');
  });
  it('按媒体类型分形态，未知类型降级而不抛', () => {
    expect(previewModeOf('image/png')).toBe('image');
    expect(previewModeOf('image/svg+xml')).toBe('image');
    expect(previewModeOf('text/markdown')).toBe('markdown');
    expect(previewModeOf('application/json')).toBe('text');
    expect(previewModeOf('application/pdf')).toBe('pdf');
    expect(
      previewModeOf('application/vnd.openxmlformats-officedocument.presentationml.presentation'),
    ).toBe('pptx');
    expect(previewModeOf('application/zip')).toBe('degraded');
  });

  it('媒体类型缺席或为 ZIP 容器时按 pptx 后缀进入演示文稿预览', () => {
    expect(previewModeOf('application/octet-stream', 'reports/deck.PPTX')).toBe('pptx');
    expect(previewModeOf('', 'deck.pptx')).toBe('pptx');
    expect(previewModeOf('application/zip', 'deck.pptx')).toBe('pptx');
    expect(previewModeOf('application/zip', 'archive.zip')).toBe('degraded');
    expect(previewModeOf('application/octet-stream', 'deck.ppt')).toBe('degraded');
  });

  it('媒体类型不可靠时按文件名识别 Markdown 与常规代码文件', () => {
    expect(previewModeOf('application/octet-stream', 'README.md')).toBe('markdown');
    expect(previewModeOf('application/octet-stream', 'src/view.tsx')).toBe('text');
    expect(previewModeOf('application/octet-stream', 'scripts/release.py')).toBe('text');
    expect(previewModeOf('application/octet-stream', 'Dockerfile')).toBe('text');
    expect(previewModeOf('application/octet-stream', 'bundle.zip')).toBe('degraded');
  });

  it('明确的二进制媒体类型不会被文本扩展名覆盖', () => {
    expect(previewModeOf('application/zip', 'archive.md')).toBe('degraded');
    expect(previewModeOf('application/vnd.microsoft.portable-executable', 'payload.ts')).toBe(
      'degraded',
    );
  });

  it('文本解码用替换字符，不把误标二进制当成失败', () => {
    expect(decodePreviewText(new Uint8Array([104, 105]))).toBe('hi');
  });
});

it('HTML 按媒体类型与后备文件名进入页面预览', () => {
  expect(previewModeOf('text/html; charset=utf-8')).toBe('html');
  expect(previewModeOf('application/xhtml+xml')).toBe('html');
  expect(previewModeOf('application/octet-stream', 'page.HTM')).toBe('html');
  expect(previewModeOf('text/plain', 'page.html')).toBe('html');
  expect(previewModeOf('application/zip', 'page.html')).toBe('degraded');
});

/*
 * **图片按扩展名也认得出来。**
 *
 * `filenameModeOf` 此前只认文本、Markdown 与 HTML 三类，图片一个扩展名都没有。后果不是
 * "少一档预览"，而是**同一个文件在两个时刻长得不一样**：内嵌文件卡折叠时手上没有内容、
 * 媒体类型是空串，于是一张 `page-99.png` 判成 `degraded`、图标画成问号；点开取回内容之后
 * 才变成图片。收起来它也回不去——实测里"展开再收起，卡片不是原来的样子"就包含这一格。
 *
 * 只在**媒体类型说不出话**（空串或 `application/octet-stream`）时才按名字猜，这与既有的
 * 文本那几档同一条规矩：媒体类型明确说了不是图片（`application/zip`）时，名字不许翻案。
 */
describe('媒体类型缺席时按扩展名认图片', () => {
  it('常见图片扩展名判成 image', () => {
    expect(previewModeOf('', 'out/page-99.png')).toBe('image');
    expect(previewModeOf('', 'shot.JPEG')).toBe('image');
    expect(previewModeOf('application/octet-stream', 'a/b/cover.webp')).toBe('image');
    expect(previewModeOf('application/octet-stream', 'icon.svg')).toBe('image');
  });

  it('媒体类型明确不是图片时，扩展名不翻案', () => {
    expect(previewModeOf('application/zip', 'archive.png')).toBe('degraded');
  });

  it('不是图片的扩展名照旧', () => {
    expect(previewModeOf('', 'bundle.zip')).toBe('degraded');
    expect(previewModeOf('', 'README.md')).toBe('markdown');
  });
});

/*
 * **产物那一侧已经认作文本的后缀，这一侧一个都不能少。**
 *
 * 收录侧（产物插件的 `mediaTypeOf`）把 `.log` 判成 `text/plain`、
 * `.jsonl` 判成 `application/x-ndjson`、`.tsv` 判成 `text/tab-separated-values`，
 * 而界面这张按后缀兜底的表漏了这三个。
 *
 * 漏的后果不是「少一档预览」——媒体类型在手时这三个照样走文本档。它是**同一个文件在
 * 两个时刻长得不一样**：对话流里的内嵌文件卡折叠时手上没有内容、媒体类型是空串，于是
 * 一份 `run.log` 的图标画成虚线问号，点开取回内容才变成文本，收起来又变回去。图片那一
 * 档当初补进来治的就是这一幕，文本这一半漏了。
 *
 * `.ndjson` 与 `.jsonl` 是同一种东西的两个写法，一起收。
 */
describe('媒体类型缺席时，日志与逐行数据也认作文本', () => {
  it('收录侧已经认作文本的后缀，按名字也判成 text', () => {
    expect(previewModeOf('', 'out/run.log')).toBe('text');
    expect(previewModeOf('', 'out/events.jsonl')).toBe('text');
    expect(previewModeOf('', 'out/events.ndjson')).toBe('text');
    expect(previewModeOf('', 'out/table.TSV')).toBe('text');
  });

  it('媒体类型明确不是文本时，后缀不翻案', () => {
    expect(previewModeOf('application/zip', 'out/run.log')).toBe('degraded');
  });
});
