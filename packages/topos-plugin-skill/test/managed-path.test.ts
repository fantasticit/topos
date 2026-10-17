import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { assertInsideManagedRoot } from '@/managed-path.js';

const root = path.resolve('/managed/skills');

describe('受管目录包含守卫', () => {
  it('根之内的子目录放行', () => {
    expect(() => assertInsideManagedRoot(root, path.join(root, 'review'))).not.toThrow();
  });

  it.each([
    ['根本身', root],
    ['根的上一级', path.dirname(root)],
    ['根的兄弟目录', path.join(path.dirname(root), 'other')],
    ['以根名为前缀的兄弟目录', `${root}-evil`],
  ])('%s 拒绝', (_label, target) => {
    expect(() => assertInsideManagedRoot(root, target)).toThrowError(
      expect.objectContaining({ code: 'CONTRACT' }),
    );
  });
});
