import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '../../../..');
const METHODS = [
  'external-agent.list',
  'external-agent.upsert',
  'external-agent.remove',
  'external-agent.context-policy',
  'external-agent.incremental-context',
  'external-agent.binding',
  'external-agent.check',
  'external-agent.tasks',
  'external-agent.inspect',
  'external-agent.logs',
  'external-agent.input',
  'external-agent.cancel',
  'external-agent.diff',
  'external-agent.merge',
  'external-agent.read-conversation',
  'external-agent.resume-pending',
  'external-agent.handoffs-pause',
  'external-agent.continuation-pause',
] as const;

describe('External Agent 配置 control 所有权', () => {
  it('Host 源码树不再声明 owner 已接管的旧顶层方法', async () => {
    const hostSource = path.join(ROOT, 'packages/topos-host/src');
    const files = (await readdir(hostSource, { recursive: true })).filter((file) =>
      file.endsWith('.ts'),
    );
    expect(files.length).toBeGreaterThan(100);
    const sources = await Promise.all(
      files.map((file) => readFile(path.join(hostSource, file), 'utf8')),
    );
    for (const method of METHODS) {
      expect(sources.filter((source) => source.includes(`'${method}'`))).toEqual([]);
    }
  });

  it('本插件界面只经平台的本插件 control 调用这些方法，不直接点名宿主', async () => {
    const sources = await Promise.all(
      ['port.ts', 'monitor-port.ts'].map((file) =>
        readFile(
          path.join(ROOT, 'packages/topos-plugin-external-agent/src/surface/data', file),
          'utf8',
        ),
      ),
    );
    for (const source of sources) {
      expect(source).not.toMatch(/\bbridge\.call\(/u);
      for (const method of METHODS) {
        expect(source).not.toMatch(new RegExp(`\\bcall\\(['"]${method}['"]`));
      }
    }
  });
});
