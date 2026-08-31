import { describe, expect, it } from 'vitest';
import { translateEvent } from '@/view/translate';

describe('插件事件呈现', () => {
  const event = { type: '$unknown' as const, unknownType: 'fixture.event', payload: {} };
  it('注册格式器接管事件，缺失或失败回退未知事件', () => {
    const contribution = {
      id: 'fixture.presentation',
      eventType: 'fixture.event',
      summarize: () => [{ text: 'fixture', tone: 'muted' as const }],
    };
    expect(translateEvent(event, [{ pluginId: 'fixture', contribution }])).toEqual({
      kind: 'plugin-lines',
      lines: [{ text: 'fixture', tone: 'muted' }],
    });
    expect(translateEvent(event, [])).toMatchObject({ kind: 'note', code: 'fixture.event' });
    expect(
      translateEvent(event, [
        {
          pluginId: 'fixture',
          contribution: {
            ...contribution,
            summarize() {
              throw new Error('broken');
            },
          },
        },
      ]),
    ).toMatchObject({ kind: 'note', code: 'fixture.event' });
  });
});
