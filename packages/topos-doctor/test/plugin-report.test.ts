import { describe, expect, it } from 'vitest';
import { pluginDiagnosticReports } from '@/plugin-report.js';

describe('插件诊断纯数据呈现', () => {
  it('合法 owner 含冒号时仍按 Host 分组读取，不用标识字符猜索引形态', () => {
    const presentation = { label: '检查', summary: '就绪' };
    expect(pluginDiagnosticReports({ 'probe:provider': { health: { presentation } } })).toEqual([
      { key: 'probe:provider:health', ...presentation },
    ]);
  });
  it('坏分组和声明抛错均保留安全回退，其他诊断仍能读取', () => {
    const presentation = { label: '检查', summary: '就绪' };
    let reads = 0;
    const group = {
      valid: { presentation },
      get broken() {
        reads += 1;
        throw new Error('不得执行');
      },
    };
    const reports = pluginDiagnosticReports({ fixture: group });
    expect(reports).toHaveLength(2);
    expect(reports[1]).toEqual({ key: 'fixture:valid', ...presentation });
    expect(reads).toBe(0);
    expect(pluginDiagnosticReports({ fixture: null })).toHaveLength(1);
    expect(pluginDiagnosticReports({ fixture: [] })).toHaveLength(1);
    const throwing = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('拒绝读取');
        },
      },
    );
    expect(pluginDiagnosticReports({ 'fixture:broken': throwing }, 'flat')).toEqual([
      { ...reports[0], key: 'fixture:broken' },
    ]);
  });
  it('扁平 CLI 与分组 Host 读取同一呈现，排序稳定且原始字段不进入输出', () => {
    const presentation = { label: '检查', summary: '就绪', detail: '已连接' };
    const value = { presentation, count: 3, state: 'running' };
    expect(pluginDiagnosticReports({ fixture: { health: value } })).toEqual(
      pluginDiagnosticReports({ 'fixture:health': value }, 'flat'),
    );
    expect(pluginDiagnosticReports({ fixture: { z: value, a: value } })).toEqual([
      { key: 'fixture:a', ...presentation },
      { key: 'fixture:z', ...presentation },
    ]);
    expect(value).toEqual({ presentation, count: 3, state: 'running' });
  });

  it('缺失、循环、访问器与越界呈现安全降级且不执行访问器或序列化载荷', () => {
    let reads = 0;
    const recursive: Record<string, unknown> = {};
    recursive.self = recursive;
    const accessor = {
      get presentation() {
        reads += 1;
        throw new Error('不得执行');
      },
    };
    const valid = { label: '检查', summary: '就绪' };
    const bad = [
      undefined,
      null,
      recursive,
      accessor,
      { presentation: { ...valid, label: '' } },
      { presentation: { ...valid, summary: 'x'.repeat(1025) } },
      { presentation: { ...valid, detail: 'x'.repeat(4097) } },
      { presentation: { ...valid, summary: '\u001b[31m' } },
    ];
    const fallback = pluginDiagnosticReports({ 'fixture:health': undefined }, 'flat');
    for (const value of bad) {
      expect(pluginDiagnosticReports({ 'fixture:health': value }, 'flat')).toEqual(fallback);
    }
    expect(reads).toBe(0);
    expect(pluginDiagnosticReports()).toEqual([]);
  });
});
