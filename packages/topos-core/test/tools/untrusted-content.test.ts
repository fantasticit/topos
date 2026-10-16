import { describe, expect, it } from 'vitest';

import { untrustedContentNote } from '@/extension/index';
import { untrustedContentNote as direct } from '@/tools/untrusted-content';

describe('外部内容前缀', () => {
  it('扩展入口转出的就是唯一那一份，且是单独一行的非空句子', () => {
    const note = untrustedContentNote();

    expect(untrustedContentNote).toBe(direct);
    expect(note.trim()).toBe(note);
    expect(note.length).toBeGreaterThan(0);
    expect(note.includes('\n')).toBe(false);
  });
});
