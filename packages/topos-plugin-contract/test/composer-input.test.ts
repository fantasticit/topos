import { expect, it } from 'vitest';
import { parseComposerInputTicket, parseSurfacePlatformRequest } from '@/index.js';

it('条件回填仅接受完整的同版本凭证与有界纯文本', () => {
  const ticket = { draftId: 'draft', revision: 2, capture: 1, from: 1, to: 3 };
  expect(parseComposerInputTicket(ticket)).toEqual(ticket);
  expect(parseSurfacePlatformRequest('composer.captureInput', {})).not.toBeNull();
  expect(parseSurfacePlatformRequest('composer.captureInput', { workspaceId: 'other' })).toBeNull();
  expect(
    parseSurfacePlatformRequest('composer.applyInput', { ticket, text: '插入正文' }),
  ).not.toBeNull();
  for (const value of [
    { ...ticket, from: 5 },
    { ...ticket, revision: -1 },
    { ...ticket, capture: 1.5 },
    { ...ticket, owner: 'other' },
  ]) {
    expect(parseComposerInputTicket(value)).toBeNull();
  }
  for (const input of [
    { ticket, text: 'a'.repeat(32001) },
    { ticket, text: {} },
    { ticket, text: '正文', send: true },
  ]) {
    expect(parseSurfacePlatformRequest('composer.applyInput', input)).toBeNull();
  }
});

it('打开输入框模型菜单只接受空载荷，不让界面指定或改写所选模型', () => {
  expect(parseSurfacePlatformRequest('composer.openModelMenu', {})).toEqual({
    capability: 'composer.openModelMenu',
    input: {},
  });
  expect(parseSurfacePlatformRequest('composer.openModelMenu', { modelId: 'other' })).toBeNull();
});

it('暂停发送只接受一个布尔开关，不能借它写草稿或指定别的插件', () => {
  expect(parseSurfacePlatformRequest('composer.holdSend', { held: true })).toEqual({
    capability: 'composer.holdSend',
    input: { held: true },
  });
  expect(parseSurfacePlatformRequest('composer.holdSend', { held: false })).toEqual({
    capability: 'composer.holdSend',
    input: { held: false },
  });
  for (const input of [{}, { held: 'yes' }, { held: true, pluginId: 'other' }]) {
    expect(parseSurfacePlatformRequest('composer.holdSend', input)).toBeNull();
  }
});
