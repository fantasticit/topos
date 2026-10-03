import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MentionChip } from '@/shared/ui/MentionChip.js';

afterEach(() => {
  cleanup();
});

describe('MentionChip', () => {
  it('kind 与 id 落在 data 属性上', () => {
    render(<MentionChip mention={{ kind: 'expert', id: 'researcher', label: 'researcher' }} />);
    const node = document.querySelector('[data-mention-kind="expert"]');
    expect(node?.getAttribute('data-mention-id')).toBe('researcher');
  });
});
