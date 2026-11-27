import { expect, it } from 'vitest';
import { PROTOCOL_MAJOR_VERSION, PROTOCOL_MINOR_VERSION } from '@topos/core/protocol';
import { parseTaskFile, taskFileDigest } from '@/task-file.js';

function file() {
  return {
    format: 'topos-task',
    version: { major: 1, minor: 0 },
    protocol: { major: PROTOCOL_MAJOR_VERSION, minor: PROTOCOL_MINOR_VERSION },
    exportedAt: 1,
    tasks: [
      {
        key: 'one',
        origin: { workspaceId: 'old', sessionId: 'original' },
        messages: [{ key: 'm', role: 'user', text: '保留正文' }],
        evidence: [],
      },
    ],
    blobs: [],
  };
}
it('拒绝断代、重复身份与缺少附件清单的输入', () => {
  const data = file();
  expect(parseTaskFile(JSON.stringify(data)).tasks).toHaveLength(1);
  expect(() =>
    parseTaskFile(JSON.stringify({ ...data, version: { major: 9, minor: 0 } })),
  ).toThrow();
  expect(() =>
    parseTaskFile(JSON.stringify({ ...data, tasks: [...data.tasks, ...data.tasks] })),
  ).toThrow();
  data.tasks[0]!.messages[0] = {
    ...data.tasks[0]!.messages[0]!,
    attachments: [{ blobKey: 'missing' }],
  } as (typeof data.tasks)[0]['messages'][0];
  expect(() => parseTaskFile(JSON.stringify(data))).toThrow();
});

it('附件必须同时符合声明长度、规范编码与内容摘要', () => {
  const data = file();
  const bytes = Buffer.from('本机附件');
  const valid = {
    key: 'blob',
    bytes: bytes.length,
    sha256: taskFileDigest(bytes),
    base64: bytes.toString('base64'),
  };
  expect(parseTaskFile(JSON.stringify({ ...data, blobs: [valid] })).blobs).toHaveLength(1);
  for (const bad of [
    { ...valid, bytes: 1 },
    { ...valid, base64: '!!' },
    { ...valid, sha256: '0'.repeat(64) },
  ]) {
    expect(() => parseTaskFile(JSON.stringify({ ...data, blobs: [bad] }))).toThrow();
  }
});
