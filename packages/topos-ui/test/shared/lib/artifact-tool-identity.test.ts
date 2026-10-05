import { describe, expect, it } from 'vitest';

import { processIdentityOf, toolIdentityOf } from '@/shared/lib/agent-identity.js';
import { toolLabelOf } from '@/shared/lib/process-names.js';

const LEGACY_IDENTITIES = {
  artifact_draft: { tone: 'amber', icon: 'pen-line' },
  artifact_publish: { tone: 'green', icon: 'package-check' },
  artifact_search: { tone: 'green', icon: 'package-search' },
  artifact_read: { tone: 'green', icon: 'package-open' },
} as const;

describe('Artifact 工具展示身份', () => {
  it('无回执的 v1 历史仍走四项 legacy fallback', () => {
    for (const [name, expected] of Object.entries(LEGACY_IDENTITIES)) {
      expect(toolLabelOf(name)).not.toBe(name);
      expect(toolIdentityOf(name)).toMatchObject(expected);
    }
  });

  it('行上的持久展示快照优先于同名工具的 legacy v1 fallback', () => {
    expect(
      processIdentityOf({
        kind: 'tool',
        name: 'artifact_search',
        uiPresentation: { title: '历史快照', tone: 'blue', icon: 'puzzle' },
      }),
    ).toEqual({ label: '历史快照', tone: 'blue', icon: 'puzzle' });
  });
});
