// @vitest-environment jsdom
import { strToU8, zipSync } from 'fflate';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';

import { sanitizedDocxNodes } from '@/shared/file-preview/model/docx-preview.js';
import {
  sheetPagesOf,
  SHEET_PREVIEW_ROW_LIMIT,
} from '@/shared/file-preview/model/sheet-preview.js';
import { FilePreviewBody } from '@/shared/file-preview/ui/FilePreviewBody.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
});

function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function workbook(sheets: Record<string, unknown[][]>): Uint8Array {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

function weeklyRows(count: number): unknown[][] {
  const rows: unknown[][] = [['日期', '事项', '耗时']];
  for (let index = 1; index < count; index += 1) {
    rows.push([`12-${index}`, `事项 ${index}`, 2.5]);
  }
  return rows;
}

const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function docx(paragraphs: string): Uint8Array {
  return zipSync({
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    ),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    ),
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${WORD_NS}"><w:body>${paragraphs}</w:body></w:document>`,
    ),
  });
}

function paragraph(text: string, style?: string): string {
  const properties = style === undefined ? '' : `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`;
  return `<w:p>${properties}<w:r><w:t>${text}</w:t></w:r></w:p>`;
}

function renderBody(mode: 'sheet' | 'docx', name: string, bytes: Uint8Array) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const item = { name, mediaType: '', bytes: base64Of(bytes) };
  act(() => root?.render(createElement(FilePreviewBody, { item, mode, name })));
}

async function until(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate()) {
      return;
    }
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
  throw new Error('等待预览就绪超时');
}

describe('表格预览', () => {
  it('只读入每个工作表的前若干行，同时记得原表一共多少行', () => {
    const pages = sheetPagesOf(
      XLSX,
      workbook({ 本周: weeklyRows(1201), 上周: [['日期'], ['12-01']] }),
    );
    expect(pages.map((page) => page.name)).toEqual(['本周', '上周']);
    expect(pages[0]?.rows).toHaveLength(SHEET_PREVIEW_ROW_LIMIT);
    expect(pages[0]?.totalRows).toBe(1201);
    expect(pages[0]?.rows[1]?.[2]).toEqual({ text: '2.5', numeric: true });
    expect(pages[0]?.rows[1]?.[1]?.numeric).toBe(false);
    expect(pages[1]?.totalRows).toBe(2);
  });

  it('截断时给出说明，多工作表时底部切换，切到未截断的表说明消失', async () => {
    renderBody(
      'sheet',
      'weekly.xlsx',
      workbook({
        本周: weeklyRows(1201),
        上周: [
          ['日期', '耗时'],
          ['12-01', 4],
        ],
      }),
    );
    await until(() => host?.querySelector('[data-preview-sheet]') !== null);
    expect(host?.querySelectorAll('tbody tr')).toHaveLength(SHEET_PREVIEW_ROW_LIMIT - 1);
    expect(host?.querySelector('[data-preview-sheet-truncated]')).not.toBeNull();
    const tabs = host?.querySelectorAll<HTMLInputElement>('[data-preview-sheet-tabs] input');
    expect(tabs).toHaveLength(2);
    act(() => tabs?.[1]?.click());
    expect(
      host?.querySelector('[data-preview-sheet]')?.getAttribute('data-preview-sheet-name'),
    ).toBe('上周');
    expect(host?.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(host?.querySelector('[data-preview-sheet-truncated]')).toBeNull();
  });

  it('单个工作表且未截断时不摆页签也不摆说明', async () => {
    renderBody('sheet', 'weekly.xlsx', workbook({ 本周: weeklyRows(3) }));
    await until(() => host?.querySelector('[data-preview-sheet]') !== null);
    expect(host?.querySelector('[data-preview-sheet-tabs]')).toBeNull();
    expect(host?.querySelector('[data-preview-sheet-truncated]')).toBeNull();
  });

  it('解析失败落到处理失败档', async () => {
    renderBody('sheet', 'weekly.xlsx', strToU8('PK\u0003\u0004 不是工作簿'));
    await until(() => host?.querySelector('[data-preview-degraded]') !== null);
    expect(
      host?.querySelector('[data-preview-degraded]')?.getAttribute('data-preview-degraded-reason'),
    ).toBe('processing-failed');
  });
});

describe('Word 预览', () => {
  it('转换出的 HTML 按白名单重建：脚本、事件、外链与非位图来源全部去掉，正文文字保留', () => {
    const container = document.createElement('div');
    container.append(
      ...sanitizedDocxNodes(
        [
          '<p onclick="alert(1)">正文<script>alert(2)</script></p>',
          '<p><a href="javascript:alert(3)">链接文字</a></p>',
          '<img src="javascript:alert(4)" onerror="alert(5)">',
          '<img src="data:image/png;base64,AAAA" alt="图" onload="alert(6)">',
          '<img src="data:image/svg+xml;base64,AAAA">',
          '<svg onload="alert(7)"><text>矢量</text></svg>',
          '<table><tr><td colspan="2" style="color:red">格</td><td rowspan="x">乙</td></tr></table>',
        ].join(''),
      ),
    );
    expect(container.querySelector('script, svg, a, style, iframe')).toBeNull();
    const html = container.innerHTML;
    expect(html).not.toMatch(/on(?:click|error|load)=/u);
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('style=');
    const images = container.querySelectorAll('img');
    expect(images).toHaveLength(1);
    expect(images[0]?.getAttribute('src')).toBe('data:image/png;base64,AAAA');
    expect(container.querySelector('td')?.getAttribute('colspan')).toBe('2');
    expect(container.querySelectorAll('td')[1]?.hasAttribute('rowspan')).toBe(false);
    expect(container.textContent).toContain('链接文字');
    expect(container.textContent).toContain('正文');
    expect(container.textContent).not.toContain('矢量');
  });

  it('转换无省略时只画正文，有省略时在正文下方说明', async () => {
    renderBody('docx', 'proposal.docx', docx(paragraph('项目提案正文')));
    await until(() => host?.querySelector('[data-preview-docx]') !== null);
    expect(host?.querySelector('[data-preview-docx] p')?.textContent).toBe('项目提案正文');
    expect(host?.querySelector('[data-preview-docx-degraded]')).toBeNull();
    act(() => root?.unmount());
    host?.remove();

    renderBody('docx', 'proposal.docx', docx(paragraph('带自定义样式', 'FancyStyle')));
    await until(() => host?.querySelector('[data-preview-docx]') !== null);
    expect(host?.querySelector('[data-preview-docx]')?.textContent).toContain('带自定义样式');
    expect(host?.querySelector('[data-preview-docx-degraded]')).not.toBeNull();
  });

  it('不是有效文档时落到处理失败档', async () => {
    renderBody('docx', 'proposal.docx', strToU8('不是文档'));
    await until(() => host?.querySelector('[data-preview-degraded]') !== null);
    expect(
      host?.querySelector('[data-preview-degraded]')?.getAttribute('data-preview-degraded-reason'),
    ).toBe('processing-failed');
  });
});
