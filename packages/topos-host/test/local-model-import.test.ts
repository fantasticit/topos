import { mkdir, readFile, symlink, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { withModelHost } from '@/../test/model-test-support.js';
import { ModelExchange } from '@/model-exchange.js';
import { scanLocalModelSources } from '@/local-model-import.js';
import { parseLocalModelSources } from '@/local-model-import-schema.js';
import { readModelDoc } from '@/model-doc.js';

const sources = parseLocalModelSources({
  version: 1,
  sources: [
    {
      id: 'source-a',
      label: '应用甲',
      files: [
        { id: 'config', root: { home: ['.source-a'] }, name: 'settings.json', format: 'json' },
      ],
      mapping: {
        kind: 'summary',
        file: 'config',
        protocol: 'messages',
        endpoint: [['env', 'ENDPOINT']],
        models: [['env', 'MODEL']],
        credential: [['env', 'TOKEN']],
        dynamic: ['${'],
      },
    },
    {
      id: 'source-b',
      label: '应用乙',
      files: [
        {
          id: 'config',
          root: { env: 'CONFIG_ROOT', home: ['.config'], suffix: ['source-b'] },
          name: 'settings.json',
          format: 'json',
        },
        {
          id: 'fallback',
          root: { home: ['.config', 'source-b'] },
          name: 'settings.jsonc',
          format: 'opaque',
        },
        { id: 'auth', root: { home: ['.data', 'source-b'] }, name: 'auth.json', format: 'json' },
      ],
      mapping: {
        kind: 'entries',
        file: 'config',
        entries: ['providers'],
        protocol: { path: ['adapter'], equals: 'compatible' },
        endpoint: [['options', 'endpoint']],
        credential: [['options', 'token']],
        dynamic: ['{env:', '{file:'],
        name: ['name'],
        models: ['models'],
        modelName: ['name'],
        auth: { file: 'auth', type: ['type'], equals: 'api', key: ['key'] },
      },
    },
    {
      id: 'source-c',
      label: '应用丙',
      files: [
        { id: 'config', root: { home: ['.source-c'] }, name: 'config.txt', format: 'opaque' },
      ],
    },
  ],
});

describe('本机静态模型配置', () => {
  it('读取白名单 JSON 并只回脱敏预览，不执行 helper；不支持的协议明确标注', async () => {
    await withModelHost(async (host, home) => {
      await mkdir(join(home, '.source-a'), { recursive: true });
      await writeFile(
        join(home, '.source-a/settings.json'),
        JSON.stringify({
          env: {
            ENDPOINT: 'http://127.0.0.1:9',
            TOKEN: 'private-static',
            MODEL: 'remote',
          },
          apiKeyHelper: 'must-not-execute',
        }),
      );
      await mkdir(join(home, '.config/source-b'), { recursive: true });
      await writeFile(
        join(home, '.config/source-b/settings.json'),
        JSON.stringify({
          providers: {
            local: {
              adapter: 'compatible',
              options: { endpoint: 'http://127.0.0.1:9/v1', token: 'private-static' },
              models: { remote: { name: '模型甲' } },
            },
          },
        }),
      );
      const exchange = new ModelExchange(host.process.docs, host.userId);
      const result = await scanLocalModelSources({ home, env: {} }, exchange, sources);
      expect(JSON.stringify(result)).not.toContain('private-static');
      expect(result).toMatchObject([
        { source: 'source-a', status: 'unsupported-protocol' },
        { source: 'source-b', status: 'ready' },
        { source: 'source-c', status: 'missing' },
      ]);
      const ready = result.find((one) => one.source === 'source-b')!;
      expect(ready.drafts).toHaveLength(1);
      expect(await readFile(join(home, '.source-a/settings.json'), 'utf8')).toContain(
        'must-not-execute',
      );
    });
  });

  it('确认前原文件变化必须重新扫描；动态认证、TOML、符号链接不当静态密钥导入', async () => {
    await withModelHost(async (host, home) => {
      const root = join(home, '.config/source-b');
      await mkdir(root, { recursive: true });
      const file = join(root, 'settings.json');
      const value = {
        providers: {
          local: {
            adapter: 'compatible',
            options: { endpoint: 'http://127.0.0.1:9/v1', token: 'static-a' },
            models: { remote: {} },
          },
        },
      };
      await writeFile(file, JSON.stringify(value));
      const exchange = new ModelExchange(host.process.docs, host.userId);
      const scan = await scanLocalModelSources({ home, env: {} }, exchange, sources);
      const draft = scan.find((one) => one.source === 'source-b')!.drafts[0]!;
      await writeFile(file, JSON.stringify({ ...value, changed: true }));
      await expect(
        exchange.confirm(draft.draftId, { includeCredentials: true, defaultProfileRef: 'remote' }),
      ).rejects.toMatchObject({ code: 'MODEL_IMPORT_SOURCE_CHANGED' });
      await mkdir(join(home, '.source-c'), { recursive: true });
      await writeFile(join(home, '.source-c/config.txt'), 'model = "remote"');
      await writeFile(join(home, 'target.json'), JSON.stringify(value));
      await symlink(join(home, 'target.json'), join(root, 'settings.jsonc'));
      value.providers.local.options.token = '{env:PRIVATE_TOKEN}';
      await writeFile(file, JSON.stringify(value));
      const next = await scanLocalModelSources({ home, env: {} }, exchange, sources);
      expect(next.find((one) => one.source === 'source-b')).toMatchObject({
        status: 'needs-input',
        drafts: [],
      });
      expect(next.find((one) => one.source === 'source-c')).toMatchObject({
        status: 'unsupported-format',
        drafts: [],
      });
      await rm(file);
      const linked = await scanLocalModelSources({ home, env: {} }, exchange, sources);
      expect(linked.find((one) => one.source === 'source-b')).toMatchObject({
        status: 'read-error',
        drafts: [],
      });
    });
  });
});

function entry(token?: string) {
  return {
    adapter: 'compatible',
    options: { endpoint: 'http://127.0.0.1:9/v1', ...(token ? { token } : {}) },
    models: { remote: {}, second: {} },
  };
}
async function setupFiles(home: string, providers: Record<string, unknown>) {
  const root = join(home, '.config/source-b');
  await mkdir(root, { recursive: true });
  const file = join(root, 'settings.json');
  await writeFile(file, JSON.stringify({ providers }));
  return file;
}
describe('静态声明解释器安全与事务', () => {
  it('空来源不读文件；未知字段、原型路径、越界路径与放宽限额拒收', async () => {
    await withModelHost(async (host) => {
      expect(
        await scanLocalModelSources(
          { home: '/unavailable', env: {} },
          new ModelExchange(host.process.docs, host.userId),
          [],
        ),
      ).toEqual([]);
    });
    for (const change of [
      { files: [{ ...sources[0]!.files[0], name: '../outside.json' }] },
      { files: [{ ...sources[0]!.files[0], maxBytes: 4194305 }] },
      { mapping: { ...sources[1]!.mapping, maxEntries: 51 } },
      { mapping: { ...sources[1]!.mapping, entries: ['__proto__'] } },
      { execute: 'run-command' },
    ]) {
      expect(() =>
        parseLocalModelSources({ version: 1, sources: [{ ...sources[1], ...change }] }),
      ).toThrow();
    }
  });
  it('辅助认证只允许声明的类型，确认前辅助文件创建或变化阻断并保持模型未写入', async () => {
    await withModelHost(async (host, home) => {
      await setupFiles(home, { local: entry() });
      const authRoot = join(home, '.data/source-b');
      await mkdir(authRoot, { recursive: true });
      const authFile = join(authRoot, 'auth.json');
      await writeFile(
        authFile,
        JSON.stringify({ local: { type: 'other', key: 'private-static' } }),
      );
      const exchange = new ModelExchange(host.process.docs, host.userId);
      expect((await scanLocalModelSources({ home, env: {} }, exchange, sources))[1]).toMatchObject({
        status: 'needs-input',
      });
      await writeFile(authFile, JSON.stringify({ local: { type: 'api', key: 'private-static' } }));
      const scan = await scanLocalModelSources({ home, env: {} }, exchange, sources);
      expect(scan[1]!.drafts[0]!.items[0]!.profiles).toHaveLength(2);
      expect(JSON.stringify(scan)).not.toContain('private-static');
      await writeFile(authFile, '{}');
      await expect(
        exchange.confirm(scan[1]!.drafts[0]!.draftId, {
          includeCredentials: true,
          defaultProfileRef: 'remote',
        }),
      ).rejects.toMatchObject({ code: 'MODEL_IMPORT_SOURCE_CHANGED' });
      expect((await readModelDoc(host.process.docs)).profiles).toEqual([]);
      await rm(authFile);
      await setupFiles(home, { local: entry('inline-static') });
      const next = await scanLocalModelSources({ home, env: {} }, exchange, sources);
      await writeFile(authFile, '{}');
      await expect(
        exchange.confirm(next[1]!.drafts[0]!.draftId, {
          includeCredentials: true,
          defaultProfileRef: 'remote',
        }),
      ).rejects.toMatchObject({ code: 'MODEL_IMPORT_SOURCE_CHANGED' });
    });
  });
  it('协议判据、JSON解析、条目限额与字节限额由声明约束，失败时清理先前生成的导入预览', async () => {
    await withModelHost(async (host, home) => {
      const exchange = new ModelExchange(host.process.docs, host.userId);
      const file = await setupFiles(home, { local: { ...entry('static'), adapter: 'other' } });
      expect((await scanLocalModelSources({ home, env: {} }, exchange, sources))[1]).toMatchObject({
        status: 'unsupported-protocol',
        drafts: [],
      });
      await writeFile(file, '{');
      expect((await scanLocalModelSources({ home, env: {} }, exchange, sources))[1]).toMatchObject({
        status: 'invalid',
      });
      await setupFiles(
        home,
        Object.fromEntries(Array.from({ length: 51 }, (_, i) => [String(i), entry('static')])),
      );
      expect((await scanLocalModelSources({ home, env: {} }, exchange, sources))[1]).toMatchObject({
        status: 'invalid',
      });
      await setupFiles(home, { local: entry('static') });
      const small = parseLocalModelSources({
        version: 1,
        sources: [
          { ...sources[1], files: sources[1]!.files.map((one) => ({ ...one, maxBytes: 16 })) },
        ],
      });
      expect((await scanLocalModelSources({ home, env: {} }, exchange, small))[0]).toMatchObject({
        status: 'read-error',
      });
      await setupFiles(home, { a: entry('static'), b: entry('static') });
      const cancel = vi.spyOn(exchange, 'cancel');
      const preview = exchange.preview.bind(exchange);
      vi.spyOn(exchange, 'preview')
        .mockImplementationOnce(preview)
        .mockRejectedValueOnce(new Error('failure'));
      expect((await scanLocalModelSources({ home, env: {} }, exchange, sources))[1]).toMatchObject({
        status: 'invalid',
        drafts: [],
      });
      expect(cancel).toHaveBeenCalledTimes(1);
    });
  });
  it('目录、根软链、超限文件和认证查询地址拒收，来源中不泄露凭据', async () => {
    await withModelHost(async (host, home) => {
      const exchange = new ModelExchange(host.process.docs, host.userId);
      const file = await setupFiles(home, { local: entry('private-token') });
      await rm(file);
      await mkdir(file);
      expect((await scanLocalModelSources({ home, env: {} }, exchange, sources))[1]).toMatchObject({
        status: 'read-error',
      });
      await rm(file, { recursive: true });
      await writeFile(file, Buffer.alloc(4194305));
      expect((await scanLocalModelSources({ home, env: {} }, exchange, sources))[1]).toMatchObject({
        status: 'read-error',
      });
      await rm(join(home, '.config/source-b'), { recursive: true });
      await mkdir(join(home, 'outside'));
      await writeFile(join(home, 'outside/settings.json'), '{}');
      await symlink(join(home, 'outside'), join(home, '.config/source-b'));
      expect((await scanLocalModelSources({ home, env: {} }, exchange, sources))[1]).toMatchObject({
        status: 'read-error',
      });
      await rm(join(home, '.config/source-b'));
      await setupFiles(home, {
        local: {
          ...entry('private-token'),
          options: { endpoint: 'http://127.0.0.1:9/v1?key=private-query', token: 'private-token' },
        },
      });
      const scan = await scanLocalModelSources({ home, env: {} }, exchange, sources);
      expect(scan[1]).toMatchObject({ status: 'invalid', drafts: [] });
      expect(JSON.stringify(scan)).not.toContain('private-');
    });
  });
});

describe('摘要型来源的协议受支持时直接可导入', () => {
  const messages = parseLocalModelSources({
    version: 1,
    sources: [
      {
        ...sources[0],
        mapping: {
          ...sources[0]!.mapping,
          protocol: 'anthropic-messages',
          defaultEndpoint: 'http://127.0.0.1:7',
        },
      },
    ],
  });

  async function scanWith(home: string, exchange: ModelExchange, env: Record<string, string>) {
    await mkdir(join(home, '.source-a'), { recursive: true });
    await writeFile(join(home, '.source-a/settings.json'), JSON.stringify({ env }));
    return (await scanLocalModelSources({ home, env: {} }, exchange, messages))[0]!;
  }

  it('静态凭据落成 Messages 来源，确认后协议、地址、模型与密钥都写入；原文件不改', async () => {
    await withModelHost(async (host, home) => {
      const exchange = new ModelExchange(host.process.docs, host.userId);
      const scan = await scanWith(home, exchange, {
        ENDPOINT: 'http://127.0.0.1:9',
        TOKEN: 'private-static',
        MODEL: 'remote',
      });
      expect(scan).toMatchObject({ status: 'ready' });
      expect(JSON.stringify(scan)).not.toContain('private-static');
      await exchange.confirm(scan.drafts[0]!.draftId, {
        includeCredentials: true,
        defaultProfileRef: 'remote',
      });
      const doc = await readModelDoc(host.process.docs);
      expect(doc.channels).toEqual([
        expect.objectContaining({ protocol: 'anthropic-messages', baseUrl: 'http://127.0.0.1:9' }),
      ]);
      expect(doc.profiles).toEqual([expect.objectContaining({ remoteModelId: 'remote' })]);
      expect(Object.values(doc.channelSecrets)).toEqual(['private-static']);
      expect(await readFile(join(home, '.source-a/settings.json'), 'utf8')).toContain(
        'private-static',
      );
    });
  });

  it('没写端点用声明的缺省地址；动态凭据不当密钥', async () => {
    await withModelHost(async (host, home) => {
      const exchange = new ModelExchange(host.process.docs, host.userId);
      const fallback = await scanWith(home, exchange, { TOKEN: 'private-static' });
      expect(fallback).toMatchObject({ status: 'ready' });
      expect(fallback.drafts[0]!.items[0]).toMatchObject({
        protocol: 'anthropic-messages',
        safeEndpoint: 'http://127.0.0.1:7',
        hasCredential: true,
      });
      const dynamic = await scanWith(home, exchange, { TOKEN: '${SECRET}' });
      expect(dynamic).toMatchObject({ status: 'needs-input', drafts: [] });
    });
  });

  it('凭据取自哪个字段就按该字段声明的请求头放：令牌走 Authorization，密钥走 x-api-key', async () => {
    const twoFields = parseLocalModelSources({
      version: 1,
      sources: [
        {
          ...sources[0],
          mapping: {
            ...sources[0]!.mapping,
            protocol: 'anthropic-messages',
            defaultEndpoint: 'http://127.0.0.1:7',
            credential: [
              ['env', 'TOKEN'],
              ['env', 'KEY'],
            ],
            credentialHeaders: ['authorization', 'x-api-key'],
          },
        },
      ],
    });
    const headerAfterImport = async (env: Record<string, string>) =>
      withModelHost(async (host, home) => {
        const exchange = new ModelExchange(host.process.docs, host.userId);
        await mkdir(join(home, '.source-a'), { recursive: true });
        await writeFile(join(home, '.source-a/settings.json'), JSON.stringify({ env }));
        const scan = (await scanLocalModelSources({ home, env: {} }, exchange, twoFields))[0]!;
        await exchange.confirm(scan.drafts[0]!.draftId, { includeCredentials: true });
        return (await readModelDoc(host.process.docs)).channels[0]?.credentialHeader;
      });

    await expect(headerAfterImport({ TOKEN: 'token-static' })).resolves.toBe('authorization');
    await expect(headerAfterImport({ KEY: 'key-static' })).resolves.toBe('x-api-key');
  });
});

describe('TOML 配置按条目声明解释', () => {
  const tomlSource = parseLocalModelSources({
    version: 1,
    sources: [
      {
        id: 'source-t',
        label: '应用丁',
        files: [
          { id: 'config', root: { home: ['.source-t'] }, name: 'config.toml', format: 'toml' },
        ],
        mapping: {
          kind: 'entries',
          file: 'config',
          entries: ['model_providers'],
          protocol: { path: ['wire_api'], equals: 'chat' },
          endpoint: [['base_url']],
          credential: [['experimental_bearer_token']],
          dynamic: [],
          name: ['name'],
          models: ['models'],
          modelName: ['name'],
        },
      },
    ],
  });

  async function scanToml(home: string, exchange: ModelExchange, text: string) {
    await mkdir(join(home, '.source-t'), { recursive: true });
    await writeFile(join(home, '.source-t/config.toml'), text);
    return (await scanLocalModelSources({ home, env: {} }, exchange, tomlSource))[0]!;
  }

  it('协议匹配且有静态凭据时可导入；协议不符标为不支持；语法错误标为无效', async () => {
    await withModelHost(async (host, home) => {
      const exchange = new ModelExchange(host.process.docs, host.userId);
      const ready = await scanToml(
        home,
        exchange,
        [
          '[model_providers.gw]',
          'name = "网关"',
          'base_url = "http://127.0.0.1:9/v1"',
          'wire_api = "chat"',
          'experimental_bearer_token = "toml-static"',
        ].join('\n'),
      );
      expect(ready).toMatchObject({ status: 'ready' });
      expect(JSON.stringify(ready)).not.toContain('toml-static');

      const other = await scanToml(
        home,
        exchange,
        '[model_providers.gw]\nbase_url = "http://127.0.0.1:9/v1"\nwire_api = "responses"\n',
      );
      expect(other).toMatchObject({ status: 'unsupported-protocol', drafts: [] });

      const broken = await scanToml(home, exchange, '[model_providers.gw\n');
      expect(broken).toMatchObject({ status: 'invalid', drafts: [] });
    });
  });
});
