import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ArtifactFileIdentity } from '@/features/conversation/ui/transcript/ArtifactFileIdentity.js';

afterEach(cleanup);

describe('产出文件身份区', () => {
  it.each([
    ['quarterly-review.pptx', 'presentation'],
    ['contract.pdf', 'pdf'],
    ['ledger.xlsx', 'spreadsheet'],
    ['metrics.csv', 'csv'],
    ['screen.svg', 'image'],
    ['src/answer.ts', 'code'],
    ['sources.zip', 'archive'],
    ['payload.unknown', 'file'],
  ] as const)('%s 使用 %s 文件语义', (name, type) => {
    const { container } = render(<ArtifactFileIdentity name={name} bytes={1024} change="added" />);

    expect(
      container.querySelector('[data-artifact-file-icon]')?.getAttribute('data-file-type'),
    ).toBe(type);
    expect(container.querySelector('[data-artifact-file-name]')?.getAttribute('title')).toBe(name);
  });

  it('名称与元信息是两个独立区域，长名称不会吞掉状态', () => {
    const { container } = render(
      <ArtifactFileIdentity
        name="a/very-long-enterprise-quarterly-review-deck.pptx"
        bytes={8192}
        change="modified"
        outdated
      />,
    );

    expect(container.querySelector('[data-artifact-file-copy]')).not.toBeNull();
    expect(container.querySelector('[data-artifact-file-name]')).not.toBeNull();
    expect(container.querySelector('[data-artifact-file-meta]')).not.toBeNull();
    expect(container.querySelectorAll('[data-artifact-file-meta-item]')).toHaveLength(4);
  });
});
