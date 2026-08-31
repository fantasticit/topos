import { createKernelPluginRegistry, type ProcessContext } from '@topos/core';
import { describe, expect, it, vi } from 'vitest';

import { createHostPluginRuntime } from '@/plugin-runtime';

const process = Object.freeze({ level: 'process' }) as unknown as ProcessContext;

describe('host 通用插件运行时', () => {
  it('目录提供者没有匹配资源时仍保留可经 JSON 传输的结果信封', async () => {
    const registrar = createKernelPluginRegistry();
    registrar.forPlugin('with-resource').addControlMethod({
      name: 'image',
      catalog: 'avatar',
      run: () => ({ url: 'data:image/png;base64,YQ==' }),
    });
    registrar.forPlugin('without-resource').addControlMethod({
      name: 'image',
      catalog: 'avatar',
      run: () => undefined,
    });
    const runtime = createHostPluginRuntime({ process, adapters: {}, registrar });
    const received = JSON.parse(JSON.stringify(await runtime.catalog('avatar', {})));
    expect(received).toEqual([
      { owner: 'with-resource', items: { url: 'data:image/png;base64,YQ==' } },
      { owner: 'without-resource', items: null },
    ]);
  });
  it('仅统计贡献不产生诊断，同时保留诊断原始事实与归档', async () => {
    const registrar = createKernelPluginRegistry();
    const plugin = registrar.forPlugin('fixture');
    plugin.addDiagnostic({ id: 'statistics', statistics: () => ({ calls: { total: 2 } }) });
    plugin.addDiagnostic({ id: 'health', collect: () => ({ state: 'running' }) });
    const runtime = createHostPluginRuntime({ process, adapters: {}, registrar });
    expect(await runtime.diagnostics()).toEqual({ fixture: { health: { state: 'running' } } });
    expect(registrar.diagnostics[0]?.contribution.statistics?.([])).toEqual({
      calls: { total: 2 },
    });
  });
  it('目录查询只执行显式标记的只读方法，保留canonical owner', async () => {
    const registrar = createKernelPluginRegistry();
    const hidden = vi.fn();
    registrar.forPlugin('fixture').addControlMethod({ name: 'hidden', run: hidden });
    registrar.forPlugin('fixture').addControlMethod({
      name: 'list',
      catalog: 'assets',
      run: (_context, params) => [params.scope],
    });
    const runtime = createHostPluginRuntime({ process, adapters: {}, registrar });
    expect(await runtime.catalog('assets', { scope: 'one' })).toEqual([
      { owner: 'fixture', items: ['one'] },
    ]);
    expect(await runtime.catalog('missing', {})).toEqual([]);
    expect(hidden).not.toHaveBeenCalled();
  });
  it('诊断资源与归档按注册所有者隔离，明确空选择不导出其他插件数据', async () => {
    const registrar = createKernelPluginRegistry();
    const archive = vi.fn(() => ({ data: { records: [1] }, resourceCount: 1 }));
    registrar.forPlugin('fixture').addDiagnostic({
      id: 'records',
      collect: () => ({}),
      targets: () => [{ resourceId: 'one', label: '资源' }],
      archive,
    });
    const runtime = createHostPluginRuntime({ process, adapters: {}, registrar });
    expect(await runtime.diagnosticTargets([])).toEqual([
      { owner: 'fixture', resourceId: 'one', label: '资源' },
    ]);
    expect((await runtime.diagnosticArchive({}, [])).plugins).toEqual({});
    expect(archive).not.toHaveBeenCalled();
    const result = await runtime.diagnosticArchive({ fixture: ['one'] }, []);
    expect(result.plugins).toEqual({ fixture: { records: { records: [1] } } });
    expect(result.resourceCount).toBe(1);
  });
  it('消费控制、process 生命周期、诊断与能力贡献，不认识具体插件', async () => {
    const registrar = createKernelPluginRegistry();
    const plugin = registrar.forPlugin('fixture');
    const dispose = vi.fn();
    plugin.addCapability({ id: 'fixture', requires: [] });
    plugin.addControlMethod({ name: 'echo', run: (_context, params) => params });
    plugin.addProcessLifecycle({ id: 'worker', install: () => dispose });
    plugin.addDiagnostic({ id: 'health', collect: () => ({ state: 'running' }) });
    const runtime = createHostPluginRuntime({
      process,
      adapters: Object.freeze({ marker: 1 }),
      registrar,
    });

    expect(await runtime.dispatchControl('fixture.echo', { value: 1 })).toEqual({ value: 1 });
    expect(runtime.capabilities().map((one) => one.id)).toEqual(['fixture']);
    expect(await runtime.diagnostics()).toEqual({ fixture: { health: { state: 'running' } } });
    const installed = await runtime.installProcesses();
    await installed.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('未知控制方法 fail-closed', async () => {
    const runtime = createHostPluginRuntime({
      process,
      adapters: Object.freeze({}),
      registrar: createKernelPluginRegistry(),
    });

    await expect(runtime.dispatchControl('missing.call', {})).rejects.toThrow();
  });
});
