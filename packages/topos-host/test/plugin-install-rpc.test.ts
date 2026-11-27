import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { dispatchControl } from '@/control.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { inspectLocalPlugin } from '@topos/plugin-runtime';
import { withManagementHost } from '@test/plugin-management-support.js';

async function packageAt(home: string) {
  const source = path.join(home, 'input');
  await mkdir(source);
  await writeFile(path.join(source, 'plugin.mjs'), 'throw new Error("不得在检查期间执行");');
  await writeFile(
    path.join(source, 'package.json'),
    JSON.stringify({
      name: '@fixture/rpc-extension',
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'plugin.mjs' },
        capability: {
          key: 'fixture-rpc-extension',
          title: '示例插件甲',
          description: '管理入口测试',
          defaultEnabled: false,
          modelSlots: [],
          dependencies: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
  return source;
}

describe('本地安装公开控制入口', () => {
  it('已装配详情保留依赖声明与真实贡献，不暴露执行路径或伪造授权', async () => {
    await withManagementHost(async (host, home) => {
      const source = await packageAt(home);
      const checked = await inspectLocalPlugin(source, []);
      installPluginCatalog(host, [
        {
          ...checked,
          packageRoot: source,
          source: 'local',
          nativeCapabilities: [],
          state: 'disabled',
        },
      ]);
      const result = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'plugin.details',
        params: { pluginId: checked.manifest.id },
      });
      expect(result).toHaveProperty('result.digest', checked.digest);
      expect(result).toHaveProperty('result.dependencies', []);
      expect(result).toHaveProperty('result.authorization.state', 'unavailable');
      expect(JSON.stringify(result)).not.toContain(source);
    });
  });
  it('检查与确认接到磁盘，回执不泄漏源路径，当前运行目录不冒加活动项', async () => {
    await withManagementHost(async (host, home) => {
      const source = await packageAt(home);
      const call = (method: string, params = {}) =>
        dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
      const checked = await call('plugin.install.inspect', { source });
      expect(checked).toHaveProperty('result.canInstall', true);
      if (!('result' in checked)) {
        throw new Error('未得到检查结果');
      }
      const preview = checked.result as {
        candidateId: string;
        generation: number;
        confirmationToken: string;
      };
      expect(JSON.stringify(checked)).not.toContain(source);
      const result = await call('plugin.install.confirm', preview);
      expect(result).toHaveProperty('result.phase', 'committed');
      expect(
        await call('plugin.install.status', { operationId: preview.candidateId }),
      ).toHaveProperty('result.phase', 'committed');
      expect(await call('plugin.list')).toHaveProperty('result.length', 0);
      const names = (await readdir(path.join(home, 'plugins'))).filter(
        (name) => !name.startsWith('.'),
      );
      expect(names).toHaveLength(1);
      expect(await readFile(path.join(home, 'plugins', names[0]!, 'plugin.mjs'), 'utf8')).toBe(
        'throw new Error("不得在检查期间执行");',
      );
    });
  });

  it('检查信号实际透传，发布草稿只能关联真实检查，内容变化后降为未检查', async () => {
    await withManagementHost(async (host, home) => {
      const source = await packageAt(home);
      const request = {
        jsonrpc: '2.0',
        id: 1,
        method: 'plugin.install.inspect',
        params: { source },
      };
      const aborted = new AbortController();
      aborted.abort();
      expect(await dispatchControl(host, request, aborted.signal)).toHaveProperty(
        'error.data.code',
        'PLUGIN_INSTALL_CANCELLED',
      );
      const checked = await dispatchControl(host, request);
      if (!('result' in checked)) {
        throw new Error('未得到检查结果');
      }
      const preview = checked.result as { candidateId: string };
      const saved = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'plugin.publish-drafts.save',
        params: {
          name: '示例插件甲',
          version: '1.0.0',
          summary: '本地待发布',
          candidateId: preview.candidateId,
          expectedRevision: 0,
        },
      });
      expect(saved).toHaveProperty('result.items.0.validation', 'valid');
      const staging = (await readdir(path.join(home, 'plugins'))).find((name) =>
        name.startsWith('.staging-'),
      )!;
      await writeFile(path.join(home, 'plugins', staging, 'plugin.mjs'), '内容已变更');
      expect(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 3,
          method: 'plugin.publish-drafts.list',
        }),
      ).toHaveProperty('result.items.0.validation', 'not-checked');
    });
  });
});
