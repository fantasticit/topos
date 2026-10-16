/**
 * 抓取：选路、固定地址、重定向、限额、解码。
 *
 * 网络一律是本机 `http.createServer`，DNS 一律是注入的 `lookup`，**不出网**。用例里的域名
 * 都以 `.test` 结尾（保留顶级域，系统 DNS 解析不出来）：凡是绕过注入 lookup 去问系统 DNS
 * 的路，都会在这里以解析失败的形态红掉——「固定地址后不再解析」那一条正是靠这个判的。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { fetchPage, type FetchOptions } from '@/fetch';
import type { ResolvedAddress } from '@/route';
import { WebError } from '@/types';
import { classifyAddress } from '@/validate';

import { startServer, type LocalServer } from './support/server';

const servers: LocalServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((one) => one.close()));
});

async function serve(...args: Parameters<typeof startServer>): Promise<LocalServer> {
  const server = await startServer(...args);
  servers.push(server);
  return server;
}

const LOCAL: ResolvedAddress = { address: '127.0.0.1', family: 4 };

/** 只把 127.0.0.1 当公网，其余照产线判定——用例要连本机服务器。 */
const localIsPublic: FetchOptions['classify'] = (address, allowFakeIp) =>
  address === '127.0.0.1' ? 'public' : classifyAddress(address, allowFakeIp);

function options(overrides: Partial<FetchOptions> = {}): FetchOptions & { lookups: string[] } {
  const lookups: string[] = [];
  return {
    proxy: { noProxy: [] },
    lookup: async (hostname) => {
      lookups.push(hostname);
      return [LOCAL];
    },
    allowFakeIp: false,
    classify: localIsPublic,
    lookups,
    ...overrides,
  };
}

async function failureCode(run: Promise<unknown>): Promise<string | undefined> {
  try {
    await run;
    return undefined;
  } catch (error) {
    return error instanceof WebError ? error.code : 'not-web-error';
  }
}

const signal = (): AbortSignal => new AbortController().signal;

describe('直连：解析一次，连接固定到校验过的地址', () => {
  it('域名只解析一次；连接打到校验过的地址，Host 头仍是原主机名', async () => {
    const server = await serve((_request, response) => {
      response.setHeader('content-type', 'text/plain; charset=utf-8');
      response.end('正文');
    });
    const opts = options();

    const page = await fetchPage(`http://site.test:${String(server.port)}/a`, signal(), opts);

    expect(page.text).toBe('正文');
    expect(opts.lookups).toEqual(['site.test']);
    expect(server.requests[0]?.headers.host).toBe(`site.test:${String(server.port)}`);
  });

  it('DNS 第二次换了答案也没用：连接不再解析（重绑定）', async () => {
    const server = await serve((_request, response) => {
      response.setHeader('content-type', 'text/plain');
      response.end('ok');
    });
    const answers: ResolvedAddress[][] = [[LOCAL], [{ address: '10.0.0.9', family: 4 }]];
    const opts = options({ lookup: async () => answers.shift() ?? [] });

    const page = await fetchPage(`http://rebind.test:${String(server.port)}/`, signal(), opts);

    expect(page.status).toBe(200);
    expect(answers).toHaveLength(1);
  });

  it('解析到内网、IPv4 映射或 NAT64 内网地址就拒，不发请求', async () => {
    for (const address of ['10.0.0.1', '::ffff:192.168.1.2', '64:ff9b::a00:1', '127.0.0.1']) {
      const code = await failureCode(
        fetchPage('http://internal.test/', signal(), {
          ...options(),
          classify: undefined,
          lookup: async () => [{ address, family: address.includes(':') ? 6 : 4 }],
        }),
      );
      expect(code).toBe('WEB_BLOCKED_URL');
    }
  });

  it('内网 IP 字面量不经解析直接拒', async () => {
    const opts = { ...options(), classify: undefined };

    expect(await failureCode(fetchPage('http://192.168.0.1/', signal(), opts))).toBe(
      'WEB_BLOCKED_URL',
    );
    expect(await failureCode(fetchPage('http://[::1]/', signal(), opts))).toBe('WEB_BLOCKED_URL');
    expect(opts.lookups).toEqual([]);
  });

  it('fake-ip：开关关着拒绝（开着的那一半在 route.test.ts，不真的去连）', async () => {
    const fake = async (): Promise<ResolvedAddress[]> => [{ address: '198.18.0.173', family: 4 }];
    const closed = { ...options(), classify: undefined, lookup: fake };

    expect(await failureCode(fetchPage('http://www.site.test/', signal(), closed))).toBe(
      'WEB_BLOCKED_URL',
    );
  });
});

describe('重定向', () => {
  it('同源跳转跟着走，最终地址写在结果里', async () => {
    const server = await serve((request, response) => {
      if (request.url === '/old') {
        response.writeHead(301, { location: '/new' });
        response.end();
        return;
      }
      response.setHeader('content-type', 'text/plain');
      response.end(`到了 ${request.url ?? ''}`);
    });

    const page = await fetchPage(
      `http://site.test:${String(server.port)}/old`,
      signal(),
      options(),
    );

    expect(page.url).toBe(`http://site.test:${String(server.port)}/new`);
    expect(page.text).toBe('到了 /new');
  });

  it('跨源跳转停下，报 WEB_REDIRECT_BLOCKED 并带上新地址', async () => {
    const server = await serve((_request, response) => {
      response.writeHead(302, { location: 'http://other.test/landing' });
      response.end();
    });

    let caught: unknown;
    try {
      await fetchPage(`http://site.test:${String(server.port)}/`, signal(), options());
    } catch (error) {
      caught = error;
    }

    expect((caught as WebError).code).toBe('WEB_REDIRECT_BLOCKED');
    expect((caught as WebError).message).toContain('http://other.test/landing');
    expect(server.requests).toHaveLength(1);
  });

  it('同源跳转超过 5 次就停', async () => {
    const server = await serve((request, response) => {
      const at = Number((request.url ?? '/0').slice(1));
      response.writeHead(302, { location: `/${String(at + 1)}` });
      response.end();
    });

    const code = await failureCode(
      fetchPage(`http://site.test:${String(server.port)}/0`, signal(), options()),
    );

    expect(code).toBe('WEB_REDIRECT_BLOCKED');
    expect(server.requests).toHaveLength(5);
  });
});

