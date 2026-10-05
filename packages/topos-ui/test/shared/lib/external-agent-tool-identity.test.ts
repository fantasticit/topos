import { describe, expect, it } from 'vitest';

import { processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

const LEGACY_IDENTITIES = {
  external_agent_list: { tone: 'violet', icon: 'bot' },
  external_agent_dispatch: { tone: 'violet', icon: 'bot' },
  external_agent_send: { tone: 'violet', icon: 'messages-square' },
  external_agent_inspect: { tone: 'violet', icon: 'telescope' },
  external_agent_wait: { tone: 'violet', icon: 'hourglass' },
  external_agent_cancel: { tone: 'violet', icon: 'circle-stop' },
} as const;

describe('External Agent 工具展示身份', () => {
  it('无回执的 v1 历史仍走六项 legacy fallback', () => {
    for (const [name, expected] of Object.entries(LEGACY_IDENTITIES)) {
      expect(toolLabelOf(name)).not.toBe(name);
      expect(toolIdentityOf(name)).toMatchObject(expected);
    }
  });

  it('行上的持久展示快照优先于同名工具的 legacy v1 fallback', () => {
    expect(
      processIdentityOf({
        kind: 'tool',
        name: 'external_agent_list',
        uiPresentation: { title: '历史快照', tone: 'blue', icon: 'puzzle' },
      }),
    ).toEqual({ label: '历史快照', tone: 'blue', icon: 'puzzle' });
  });
});
