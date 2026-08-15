/**
 * 现场收集（tasks 6.3 / 6.4 / 6.5）。
 *
 * 这里测的是三样**会在真实主机上出岔子**的东西：跨度文件在不在、工作区里有什么、
 * 版本从哪儿读。都用真临时目录，不打桩文件系统——打了桩，"目录不存在时会不会崩"
 * 这类问题就只能靠祈祷。
 */
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { PROTOCOL_MAJOR_VERSION, PROTOCOL_MINOR_VERSION } from '@topos/core/protocol';
import { afterEach, describe, expect, it } from 'vitest';

import {
  collectSession,
  collectSpans,
  collectWorkspaceFiles,
  coreVersion,
  versionFacts,
} from '@/report/collect.js';
import { createRedactor } from '@/report/redact.js';
import { CLI_VERSION } from '@/version.js';

const redactor = createRedactor(['zzk-test-credential-not-real-0000']);
const dirs: string[] = [];

function tempDir(): string {
  const made = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-report-')));
  dirs.push(made);
  return made;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('跨度记录', () => {
  it('文件不存在如实报"没产出"，而不是让整份现场失败', async () => {
    const collected = await collectSpans(path.join(tempDir(), 'spans.jsonl'), redactor);

    expect(collected.facts).toEqual({ present: false, count: 0, records: [] });
  });

  it('逐行读，坏行跳过并计数——一行坏的不该带垮整份现场', async () => {
    const file = path.join(tempDir(), 'spans.jsonl');
    fs.writeFileSync(file, '{"name":"a","durationMs":3}\n{ 这不是 JSON\n\n{"name":"b"}\n');

    const collected = await collectSpans(file, redactor);

    expect(collected.facts.records).toEqual([{ name: 'a', durationMs: 3 }, { name: 'b' }]);
    expect([collected.facts.present, collected.facts.count, collected.omitted]).toEqual([
      true,
      2,
      1,
    ]);
  });
});

describe('工作区清单', () => {
  function workspaceWith(files: Readonly<Record<string, string>>): string {
    const root = path.join(tempDir(), 'files');
    for (const [relative, contents] of Object.entries(files)) {
      const full = path.join(root, relative);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, contents);
    }
    return root;
  }

  it('缺省只给路径、字节数与摘要，**没有正文**', async () => {
    const root = workspaceWith({ 'notes.txt': 'canary-file-body' });

    const facts = await collectWorkspaceFiles('ws', root, false, redactor);

    expect(facts.files.map((each) => [each.path, each.bytes])).toEqual([['notes.txt', 16]]);
    expect(facts.files[0]).not.toHaveProperty('content');
    expect(facts.includesContents).toBe(false);
    expect(JSON.stringify(facts)).not.toContain('canary-file-body');
  });

  it('摘要是内容的 sha256：同内容同摘要，改一个字节就变', async () => {
    const same = await collectWorkspaceFiles(
      'ws',
      workspaceWith({ 'a.txt': 'x' }),
      false,
      redactor,
    );
    const also = await collectWorkspaceFiles(
      'ws',
      workspaceWith({ 'b.txt': 'x' }),
      false,
      redactor,
    );
    const other = await collectWorkspaceFiles(
      'ws',
      workspaceWith({ 'a.txt': 'y' }),
      false,
      redactor,
    );

    expect(same.files[0]?.sha256).toBe(also.files[0]?.sha256);
    expect(same.files[0]?.sha256).not.toBe(other.files[0]?.sha256);
    expect(same.files[0]?.sha256).toHaveLength(64);
  });

  it('递归、按路径排序，且路径一律相对工作区根', async () => {
    const root = workspaceWith({ 'z.txt': '1', 'sub/a.txt': '2', 'sub/deep/b.txt': '3' });

    const facts = await collectWorkspaceFiles('ws', root, false, redactor);

    expect(facts.files.map((each) => each.path)).toEqual(['sub/a.txt', 'sub/deep/b.txt', 'z.txt']);
    expect(facts.files.every((each) => !path.isAbsolute(each.path))).toBe(true);
  });

  it('`--include-files` 才带正文，且正文照样过脱敏', async () => {
    const root = workspaceWith({ 'notes.txt': '用了 zzk-test-credential-not-real-0000' });

    const facts = await collectWorkspaceFiles('ws', root, true, redactor);

    expect(facts.includesContents).toBe(true);
    expect(facts.files[0]?.content).not.toContain('zzk-test-credential-not-real-0000');
  });

  it('二进制文件不导出正文：一堆乱码只会把归档撑大', async () => {
    const root = path.join(tempDir(), 'files');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, 'blob.bin'), Buffer.from([0x01, 0x00, 0x02]));

    const facts = await collectWorkspaceFiles('ws', root, true, redactor);

    expect(facts.files[0]).not.toHaveProperty('content');
    expect(facts.files[0]?.bytes).toBe(3);
  });

  it('工作区文件根压根不存在时给出空清单，而不是崩掉', async () => {
    const facts = await collectWorkspaceFiles('ws', path.join(tempDir(), 'nope'), false, redactor);

    expect([facts.fileCount, facts.totalBytes, facts.files]).toEqual([0, 0, []]);
  });

  it('总字节数是各文件之和', async () => {
    const facts = await collectWorkspaceFiles(
      'ws',
      workspaceWith({ 'a.txt': '12345', 'b.txt': '123' }),
      false,
      redactor,
    );

    expect(facts.totalBytes).toBe(8);
  });
});

describe('版本信息（tasks 6.5）', () => {
  it('报得出 core 的包版本——它没有把版本放在转出面上，只能读清单', () => {
    expect(coreVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('协议主次版本一并报出：收到归档的人要靠它判断这份现场出自哪一版', () => {
    const facts = versionFacts();

    expect([facts.cli, facts.protocolMajor, facts.protocolMinor]).toEqual([
      CLI_VERSION,
      PROTOCOL_MAJOR_VERSION,
      PROTOCOL_MINOR_VERSION,
    ]);
    expect([facts.node, facts.platform, facts.arch]).toEqual([
      process.version,
      process.platform,
      process.arch,
    ]);
  });
});

describe('会话事件的收集', () => {
  it('未登记的事件类型整条不进归档，但计数如实', () => {
    const collected = collectSession(
      's1',
      2,
      [
        { seq: 1, value: { type: 'user.message', text: '你好' } },
        { seq: 2, value: { type: 'future.event' } as never },
      ],
      redactor,
    );

    expect(collected.facts.events.map((each) => each.seq)).toEqual([1]);
    expect([collected.facts.eventCount, collected.facts.segmentCount, collected.omitted]).toEqual([
      1, 2, 1,
    ]);
  });
});