describe('正文限额', () => {
  it('声明长度超过上限直接拒', async () => {
    const server = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain', 'content-length': '2048' });
      response.end('x'.repeat(2048));
    });

    const code = await failureCode(
      fetchPage(`http://site.test:${String(server.port)}/`, signal(), options({ maxBytes: 1024 })),
    );

    expect(code).toBe('WEB_FETCH_TOO_LARGE');
  });

  it('没声明长度而实际超大：读满上限截断，标 truncated', async () => {
    const server = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write('a'.repeat(800));
      response.end('b'.repeat(800));
    });

    const page = await fetchPage(
      `http://site.test:${String(server.port)}/`,
      signal(),
      options({ maxBytes: 1000 }),
    );

    expect(page.bytes).toBe(1000);
    expect(page.truncated).toBe(true);
    expect(page.text).toBe(`${'a'.repeat(800)}${'b'.repeat(200)}`);
  });

  it('读到一半超时：已读到的交出去，标 truncated', async () => {
    const server = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.write('前半段');
      // 后半段永远不来：连接由 afterEach 关掉。
    });

    const page = await fetchPage(
      `http://site.test:${String(server.port)}/`,
      signal(),
      options({ timeoutMs: 300 }),
    );

    expect(page.text).toBe('前半段');
    expect(page.truncated).toBe(true);
  });

  it('响应头都没来就超时：报 WEB_FETCH_TIMEOUT；上游取消报 WEB_ABORTED', async () => {
    const server = await serve(() => undefined);
    const url = `http://site.test:${String(server.port)}/`;

    expect(await failureCode(fetchPage(url, signal(), options({ timeoutMs: 200 })))).toBe(
      'WEB_FETCH_TIMEOUT',
    );
    const controller = new AbortController();
    const pending = fetchPage(url, controller.signal, options());
    controller.abort();
    expect(await failureCode(pending)).toBe('WEB_ABORTED');
  });
});

describe('内容类型与字符集', () => {
  it('按响应头的 charset 解码；HTML 没声明时看 meta；都没有按 UTF-8', async () => {
    const gbk = Buffer.from([0xc4, 0xe3, 0xba, 0xc3]); // 「你好」的 GBK 编码
    const server = await serve((request, response) => {
      if (request.url === '/header') {
        response.setHeader('content-type', 'text/plain; charset=gbk');
        response.end(gbk);
        return;
      }
      if (request.url === '/meta') {
        response.setHeader('content-type', 'text/html');
        response.end(Buffer.concat([Buffer.from('<meta charset="gbk"><p>'), gbk]));
        return;
      }
      response.setHeader('content-type', 'text/plain');
      response.end('默认');
    });
    const base = `http://site.test:${String(server.port)}`;

    expect((await fetchPage(`${base}/header`, signal(), options())).text).toBe('你好');
    expect((await fetchPage(`${base}/meta`, signal(), options())).text).toContain('你好');
    expect((await fetchPage(`${base}/plain`, signal(), options())).text).toBe('默认');
  });

  it('不认识的字符集与非文本类型都报 WEB_UNSUPPORTED_CONTENT_TYPE', async () => {
    const server = await serve((request, response) => {
      response.setHeader(
        'content-type',
        request.url === '/bin' ? 'image/png' : 'text/plain; charset=no-such-charset',
      );
      response.end('x');
    });
    const base = `http://site.test:${String(server.port)}`;

    expect(await failureCode(fetchPage(`${base}/bin`, signal(), options()))).toBe(
      'WEB_UNSUPPORTED_CONTENT_TYPE',
    );
    expect(await failureCode(fetchPage(`${base}/charset`, signal(), options()))).toBe(
      'WEB_UNSUPPORTED_CONTENT_TYPE',
    );
  });

  it('JSON 与 +xml 算文本，HTML 标成 html', async () => {
    const server = await serve((request, response) => {
      const types: Record<string, string> = {
        '/json': 'application/json',
        '/feed': 'application/atom+xml',
        '/page': 'text/html; charset=utf-8',
      };
      response.setHeader('content-type', types[request.url ?? ''] ?? 'text/plain');
      response.end('{}');
    });
    const base = `http://site.test:${String(server.port)}`;

    const kinds = await Promise.all(
      ['/json', '/feed', '/page'].map(
        async (path) => (await fetchPage(base + path, signal(), options())).kind,
      ),
    );

    expect(kinds).toEqual(['text', 'text', 'html']);
  });

  it('请求不带 cookie，UA 写产品名', async () => {
    const server = await serve((_request, response) => {
      response.setHeader('content-type', 'text/plain');
      response.end('ok');
    });

    await fetchPage(`http://site.test:${String(server.port)}/`, signal(), options());

    const headers = server.requests[0]?.headers ?? {};
    expect(headers.cookie).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
    expect(headers['user-agent']).toMatch(/^Topos\//u);
  });
});
