/** App 只拥有核心工具映射与通用消费协议；官方插件的完整性归发行目录验收。 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { toolIdentityOf } from '@/agent-identity.js';
import { toolLabelOf } from '@/process-names.js';
import { appPresentations } from '@/ui-extensions.js';

const CORE_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../topos-core/src');

function toolNamesIn(dir: string): readonly string[] {
  const names = new Set<string>();
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      toolNamesIn(full).forEach((name) => names.add(name));
    } else if (entry.name.endsWith('.ts')) {
      const text = readFileSync(full, 'utf8');
      for (const pattern of [
        /_TOOL_NAME = '([A-Za-z_]+)'/g,
        /\n\s+name: '([A-Za-z][A-Za-z_]*)',/g,
        /Tool\(\s*'([A-Za-z][A-Za-z_]*)'/g,
      ]) {
        for (const match of text.matchAll(pattern)) {
          const name = match[1] ?? '';
          if (/^[A-Z][a-zA-Z]*$/.test(name) || /^[a-z]+(_[a-z]+)+$/.test(name)) {
            names.add(name);
          }
        }
      }
    }
  }
  return [...names].sort();
}

describe('核心工具与插件工具的界面消费', () => {
  it('核心实际工具均有映射，审核不依赖任何插件目录或数量', () => {
    const roots = ['tools', 'security'].map((dir) => toolNamesIn(path.join(CORE_SRC, dir)));
    expect(roots.filter((names) => names.length === 0)).toEqual([]);
    const names = [...new Set(roots.flat())];
    expect(names.filter((name) => toolLabelOf(name) === name)).toEqual([]);
    expect(names.filter((name) => toolIdentityOf(name).icon === 'wrench')).toEqual([]);
  });

  it('合成插件的精确工具与动态模式都可消费，撤销后恢复未知工具回退', () => {
    const owner = 'fixture-tool-labels';
    const descriptor = { label: '探针', tone: 'cyan', icon: 'plug', output: 'plain' as const };
    const pattern = {
      prefix: 'fixture__',
      separator: '__',
      labelPrefix: '外部连接',
      tone: 'indigo',
      icon: 'plug',
      output: 'markdown' as const,
    };
    const stop = appPresentations.register(owner, {
      tools: { fixture_exact: descriptor },
      toolPatterns: [pattern],
    });
    try {
      expect(toolIdentityOf('fixture_exact')).toEqual({
        label: descriptor.label,
        tone: descriptor.tone,
        icon: descriptor.icon,
      });
      expect(toolLabelOf('fixture__server__operation')).toBe(
        `${pattern.labelPrefix} · server · operation`,
      );
      expect(toolIdentityOf('fixture__server__operation').icon).toBe(pattern.icon);
    } finally {
      stop();
    }
    expect(toolLabelOf('fixture_exact')).toBe('fixture_exact');
    expect(toolIdentityOf('fixture__server__operation').icon).toBe('wrench');
  });
});
