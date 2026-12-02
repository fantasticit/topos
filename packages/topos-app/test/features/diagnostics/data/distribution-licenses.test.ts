import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { DISTRIBUTION_LICENSES } from '@/features/diagnostics/data/distribution-licenses.js';

it('品牌图形许可通过现有随包声明入口保留原始全文', () => {
  const expected = {
    'provider-branding-apache': 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
    'provider-branding-mit': 'add9d7531d1b21646317a8958e38fc727506fa39d24bdecb44154d943c82753a',
  };
  for (const [key, digest] of Object.entries(expected)) {
    const entry = DISTRIBUTION_LICENSES.find((one) => one.key === key);
    expect(entry).toBeDefined();
    expect(createHash('sha256').update(entry!.text).digest('hex')).toBe(digest);
  }
  expect(
    DISTRIBUTION_LICENSES.find((one) => one.key === 'provider-branding-notice')?.text.length,
  ).toBeGreaterThan(0);
  expect(DISTRIBUTION_LICENSES.filter((one) => one.key.startsWith('font-'))).toHaveLength(3);
});
