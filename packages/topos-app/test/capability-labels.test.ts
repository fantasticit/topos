import { expect, it } from 'vitest';
import { capabilityBlockLabelOf, capabilityRowsOf } from '@/capability-commands.js';
it('能力名称来自控制面清单，不需要App登记插件标识', () => {
  const metadata = { id: 'third-party', label: 'provider-label' };
  expect(capabilityBlockLabelOf(metadata.id, capabilityRowsOf([metadata]))).toBe(metadata.label);
});
it('未知标识和空名称回退标识，不吞掉能力卡片', () => {
  expect(capabilityBlockLabelOf('unknown')).toBe('unknown');
  expect(capabilityBlockLabelOf('unnamed', capabilityRowsOf([{ id: 'unnamed', label: '' }]))).toBe(
    'unnamed',
  );
});
