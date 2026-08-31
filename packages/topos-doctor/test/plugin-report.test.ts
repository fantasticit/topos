import { describe, expect, it } from 'vitest';
import { pluginDiagnosticReports } from '@/plugin-report.js';

describe('插件诊断纯数据呈现', () => {
  it('缺少呈现的诊断仍在可见摘要里标明精确归属，而不是只留机器索引', () => {
    const key = '@probe/legacy:health';
    const reports = pluginDiagnosticReports({ [key]: { state: 'raw-private-value' } }, 'flat');
    expect(reports).toHaveLength(1);
    expect(reports[0]?.summary).toContain(key);
    expect(reports[0]?.summary).not.toContain('raw-private-value');
  });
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
    expect(reports.find((one) => one.key === 'fixture:valid')).toEqual({
      key: 'fixture:valid',
      ...presentation,
    });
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
    expect(pluginDiagnosticReports({ 'fixture:broken': throwing }, 'flat')).toEqual(
      pluginDiagnosticReports({ 'fixture:broken': undefined }, 'flat'),
    );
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
      { presentation: { ...valid, summary: '\u001b[31m' } },
    ];
    const fallback = pluginDiagnosticReports({ 'fixture:health': undefined }, 'flat');
    for (const value of bad) {
      expect(pluginDiagnosticReports({ 'fixture:health': value }, 'flat')).toEqual(fallback);
    }
    expect(reads).toBe(0);
    expect(pluginDiagnosticReports()).toEqual([]);
  });

  it('不合规的可选详情只丢详情，仍保留有效的名称与摘要', () => {
    const base = { label: '连接检查', summary: '已连接 3 项' };
    for (const detail of ['x'.repeat(4097), '\u001b[31m', '', 42]) {
      expect(
        pluginDiagnosticReports({ fixture: { health: { presentation: { ...base, detail } } } }),
      ).toEqual([{ key: 'fixture:health', ...base }]);
    }
  });

  it('摘要与详情中的自然换行折成空格，不丢事实也不伪造报告行', () => {
    const presentation = { label: '连接检查', summary: '本地\r\n已连接', detail: '第一项\n第二项' };
    const snapshot = { presentation: { ...presentation } };
    expect(pluginDiagnosticReports({ fixture: { health: snapshot } })).toEqual([
      {
        key: 'fixture:health',
        label: presentation.label,
        summary: '本地 已连接',
        detail: '第一项 第二项',
      },
    ]);
    expect(snapshot.presentation).toEqual(presentation);
  });

  it('详情的属性读取失败只降级详情，不执行访问器或丢失摘要', () => {
    const base = { label: '连接检查', summary: '可用' };
    const presentation = new Proxy(base, {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'detail') {
          throw new Error('详情读取失败');
        }
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    expect(pluginDiagnosticReports({ fixture: { health: { presentation } } })).toEqual([
      { key: 'fixture:health', ...base },
    ]);
  });

  it('折行不放宽控制字符与长度边界，归属标识也不能注入报告行', () => {
    const base = { label: '连接检查', summary: '可用' };
    const key = 'fixture\nowner:health\u2028check\u2029\u0085\u009b31m';
    const fallback = pluginDiagnosticReports({ [key]: undefined }, 'flat');
    expect(fallback[0]?.key).toBe(key);
    expect(fallback[0]?.summary).not.toMatch(/[\n\u007f-\u009f\u2028\u2029]/u);
    expect(fallback[0]?.summary).toContain(
      'fixture\\nowner:health\\u2028check\\u2029\\u0085\\u009b31m',
    );
    const labelBreak = { ...base, label: '连接\u2028检查' };
    const control = { ...base, summary: '就绪\u001b[31m' };
    const oversized = { ...base, summary: `${'\n'.repeat(1024)}已连接` };
    for (const presentation of [labelBreak, control, oversized]) {
      expect(pluginDiagnosticReports({ [key]: { presentation } }, 'flat')).toEqual(fallback);
    }
    const normalized = pluginDiagnosticReports({
      fixture: { health: { presentation: { ...base, summary: '一\u0085二\u2028三\u2029四' } } },
    });
    expect(normalized[0]?.summary).toBe('一 二 三 四');
  });
});

describe('诊断的可读顺序', () => {
  it('按名称的中文顺序跨插件排序，更改包名不改变不同名称的顺序', () => {
    const probe = { presentation: { label: '探针', summary: '已连接' } };
    const schedule = { presentation: { label: '定时任务', summary: '就绪' } };
    const skills = { presentation: { label: '技能', summary: '就绪' } };
    const first = pluginDiagnosticReports({
      a: { health: probe },
      z: { health: schedule, catalog: skills },
    });
    const renamed = pluginDiagnosticReports({
      z: { health: probe },
      a: { health: schedule, catalog: skills },
    });
    const labels = [schedule, skills, probe].map((one) => one.presentation.label);
    expect(first.map((one) => one.label)).toEqual(labels);
    expect(renamed.map((one) => one.label)).toEqual(labels);
    expect(
      pluginDiagnosticReports(
        { 'a:health': probe, 'z:health': schedule, 'z:catalog': skills },
        'flat',
      ),
    ).toEqual(first);
  });
});
