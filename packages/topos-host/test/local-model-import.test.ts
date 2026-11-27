import { mkdir, readFile, symlink, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withModelHost } from '@/../test/model-test-support.js';
import { ModelExchange } from '@/model-exchange.js';
import { scanLocalModelSources } from '@/local-model-import.js';

describe('本机静态模型配置', () => {
  it('读取白名单 JSON 并只回脱敏预览，不执行 helper；不支持的协议明确标注', async () => {
    await withModelHost(async (host, home) => {
      await mkdir(join(home, '.claude'), { recursive: true });
      await writeFile(
        join(home, '.claude/settings.json'),
        JSON.stringify({
          env: {
            ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
            ANTHROPIC_API_KEY: 'private-static',
            ANTHROPIC_MODEL: 'remote',
          },
          apiKeyHelper: 'must-not-execute',
        }),
      );
      await mkdir(join(home, '.config/opencode'), { recursive: true });
      await writeFile(
        join(home, '.config/opencode/opencode.json'),
        JSON.stringify({
          provider: {
            local: {
              npm: '@ai-sdk/openai-compatible',
              options: { baseURL: 'http://127.0.0.1:9/v1', apiKey: 'private-static' },
              models: { remote: { name: '模型甲' } },
            },
          },
        }),
      );
      const exchange = new ModelExchange(host.process.docs, host.userId);
      const result = await scanLocalModelSources({ home, env: {} }, exchange);
      expect(JSON.stringify(result)).not.toContain('private-static');
      expect(result).toMatchObject([
        { source: 'claude-code', status: 'unsupported-protocol' },
        { source: 'opencode', status: 'ready' },
        { source: 'codex', status: 'missing' },
      ]);
      const ready = result.find((one) => one.source === 'opencode')!;
      expect(ready.drafts).toHaveLength(1);
      expect(await readFile(join(home, '.claude/settings.json'), 'utf8')).toContain(
        'must-not-execute',
      );
    });
  });

  it('确认前原文件变化必须重新扫描；动态认证、TOML、符号链接不当静态密钥导入', async () => {
    await withModelHost(async (host, home) => {
      const root = join(home, '.config/opencode');
      await mkdir(root, { recursive: true });
      const file = join(root, 'opencode.json');
      const value = {
        provider: {
          local: {
            npm: '@ai-sdk/openai-compatible',
            options: { baseURL: 'http://127.0.0.1:9/v1', apiKey: 'static-a' },
            models: { remote: {} },
          },
        },
      };
      await writeFile(file, JSON.stringify(value));
      const exchange = new ModelExchange(host.process.docs, host.userId);
      const scan = await scanLocalModelSources({ home, env: {} }, exchange);
      const draft = scan.find((one) => one.source === 'opencode')!.drafts[0]!;
      await writeFile(file, JSON.stringify({ ...value, changed: true }));
      await expect(
        exchange.confirm(draft.draftId, { includeCredentials: true, defaultProfileRef: 'remote' }),
      ).rejects.toMatchObject({ code: 'MODEL_IMPORT_SOURCE_CHANGED' });
      await mkdir(join(home, '.codex'), { recursive: true });
      await writeFile(join(home, '.codex/config.toml'), 'model = "remote"');
      await writeFile(join(home, 'target.json'), JSON.stringify(value));
      await symlink(join(home, 'target.json'), join(root, 'opencode.jsonc'));
      value.provider.local.options.apiKey = '{env:PRIVATE_TOKEN}';
      await writeFile(file, JSON.stringify(value));
      const next = await scanLocalModelSources({ home, env: {} }, exchange);
      expect(next.find((one) => one.source === 'opencode')).toMatchObject({
        status: 'needs-input',
        drafts: [],
      });
      expect(next.find((one) => one.source === 'codex')).toMatchObject({
        status: 'unsupported-format',
        drafts: [],
      });
      await rm(file);
      const linked = await scanLocalModelSources({ home, env: {} }, exchange);
      expect(linked.find((one) => one.source === 'opencode')).toMatchObject({
        status: 'read-error',
        drafts: [],
      });
    });
  });
});
