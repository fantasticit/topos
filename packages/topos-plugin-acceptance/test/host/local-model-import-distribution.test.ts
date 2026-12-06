import { mkdir, readFile, writeFile, rm, mkdtemp, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { withModelHost } from '@host-test/model-test-support.js';
import { dispatchControl } from '@/control.js';
import { readModelDoc } from '@/model-doc.js';
import type { LocalModelSourceResult } from '@/local-model-import.js';
import { loadLocalModelSources } from '@/local-model-import-sources.js';

async function rpc(
  host: Parameters<typeof dispatchControl>[0],
  method: string,
  params: Record<string, unknown> = {},
) {
  const response = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  if ('error' in response) {
    throw Object.assign(new Error(response.error.message), response.error.data);
  }
  return response.result;
}
describe('发行静态模型来源接线', () => {
  it('真实发行声明经RPC导入，保留协议摘要、环境覆盖和确认事务', async () => {
    await withModelHost(async (host, home) => {
      await mkdir(join(home, '.claude'));
      await writeFile(
        join(home, '.claude/settings.json'),
        JSON.stringify({
          env: {
            ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
            ANTHROPIC_MODEL: 'summary-model',
            ANTHROPIC_API_KEY: 'private-summary',
          },
        }),
      );
      await mkdir(join(home, '.codex'));
      await writeFile(
        join(home, '.codex/config.toml'),
        'model = "remote"\n[model_providers.gw]\nbase_url = "http://127.0.0.1:9/v1"\nwire_api = "responses"\n',
      );
      const config = join(home, 'custom-config');
      const data = join(home, 'custom-data');
      await mkdir(join(config, 'opencode'), { recursive: true });
      await mkdir(join(data, 'opencode'), { recursive: true });
      Object.assign(host.env, { XDG_CONFIG_HOME: config, XDG_DATA_HOME: data });
      await writeFile(
        join(config, 'opencode/opencode.json'),
        JSON.stringify({
          provider: {
            local: {
              npm: '@ai-sdk/openai-compatible',
              options: { baseURL: 'http://127.0.0.1:9/v1' },
              models: { remote: {} },
            },
          },
        }),
      );
      await writeFile(
        join(data, 'opencode/auth.json'),
        JSON.stringify({ local: { type: 'api', key: 'private-auth' } }),
      );
      const scan = (await rpc(host, 'model.local-import.scan', {
        home: '/untrusted',
        env: { XDG_CONFIG_HOME: '/untrusted' },
      })) as LocalModelSourceResult[];
      expect(scan).toMatchObject([
        {
          source: 'claude-code',
          // 平台已有 Messages 传输层：静态端点与凭据齐全的摘要型来源直接可导入。
          status: 'ready',
          configuration: {
            endpoint: 'http://127.0.0.1:9',
            models: ['summary-model'],
            hasCredential: true,
          },
        },
        { source: 'opencode', status: 'ready' },
        { source: 'codex', status: 'unsupported-protocol' },
      ]);
      expect(JSON.stringify(scan)).not.toContain('private-');
      await rpc(host, 'model.exchange.confirm', {
        draftId: scan[1]!.drafts[0]!.draftId,
        includeCredentials: true,
        defaultProfileRef: 'remote',
      });
      const doc = await readModelDoc(host.process.docs);
      expect(doc.profiles).toHaveLength(1);
      expect(doc.profiles[0]!.remoteModelId).toBe('remote');
      expect(Object.values(doc.channelSecrets)).toContain('private-auth');
      await rm(join(config, 'opencode/opencode.json'));
      await writeFile(join(config, 'opencode/opencode.jsonc'), '{}');
      expect(
        ((await rpc(host, 'model.local-import.scan')) as LocalModelSourceResult[])[1],
      ).toMatchObject({ status: 'unsupported-format', drafts: [] });
    });
  });
  it('发行dist声明与唯一来源字节一致，加载不依赖cwd且缺失显式失败', async () => {
    const distribution = new URL(
      '../../../../distribution/topos-model-import-sources.json',
      import.meta.url,
    );
    const staged = new URL(
      '../../../topos-host/dist/local-model-import-sources.json',
      import.meta.url,
    );
    expect(await readFile(staged, 'utf8')).toBe(await readFile(distribution, 'utf8'));
    expect((await loadLocalModelSources()).map((source) => source.id)).toEqual([
      'claude-code',
      'opencode',
      'codex',
    ]);
    const root = await mkdtemp(join(tmpdir(), 'topos-import-distribution-'));
    try {
      // 在发行模块旁保留依赖解析路径，只把资源加载位置搬出仓库。
      const loader = await readFile(
        new URL('../../../topos-host/dist/local-model-import-sources.js', import.meta.url),
        'utf8',
      );
      const schema = pathToFileURL(
        fileURLToPath(
          new URL('../../../topos-host/dist/local-model-import-schema.js', import.meta.url),
        ),
      ).href;
      await writeFile(
        join(root, 'loader.mjs'),
        loader
          .replace('./local-model-import-schema.js', schema)
          .replace(/\/\/# sourceMappingURL=.*/u, ''),
      );
      await cp(staged, join(root, 'local-model-import-sources.json'));
      const module = await import(pathToFileURL(join(root, 'loader.mjs')).href);
      expect(
        (await module.loadLocalModelSources()).map((source: { id: string }) => source.id),
      ).toEqual(['claude-code', 'opencode', 'codex']);
      await rm(join(root, 'local-model-import-sources.json'));
      await expect(module.loadLocalModelSources()).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
