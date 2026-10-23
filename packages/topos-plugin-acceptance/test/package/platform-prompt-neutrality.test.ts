/**
 * 平台里两处「人看得见的纯文本」不得点名具体插件的功能。
 *
 * 这两条原先住在宿主与核心各自的测试树里，词表（具体功能的名字）就是插件知识，
 * 按 `control/rules/plugin-boundary.md` 的「测试归属」搬到验收包。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const PACKAGES = path.resolve(import.meta.dirname, '../../..');

describe('平台文本不点名插件功能', () => {
  it('宿主人设提示词原文只留变量占位，不含任何插件功能的名字', () => {
    const raw = readFileSync(path.join(PACKAGES, 'topos-host/prompts/05-persona.md'), 'utf8');
    expect(raw).toContain('{{pluginInternalTerms}}');
    expect(raw).not.toMatch(/子代理|派生运行|工作项/u);
  });

  it('核心的运行存储理由表所在源文件里没有任何具体功能的名字', () => {
    const source = readFileSync(
      path.join(PACKAGES, 'topos-core/src/scope/runtime-access.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/资料库|工作项|自动化/u);
  });
});
