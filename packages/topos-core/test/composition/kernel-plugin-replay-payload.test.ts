import { describe, expect, it } from 'vitest';
import {
  extensionReplayPayloadOf,
  registerExtensionReplayPayload,
} from '@/extension/replay-payload';
import { retainBuiltinReplayPayload } from '@/composition/kernel-plugin-replay-payload';

describe('插件重放载荷共享引用', () => {
  it('同owner同实现只在最后一个持有者释放时卸载，异owner与异实现拒绝', () => {
    const event = {
      type: 'extension' as const,
      extType: 'fixture.replay',
      payload: { private: 'secret' },
    };
    const project = () => ({ visible: true });
    const first = retainBuiltinReplayPayload('fixture', event.extType, project);
    const second = retainBuiltinReplayPayload('fixture', event.extType, project);
    try {
      expect(extensionReplayPayloadOf(event)).toEqual({ visible: true });
      expect(() => retainBuiltinReplayPayload('other', event.extType, project)).toThrow();
      expect(() =>
        retainBuiltinReplayPayload('fixture', event.extType, () => ({ changed: true })),
      ).toThrow();
      expect(() => registerExtensionReplayPayload(event.extType, project)).toThrow();
      first();
      first();
      expect(extensionReplayPayloadOf(event)).toEqual({ visible: true });
    } finally {
      first();
      second();
    }
    expect(extensionReplayPayloadOf(event)).toBeUndefined();
    const next = retainBuiltinReplayPayload('fixture', event.extType, () => ({ next: true }));
    next();
  });
});
