/**
 * **真转换**：只在本机探测得到 LibreOffice 时跑（design §八）。
 *
 * 没有 CI，这条只在装了 LibreOffice 的开发机上有意义；在哪台机器、哪个版本上跑过，
 * 记进 `openspec/changes/topos-office-render/tasks.md` 的验收记录。探测用的就是产线那一份
 * `locateSoffice`，不另写一套。
 */
import { accessSync, constants, existsSync, readdirSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createProcessContext, type ProcessContext } from '@topos/core';

import { locateSoffice } from '@/locate.js';
import { createProcessDocumentRenderer } from '@/process-renderer.js';

import { chineseFontDocx, twoPageDocx } from './support/fixtures.js';

const located = locateSoffice({
  platform: process.platform,
  env: process.env,
  homedir: homedir(),
  isExecutable: (file) => {
    try {
      accessSync(file, constants.X_OK);
      return statSync(file).isFile();
    } catch {
      return false;
    }
  },
  listDir: (dir) => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  },
});
const sofficeFound = located.kind === 'found';
if (!sofficeFound) {
  process.stdout.write(
    '[document-render] 本机未探测到 LibreOffice，真转换用例跳过（不算通过也不算失败）。\n',
  );
}

describe.runIf(sofficeFound)('真转换（本机 LibreOffice）', () => {
  let home = '';
  let context: ProcessContext;

  beforeAll(async () => {
    home = await mkdtemp(path.join(tmpdir(), 'topos-real-soffice-'));
    context = createProcessContext({ home });
  });

  afterAll(async () => {
    context.dispose();
    await rm(home, { recursive: true, force: true });
  });

  it('两页 docx 在受限环境里转成 PDF 并渲染出两页 PNG', async () => {
    const renderer = createProcessDocumentRenderer({
      home,
      homedir: homedir(),
      docs: context.docs,
      runner: context.runner,
      sandbox: context.sandbox,
    });
    const status = await renderer.status();
    expect(status).toMatchObject({ available: true });

    const result = await renderer.render({
      name: 'fixture.docx',
      bytes: twoPageDocx(),
      maxPages: 20,
    });
    expect(result.totalPages).toBe(2);
    expect(result.pages.map((page) => page.page)).toEqual([1, 2]);
  }, 180_000);

  it.runIf(
    process.platform === 'darwin' &&
      existsSync('/System/Library/Fonts/Supplemental/Arial Unicode.ttf'),
  )(
    '中文 DOCX 转换时嵌入真实中文字体',
    async () => {
      const renderer = createProcessDocumentRenderer({
        home,
        homedir: homedir(),
        docs: context.docs,
        runner: context.runner,
        sandbox: context.sandbox,
      });
      const pdf = await renderer.toPdf({ name: 'chinese.docx', bytes: chineseFontDocx() });
      expect(Buffer.from(pdf).toString('latin1')).toMatch(/\/FontName\/[A-Z]{6}\+ArialUnicodeMS/u);
    },
    180_000,
  );
});
