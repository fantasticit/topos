/**
 * `composer.openModelMenu`：插件界面只能请平台打开输入框自带的模型菜单，由用户自己挑；菜单没挂出来时
 * 如实回「没打开」，`composer.draft` 的答复同步说出此刻有没有可打开的菜单，界面据此决定摆不摆入口。
 */
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { performHostingRequest, isHostingRequest } from '@/app/routing/plugin-surface-hosting.js';
import { draftAnswerOf, type ComposerAddress } from '@/features/conversation/index.js';
import { ComposerModel } from '@/features/models/ui/ComposerModel.js';
import type { ListedModel } from '@/platform/host/contracts/model-listings.js';

afterEach(cleanup);

const model: ListedModel = {
  id: 'p',
  channelId: 'c',
  channelDisplayName: '来源甲',
  displayName: '模型甲',
  remoteModelId: 'remote',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  available: true,
  references: [],
};

it('承载请求按调用方输入框打开模型菜单，并如实回报是否打开', async () => {
  const request = { capability: 'composer.openModelMenu', input: {} } as const;
  expect(isHostingRequest(request)).toBe(true);
  const openModelMenu = vi.fn(() => true);
  const composer = { draft: () => null, annotate: () => undefined, openModelMenu };
  await expect(performHostingRequest('示例插件甲', { composer }, request)).resolves.toEqual({
    accepted: true,
  });
  expect(openModelMenu).toHaveBeenCalledOnce();
  await expect(
    performHostingRequest(
      '示例插件甲',
      { composer: { ...composer, openModelMenu: () => false } },
      request,
    ),
  ).resolves.toEqual({ accepted: false });
  await expect(performHostingRequest('示例插件甲', {}, request)).rejects.toThrow();
});

it('模型菜单挂出来时登记打开入口，调用即展开；卸下后入口随之撤销', () => {
  const unbind = vi.fn();
  let opener: (() => void) | undefined;
  const bindOpen = vi.fn((open: () => void) => {
    opener = open;
    return unbind;
  });
  const view = render(
    <ComposerModel
      models={[model]}
      currentModelId="p"
      onSelect={() => undefined}
      onConfigure={() => undefined}
      bindOpen={bindOpen}
    />,
  );
  const trigger = view.container.querySelector('[data-composer-model]')!;
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  act(() => opener?.());
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  view.unmount();
  expect(unbind).toHaveBeenCalled();
});

it('没有可选模型时不登记打开入口', () => {
  const bindOpen = vi.fn(() => () => undefined);
  render(
    <ComposerModel
      models={[]}
      currentModelId={null}
      onSelect={() => undefined}
      onConfigure={() => undefined}
      bindOpen={bindOpen}
    />,
  );
  expect(bindOpen).not.toHaveBeenCalled();
});

it('草稿答复说出此刻有没有可打开的模型菜单', () => {
  const address: ComposerAddress = {
    annotate: () => undefined,
    engine: { owner: '示例插件甲', engineId: '示例引擎甲', ref: 'r' },
    modelMenuAvailable: () => true,
  };
  expect(draftAnswerOf(address, '示例插件甲')).toMatchObject({ modelMenu: true });
  expect(
    draftAnswerOf({ ...address, modelMenuAvailable: () => false }, '示例插件甲'),
  ).toMatchObject({
    modelMenu: false,
  });
});
