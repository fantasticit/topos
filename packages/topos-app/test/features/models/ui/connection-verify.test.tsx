/**
 * 添加向导第 1 步「验证并继续」（U24 / S5）与自定义地址识别（U25 / S12）。
 * 判据落在「密钥被拒时有没有写盘、有没有进入第 2 步」与「请求带了什么」上，不断言文案。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ModelAddDialog } from '@/features/models/ui/model-add-dialog.js';

afterEach(cleanup);

type Answer = (params: Record<string, unknown>) => unknown;

function renderWizard(answers: Record<string, Answer>, initialProviderId?: string) {
  const run = vi.fn(async (method: string, params: Record<string, unknown> = {}) => {
    const answer = answers[method];
    if (answer !== undefined) {
      return answer(params);
    }
    if (method === 'model.catalog.probe') {
      return { entries: [], catalogVersion: '2026-10-30' };
    }
    return method === 'model.channel.upsert' ? { id: 'new-channel' } : [];
  });
  render(
    <ModelAddDialog
      channels={[]}
      models={[]}
      currentModelId={null}
      purposeOptions={[]}
      run={run}
      initialProviderId={initialProviderId}
      onClose={vi.fn()}
      onReadFailed={vi.fn()}
      onReadSucceeded={vi.fn()}
    />,
  );
  return run;
}

const called = (run: ReturnType<typeof renderWizard>, method: string) =>
  run.mock.calls.filter(([name]) => name === method);
const connect = () => document.querySelector<HTMLButtonElement>('[data-model-connect]')!;
const verifyState = () =>
  document.querySelector('[data-model-verify]')?.getAttribute('data-model-verify');

async function fillDeepSeekKey(user: ReturnType<typeof userEvent.setup>) {
  await user.type(document.querySelector('[data-model-api-key]')!, 'sk-test');
  await user.click(connect());
}

it.each(['auth', 'quota-exhausted', 'network'])(
  '探测结论 %s 停在第 1 步：不读目录、不写盘，输入保留',
  async (category) => {
    const user = userEvent.setup();
    const run = renderWizard({ 'model.channel.probe': () => ({ status: 'failed', category }) });
    await fillDeepSeekKey(user);
    await waitFor(() => expect(verifyState()).toBe('failed'));
    expect(called(run, 'model.catalog.probe')).toHaveLength(0);
    expect(called(run, 'model.channel.upsert')).toHaveLength(0);
    expect(document.querySelector<HTMLInputElement>('[data-model-api-key]')!.value).toBe('sk-test');
  },
);

it('探测带上预设的线上形状、凭证头与探测模型；通过后才读目录', async () => {
  const user = userEvent.setup();
  const run = renderWizard(
    { 'model.channel.probe': () => ({ status: 'connected' }) },
    'zhipu-coding-plan',
  );
  await fillDeepSeekKey(user);
  await waitFor(() => expect(called(run, 'model.catalog.probe')).toHaveLength(1));
  expect(called(run, 'model.channel.probe')[0]![1]).toMatchObject({
    protocol: 'anthropic-messages',
    credentialHeader: 'authorization',
    apiKey: 'sk-test',
    remoteModelId: expect.any(String),
  });
  expect(called(run, 'model.catalog.probe')[0]![1]).toMatchObject({
    protocol: 'anthropic-messages',
    credentialHeader: 'authorization',
  });
});

it('非凭据类失败（如限流）不拦路，照常进入读目录', async () => {
  const user = userEvent.setup();
  const run = renderWizard({
    'model.channel.probe': () => ({ status: 'failed', category: 'rate-limit' }),
  });
  await fillDeepSeekKey(user);
  await waitFor(() => expect(called(run, 'model.catalog.probe')).toHaveLength(1));
});

it('改动密钥清掉上一次的失败结论', async () => {
  const user = userEvent.setup();
  renderWizard({ 'model.channel.probe': () => ({ status: 'failed', category: 'auth' }) });
  await fillDeepSeekKey(user);
  await waitFor(() => expect(verifyState()).toBe('failed'));
  await user.type(document.querySelector('[data-model-api-key]')!, 'x');
  expect(verifyState()).toBeUndefined();
});

async function fillCustom(user: ReturnType<typeof userEvent.setup>, url: string) {
  await user.click(document.querySelector('[data-model-provider="custom"]')!);
  await user.type(document.querySelector('[data-model-channel-name]')!, '本地服务');
  await user.type(document.querySelector('[data-model-channel-base-url]')!, url);
  await user.type(document.querySelector('[data-model-api-key]')!, 'k');
  await user.click(connect());
}

it('自定义地址探测失败后给出识别建议；采用后按建议地址与形状重新探测', async () => {
  const user = userEvent.setup();
  const probes: Record<string, unknown>[] = [];
  const run = renderWizard({
    'model.channel.probe': (params) => {
      probes.push(params);
      return probes.length === 1
        ? { status: 'failed', category: 'not-found' }
        : { status: 'connected' };
    },
    'model.endpoint.detect': () => ({
      label: 'Anthropic Messages',
      baseUrl: 'http://127.0.0.1:9',
      protocol: 'anthropic-messages',
    }),
  });
  await fillCustom(user, 'http://127.0.0.1:9/api');
  await waitFor(() =>
    expect(document.querySelector('[data-model-verify-suggestion]')).not.toBeNull(),
  );
  expect(called(run, 'model.catalog.probe')).toHaveLength(0);
  await user.click(document.querySelector('[data-model-verify-adopt]')!);
  await waitFor(() => expect(called(run, 'model.catalog.probe')).toHaveLength(1));
  expect(probes[1]).toMatchObject({
    baseUrl: 'http://127.0.0.1:9',
    protocol: 'anthropic-messages',
  });
  expect(called(run, 'model.catalog.probe')[0]![1]).toMatchObject({
    baseUrl: 'http://127.0.0.1:9',
    protocol: 'anthropic-messages',
  });
});

it('识别不出时提示一次，再点按 OpenAI 兼容继续', async () => {
  const user = userEvent.setup();
  const run = renderWizard({
    'model.channel.probe': () => ({ status: 'failed', category: 'not-found' }),
    'model.endpoint.detect': () => ({}),
  });
  await fillCustom(user, 'http://127.0.0.1:9/v1');
  await waitFor(() =>
    expect(document.querySelector('[data-model-verify-unrecognized]')).not.toBeNull(),
  );
  expect(called(run, 'model.catalog.probe')).toHaveLength(0);
  await user.click(connect());
  await waitFor(() => expect(called(run, 'model.catalog.probe')).toHaveLength(1));
  expect(called(run, 'model.endpoint.detect')).toHaveLength(1);
  /* 缺省形状即 OpenAI 兼容（宿主按缺省处理）。 */
  expect(called(run, 'model.catalog.probe')[0]![1]?.['protocol']).not.toBe('anthropic-messages');
});

