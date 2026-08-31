import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CapabilityPane } from '@/CapabilityPane.js';
import { loadCapabilities } from '@/capability-commands.js';
import { createFakeHost } from '@/../test/fake-host.js';

afterEach(cleanup);
it('任意插件的能力名称和说明从控制面穿过解析器到真实卡片，不依赖宿主名单', async () => {
  const metadata = {
    id: 'external-feature',
    packageName: '@vendor/feature',
    enabled: true,
    selfEnabled: true,
    label: 'fixture-label',
    description: 'fixture-description',
  };
  const host = createFakeHost();
  host.call = vi.fn(async () => [metadata]);
  const rows = await loadCapabilities(host);
  expect(rows[0]).toMatchObject(metadata);
  render(<CapabilityPane capabilities={rows} />);
  const card = document.querySelector('[data-capability="external-feature"]');
  expect(card?.querySelector('[data-capability-label]')?.textContent).toBe(metadata.label);
  expect(card?.querySelector('[data-capability-description]')?.textContent).toBe(
    metadata.description,
  );
});
it('缺少元数据回退标识，依赖原因使用同份能力清单给出的名称', async () => {
  const prerequisite = {
    id: 'base',
    packageName: '@vendor/base',
    enabled: false,
    selfEnabled: false,
    label: 'fixture-base',
  };
  const dependent = {
    id: 'feature',
    packageName: '@vendor/feature',
    enabled: false,
    selfEnabled: true,
    blockedBy: prerequisite.id,
  };
  render(<CapabilityPane capabilities={[prerequisite, dependent]} />);
  const card = document.querySelector('[data-capability="feature"]');
  expect(card?.querySelector('[data-capability-label]')?.textContent).toBe(dependent.id);
  expect(card?.querySelector('[data-capability-blocker-label]')?.textContent).toBe(
    prerequisite.label,
  );
});
