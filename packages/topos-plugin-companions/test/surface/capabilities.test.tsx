// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CapabilitySettings } from '@/surface/CapabilitySettings.js';
import { ProfileView } from '@/surface/ProfileView.js';
import { createPort } from '@/surface/port.js';
import { createCompanionControl } from '@/control.js';
import { fixture } from '@/../test/fixture.js';
import type { Companion } from '@/types.js';

afterEach(cleanup);
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
const computed = window.getComputedStyle.bind(window);
window.getComputedStyle = (element) => computed(element);
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }),
});

it('真实能力页编辑经公开控制入口只写当前伙伴，禁用项不能开启，恢复清除偏好', async () => {
  const f = fixture();
  f.context.agent!.listTools = async () => [
    { id: 'Read', name: '读取文件', available: true, toolNames: ['Read'] },
    { id: 'Bash', name: '执行命令', available: true, toolNames: ['Bash'] },
    { id: 'Write', name: '写入文件', available: false, toolNames: ['Write'] },
  ];
  const control = createCompanionControl();
  let rejectWrite = true;
  const call = async (method: string, params = {}) => {
    if (method === 'companions.update' && rejectWrite) {
      rejectWrite = false;
      throw new Error('受控保存失败');
    }
    return control.handle(f.context, method, params);
  };
  const create = (requestId: string) =>
    call('companions.create', {
      name: requestId,
      definitionId: 'role',
      requestId,
    }) as Promise<Companion>;
  const a = await create('a');
  const b = await create('b');
  const port = createPort(
    {
      call: async () => undefined,
      callControl: call as never,
      onLocation: () => () => undefined,
    },
    'w1',
  );
  render(
    <ProfileView
      port={port}
      companion={a}
      view="capabilities"
      navigate={() => undefined}
      refreshed={async () => undefined}
    />,
  );
  const command = await screen.findByRole('switch', { name: '执行命令' });
  const unavailable = screen.getByRole('switch', { name: '写入文件' }) as HTMLButtonElement;
  expect(unavailable.disabled).toBe(true);
  fireEvent.click(command);
  const retry = await screen.findByRole('button', { name: /重\s*试/u }, { timeout: 3000 });
  expect(port.editingState().dirty).toBe(true);
  expect(((await call('companions.get', { id: a.id })) as Companion).toolNames).toBeUndefined();
  fireEvent.click(retry);
  await waitFor(
    async () => {
      const current = (await call('companions.get', { id: a.id })) as Companion;
      expect(current.toolNames).toEqual(['Read']);
    },
    { timeout: 3000 },
  );
  expect(((await call('companions.get', { id: b.id })) as Companion).toolNames).toBeUndefined();
  // 非法控制调用也不能开启全局禁用项。
  await expect(
    call('companions.update', {
      id: a.id,
      name: a.name,
      expectedRevision: 2,
      tools: ['Write'],
      requestId: 'forbidden',
    }),
  ).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' });
  fireEvent.click(screen.getByRole('button', { name: '恢复跟随全局' }));
  await waitFor(
    async () => {
      expect(((await call('companions.get', { id: a.id })) as Companion).toolNames).toBeUndefined();
    },
    { timeout: 3000 },
  );
});

it('目录读取失败不冒充空集合，重试后可编辑且不隐式保存', async () => {
  const callControl = vi
    .fn()
    .mockRejectedValueOnce(new Error('目录失败'))
    .mockResolvedValue([{ id: 'Read', name: '读取文件', available: true, toolNames: ['Read'] }]);
  const onChange = vi.fn();
  const port = createPort({ call: async () => null, callControl }, 'w1');
  render(<CapabilitySettings port={port} tools={null} onChange={onChange} />);
  fireEvent.click(await screen.findByRole('button', { name: /重\s*试/u }));
  const read = await screen.findByRole('switch', { name: '读取文件' });
  expect(callControl).toHaveBeenCalledTimes(2);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(read);
  expect(onChange).toHaveBeenCalledWith([]);
});
