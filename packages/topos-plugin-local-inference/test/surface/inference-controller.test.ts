import { expect, it, vi } from 'vitest';
import { InferenceController } from '@/surface/inference-controller.js';
it('读取配置不探测网络，显式检查后才读模型，拉取绑定真实操作身份', async () => {
  const callControl = vi.fn(async (method: string) => {
    if (method === 'inference.read') {
      return { revision: 2, endpoint: 'http://127.0.0.1:11434' };
    }
    if (method === 'inference.models') {
      return [{ name: 'model', size: 1024 }];
    }
    if (method === 'inference.pull') {
      return { operationId: 'job', phase: 'pulling' };
    }
    return { operationId: 'job', phase: 'cancelled', model: 'model', progress: {} };
  });
  const controller = new InferenceController({ callControl });
  await controller.read();
  expect(callControl).toHaveBeenCalledTimes(1);
  await controller.probe();
  expect(controller.getSnapshot().models?.[0]?.name).toBe('model');
  await controller.pull('model');
  expect(callControl).toHaveBeenCalledWith('inference.pull', { model: 'model', confirm: true });
  await controller.cancel();
  expect(callControl).toHaveBeenLastCalledWith('inference.cancel', { operationId: 'job' });
  expect(controller.getSnapshot().job?.phase).toBe('cancelled');
});
it('修改地址后清除旧服务模型，修订冲突不伪造保存成功', async () => {
  const callControl = vi.fn(async (method: string) => {
    if (method === 'inference.read') {
      return { revision: 3, endpoint: 'http://127.0.0.1:11434' };
    }
    if (method === 'inference.models') {
      return [{ name: 'old' }];
    }
    throw new Error('conflict');
  });
  const controller = new InferenceController({ callControl });
  await controller.read();
  await controller.probe();
  expect(await controller.configure('http://127.0.0.1:11435')).toBe(false);
  expect(callControl).toHaveBeenCalledWith('inference.configure', {
    revision: 3,
    endpoint: 'http://127.0.0.1:11435',
  });
  expect(controller.getSnapshot().config?.revision).toBe(3);
  expect(controller.getSnapshot().error).toBeTruthy();
});
it('取消后不接受迟到的拉取中快照，重新读取恢复服务持有的活动身份', async () => {
  let finish!: (value: unknown) => void;
  const callControl = vi.fn(async (method: string) => {
    if (method === 'inference.read') {
      return {
        revision: 1,
        endpoint: 'http://127.0.0.1:11434',
        activePull: { operationId: 'active', phase: 'pulling' },
      };
    }
    if (method === 'inference.status') {
      return new Promise((resolve) => {
        finish = resolve;
      });
    }
    return { operationId: 'active', phase: 'cancelled' };
  });
  const controller = new InferenceController({ callControl });
  await controller.read();
  expect(controller.getSnapshot().job?.operationId).toBe('active');
  const status = controller.status();
  await controller.cancel();
  finish({ operationId: 'active', phase: 'pulling' });
  await status;
  expect(controller.getSnapshot().job?.phase).toBe('cancelled');
});
