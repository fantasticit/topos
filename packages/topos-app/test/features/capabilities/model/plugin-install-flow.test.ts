import { describe, expect, it, vi } from 'vitest';
import { PluginInstallFlow } from '@/features/capabilities/model/plugin-install-flow.js';

const preview = {
  candidateId: 'candidate-1',
  generation: 3,
  confirmationToken: 'token-1',
  title: '扩展',
  version: '1.0.0',
  digest: 'sha256:abc',
  canInstall: true,
  dependencies: [],
  declarations: { tools: 0, controls: 0, surfaces: [] },
  issues: [],
  optionalIssues: [],
  scope: 'data-home',
  source: 'local',
  defaultEnabled: true,
  effect: 'restart-required',
  pluginId: 'fixture-extension',
};
const receipt = {
  operationId: 'candidate-1',
  pluginId: 'fixture-extension',
  phase: 'committed',
  title: '扩展',
  version: '1.0.0',
  digest: 'sha256:abc',
  activation: 'restart-required',
  source: 'local',
};

describe('插件安装界面状态机', () => {
  it('未确认不能安装；重复提交只调用一次且只提交确认身份', async () => {
    let finish!: (value: unknown) => void;
    const call = vi.fn(async (method: string) =>
      method.endsWith('inspect')
        ? preview
        : new Promise((resolve) => {
            finish = resolve;
          }),
    );
    const flow = new PluginInstallFlow({ call });
    await flow.confirm();
    expect(call).not.toHaveBeenCalled();
    await flow.inspect('/tmp/plugin-content');
    const submitted = flow.confirm();
    await flow.confirm();
    expect(call).toHaveBeenCalledTimes(2);
    expect(call.mock.calls.at(-1)).toEqual([
      'plugin.install.confirm',
      { candidateId: 'candidate-1', generation: 3, confirmationToken: 'token-1' },
    ]);
    finish(receipt);
    await submitted;
    expect(flow.getSnapshot().receipt?.phase).toBe('committed');
  });

  it('检查途中取消后清理晚到候选，不呈现过期预览', async () => {
    let finish!: (value: unknown) => void;
    const call = vi.fn(async (method: string) =>
      method.endsWith('inspect')
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : { ...receipt, phase: 'cancelled' },
    );
    const flow = new PluginInstallFlow({ call });
    const checking = flow.inspect('/tmp/plugin-content');
    await flow.cancel();
    finish(preview);
    await checking;
    expect(call).toHaveBeenCalledWith('plugin.install.cancel', { operationId: 'candidate-1' });
    expect(flow.getSnapshot().preview).toBeUndefined();
    expect(flow.getSnapshot().phase).toBe('idle');
  });

  it('确认应答丢失保留候选，回读账本后才认定结果', async () => {
    const call = vi.fn(async (method: string) => {
      if (method.endsWith('inspect')) {
        return preview;
      }
      if (method.endsWith('confirm')) {
        throw new Error('disconnected');
      }
      return receipt;
    });
    const flow = new PluginInstallFlow({ call });
    await flow.inspect('/tmp/plugin-content');
    await flow.confirm();
    expect(flow.getSnapshot().phase).toBe('uncertain');
    expect(flow.getSnapshot().receipt).toBeUndefined();
    await flow.reconcile();
    expect(call).toHaveBeenCalledWith('plugin.install.status', { operationId: 'candidate-1' });
    expect(flow.getSnapshot().receipt?.phase).toBe('committed');
  });

  it('阻断检查不可确认；非提交回执不能当作成功', async () => {
    const call = vi.fn(async (method: string) =>
      method.endsWith('inspect')
        ? { ...preview, canInstall: false }
        : { ...receipt, phase: 'rolled-back' },
    );
    const flow = new PluginInstallFlow({ call });
    await flow.inspect('/tmp/plugin-content');
    await flow.confirm();
    expect(call).toHaveBeenCalledTimes(1);
    await flow.reconcile();
    expect(flow.getSnapshot().phase).toBe('result');
    expect(flow.getSnapshot().receipt?.phase).toBe('rolled-back');
  });
});

describe('插件安装取消互斥', () => {
  it('取消回执返回之前不能再次确认', async () => {
    let finish!: (value: unknown) => void;
    const call = vi.fn(async (method: string) => {
      if (method.endsWith('inspect')) {
        return preview;
      }
      if (method.endsWith('confirm')) {
        return receipt;
      }
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const flow = new PluginInstallFlow({ call });
    await flow.inspect('/tmp/plugin-content');
    const cancelling = flow.cancel();
    await flow.confirm();
    expect(call.mock.calls.filter(([method]) => method === 'plugin.install.confirm')).toHaveLength(
      0,
    );
    finish({ ...receipt, phase: 'cancelled' });
    await cancelling;
    expect(flow.getSnapshot().phase).toBe('idle');
  });
});

it('更新与卸载沿用冻结候选确认，排队操作可以撤销', async () => {
  const call = vi.fn(async (method: string) => {
    if (method.endsWith('inspect')) {
      return preview;
    }
    return { ...receipt, phase: method.endsWith('cancel') ? 'cancelled' : 'queued' };
  });
  const flow = new PluginInstallFlow({ call });
  await flow.inspect('/tmp/update.zip', 'upgrade');
  expect(call).toHaveBeenCalledWith('plugin.upgrade.inspect', { source: '/tmp/update.zip' });
  await flow.confirm();
  expect(flow.getSnapshot().receipt?.phase).toBe('queued');
  await flow.cancel();
  expect(call).toHaveBeenCalledWith('plugin.install.cancel', { operationId: 'candidate-1' });
  expect(flow.getSnapshot().phase).toBe('idle');
  await flow.inspect('fixture-extension', 'uninstall');
  expect(call).toHaveBeenCalledWith('plugin.uninstall.inspect', { pluginId: 'fixture-extension' });
});
