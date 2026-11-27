import { expect, it } from 'vitest';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import {
  readAbout,
  readComponentVersions,
  readLicenses,
  installAboutAccess,
} from '@/about/components.js';
import { HOST_VERSION } from '@/version.js';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

it('组件版本和许可只来自真实发行事实；桥缺席保持缺失', async () => {
  await withLocalHost(async (host) => {
    const before = await readAbout(host);
    expect(before.appVersion).toBeNull();
    expect(before.hostVersion).toBe(HOST_VERSION);
    expect(before.updateSource.status).toBe('not-connected');
    expect((await readLicenses(host)).issues).not.toEqual([]);
    installAboutAccess(host, {
      applicationVersion: async () => '2.3.4',
      licenses: async () => [
        {
          key: 'distribution',
          title: '发行许可',
          sourceLabel: '随包许可',
          licenseId: 'MIT',
          text: '实际随包文本',
        },
      ],
    });
    expect((await readComponentVersions(host)).components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'application', version: '2.3.4', status: 'available' }),
        expect.objectContaining({ key: 'host', version: HOST_VERSION, status: 'available' }),
      ]),
    );
    expect((await readLicenses(host)).entries).toHaveLength(1);
  });
});

it('坏组件和缺许可隔离，不让单个贡献覆盖发行版本或抹掉其他组件', async () => {
  const registry = createPluginContributionRegistry();
  registry.register({ id: 'sample-a', version: '1', generation: 1 }, 'diagnostic', 'metadata', {
    offline: true,
    components: async () => [
      null,
      undefined,
      { key: 'host', title: '可选组件', version: null, status: 'available' },
    ],
    licenses: async () => [{ key: 'license', title: '许可', sourceLabel: '发行', text: '' }],
  });
  await withLocalHost(
    async (host) => {
      const result = await readComponentVersions(host);
      expect(result.components.filter((entry) => entry.key === 'host')).toHaveLength(1);
      expect(result.issues).toHaveLength(3);
      const licenses = await readLicenses(host);
      expect(licenses.entries).toEqual([]);
      expect(licenses.issues).toHaveLength(2);
    },
    { pluginContributions: registry },
  );
});
