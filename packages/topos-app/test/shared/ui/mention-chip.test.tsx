import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { MentionChip } from '@/shared/ui/MentionChip.js';

afterEach(() => {
  cleanup();
});

describe('MentionChip', () => {
  it('kind 与 id 落在 data 属性上', () => {
    render(<MentionChip mention={{ kind: 'skill', id: 'research', label: 'research' }} />);
    const node = document.querySelector('[data-mention-kind="skill"]');
    expect(node?.getAttribute('data-mention-id')).toBe('research');
  });
});