it('本机程序按就绪程度排序，只有已装且已登录的带就绪标记', async () => {
  renderWizard({
    'model.catalog.local-providers': () => [
      { id: 'missing-one', name: 'A', description: 'a', installed: false },
      { id: 'signed-out', name: 'B', description: 'b', installed: true, signedIn: false },
      { id: 'ready-one', name: 'C', description: 'c', installed: true, signedIn: true },
    ],
  });
  await waitFor(() =>
    expect(document.querySelector('[data-model-provider="ready-one"]')).not.toBeNull(),
  );
  const order = [...document.querySelectorAll('[data-model-provider]')]
    .map((node) => node.getAttribute('data-model-provider'))
    .filter((id) => ['missing-one', 'signed-out', 'ready-one'].includes(id!));
  expect(order).toEqual(['ready-one', 'signed-out', 'missing-one']);
  const readyMarks = [...document.querySelectorAll('[data-provider-ready]')].map((node) =>
    node.closest('[data-model-provider]')?.getAttribute('data-model-provider'),
  );
  expect(readyMarks).toEqual(['ready-one']);
});

it('有核实过密钥页的预设给出「获取 API 密钥」入口，自定义没有', async () => {
  const user = userEvent.setup();
  renderWizard({});
  expect(document.querySelector('[data-model-key-link]')?.getAttribute('href')).toMatch(/^https:/u);
  await user.click(document.querySelector('[data-model-provider="custom"]')!);
  expect(document.querySelector('[data-model-key-link]')).toBeNull();
});
