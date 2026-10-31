/**
 * 诊断页回放条目与交付口的边界：载荷缺落点、事件不是扩展事件、资料库回了不成形的应答、
 * 拒绝不带错误码。这些分支在正常链路上走不到，但都决定了「坏数据进来时不崩、不冒充成功」。
 */
import { describe, expect, it } from 'vitest';

import type { SessionEvent } from '@topos/core';
import type { PluginPeerAccess } from '@topos/plugin-node-api';

import { ImageLibraryUnavailableError, createImageDelivery } from '@/delivery.js';
import {
  IMAGE_DELIVERED_EVENT_TYPE,
  imageDeliveredReplayEntry,
  imageDeliveredSessionEvent,
  imageGeneratedReplayEntry,
  imageGeneratedSessionEvent,
} from '@/events.js';

const image = { at: 'images/a.png', mediaType: 'image/png', byteLength: 3, prompt: 'p' };
const origin = { workspaceId: 'w', sessionId: 's', runId: 'r' };
const file = {
  name: 'a.png',
  at: 'images/a.png',
  path: '/ws/images/a.png',
  mediaType: 'image/png',
  content: new Uint8Array([1, 2, 3]),
};

function peersAnswering(answer: () => Promise<unknown>): PluginPeerAccess {
  return { call: answer } as unknown as PluginPeerAccess;
}

describe('诊断页回放条目', () => {
  it('生成与交付两类事件都回放成一行，摘要是落点', () => {
    const generated = imageGeneratedReplayEntry(imageGeneratedSessionEvent(image));
    const delivered = imageDeliveredReplayEntry(
      imageDeliveredSessionEvent('images/a.png', [], 'r'),
    );
    expect(generated).toMatchObject({
      kind: 'presented',
      eventType: 'extension',
      display: { summary: 'images/a.png' },
    });
    expect(delivered).toMatchObject({
      kind: 'presented',
      extType: IMAGE_DELIVERED_EVENT_TYPE,
      display: { summary: 'images/a.png' },
    });
  });

  it('载荷没有落点或不是扩展事件时不出行', () => {
    const noAt = {
      type: 'extension',
      extType: IMAGE_DELIVERED_EVENT_TYPE,
      payload: {},
    } as unknown as SessionEvent;
    const notExtension = { type: 'user', text: 'x' } as unknown as SessionEvent;
    expect(imageDeliveredReplayEntry(noAt)).toBeUndefined();
    expect(imageGeneratedReplayEntry(notExtension)).toBeUndefined();
  });

  it('不知道产出轮次时，交付事件不带 runId', () => {
    const event = imageDeliveredSessionEvent('images/a.png', [], undefined);
    expect(event.type === 'extension' ? event.uiPresentation : undefined).not.toHaveProperty(
      'runId',
    );
  });
});

describe('交付口的边界应答', () => {
  it('资料库回了不成形的应答：不崩，只收下成形的帧', async () => {
    const shapeless = createImageDelivery(
      peersAnswering(async () => 'oops'),
      origin,
    );
    const noArray = createImageDelivery(
      peersAnswering(async () => ({ frames: 'x' })),
      origin,
    );
    const mixed = createImageDelivery(
      peersAnswering(async () => ({ frames: [{ type: 'tool.start' }, { notType: 1 }, null] })),
      origin,
    );
    await expect(shapeless(file)).resolves.toEqual([]);
    await expect(noArray(file)).resolves.toEqual([]);
    await expect(mixed(file)).resolves.toEqual([{ type: 'tool.start' }]);
  });

  it('不带错误码的拒绝原样上抛，不冒充成资料库缺席', async () => {
    const failure = new Error('boom');
    const delivery = createImageDelivery(
      peersAnswering(() => Promise.reject(failure)),
      origin,
    );
    const outcome = delivery(file);
    await expect(outcome).rejects.toBe(failure);
    await expect(outcome).rejects.not.toBeInstanceOf(ImageLibraryUnavailableError);
  });
});
