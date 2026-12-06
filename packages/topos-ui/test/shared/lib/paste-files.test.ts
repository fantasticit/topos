import { expect, it } from 'vitest';
import { filesFromClipboard } from '@/shared/lib/paste-files.js';

function clipboard(files: readonly File[], formats: Readonly<Record<string, string>>) {
  return { files, getData: (format: string) => formats[format] ?? '' };
}

const report = new File(['内容'], 'report.pdf', { type: 'application/pdf' });

it('从文件管理器复制文件后粘贴：剪贴板同时带文件与文件名文本时按文件处理', () => {
  // WebKit 下访达复制文件：files 里是文件本身，text/plain 是它的文件名。
  const picked = filesFromClipboard(clipboard([report], { 'text/plain': 'report.pdf' }), 1);
  expect(picked).toEqual([report]);
});

it('富文本附带渲染快照时仍按文本粘贴，不把快照当附件上传', () => {
  const snapshot = new File(['png'], 'image.png', { type: 'image/png' });
  for (const rich of ['text/html', 'text/rtf']) {
    const data = clipboard([snapshot], { 'text/plain': '一段文字', [rich]: '<p>一段文字</p>' });
    expect(filesFromClipboard(data, 1)).toEqual([]);
  }
});

it('只有文本时按文本粘贴，只有文件时按文件处理', () => {
  expect(filesFromClipboard(clipboard([], { 'text/plain': '一段文字' }), 1)).toEqual([]);
  expect(filesFromClipboard(clipboard([report], {}), 1)).toEqual([report]);
});
