/**
 * **头像：清单只说有没有，字节按需单取。**
 *
 * ## 为什么分成两条方法
 *
 * `summon.list` 在目录页、`/` 清单、`+` 菜单每次露面时都会被调。随仓那 23 个包共 41 张
 * 头像、**10 MB**，base64 之后约 13 MB——随清单发就是每开一次选择器推十几兆过
 * WebSocket，而那一刻绝大多数卡片根本没进视口。
 *
 * 所以判据是两半：清单里有那条**相对包根的路径**，字节由 `summon.avatar` 单取。
 * 只测其中一半都会绿着放过一个坏形态——只测清单，那条路径可能谁都取不到；
 * 只测取字节，界面根本不知道该去取哪一张。
 *
 * ## 那道越界闸单独测
 *
 * 这条方法收的是**界面递回来的**包 id 与路径，而界面上那两个值来自第三方包自己的
 * 声明。三道闸（包 id 必须是真装着的、路径逐段过 `isSafePathSegment`、realpath 之后
 * 仍在包根内）少任何一道，这条方法就是一个任意读文件。
 */
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import type { SummonListing } from '@/summon.js';

import { openWorkspace, withHost } from './support.js';

interface Catalog {
  readonly experts: readonly SummonListing[];
  readonly teams: readonly SummonListing[];
}

async function withCatalog(
  run: (host: ToposHost, catalog: Catalog, home: string) => Promise<void>,
  seed?: (home: string) => void,
): Promise<void> {
  await withHost(
    async (host: ToposHost, home: string) => {
      await openWorkspace(host);
      const reply = (await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'summon.list',
        params: { workspaceId: 'w1' },
      })) as { result?: Catalog };
      await run(host, reply.result ?? { experts: [], teams: [] }, home);
    },
    {
      ...(seed === undefined ? {} : { seed }),
      pluginTrust: vi.fn(async (): Promise<boolean> => true),
    },
  );
}

function entryOf(rows: readonly SummonListing[], id: string): SummonListing {
  const found = rows.find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`清单里没有 ${id}；可选的是：${rows.map((one) => one.id).join(' / ')}`);
  }
  return found;
}

async function callAvatar(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<{ result?: { mediaType?: string; bytes?: string }; error?: { message?: string } }> {
  return (await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 2,
    method: 'summon.avatar',
    params: { workspaceId: 'w1', ...params },
  })) as { result?: { mediaType?: string; bytes?: string }; error?: { message?: string } };
}

describe('召唤目录里的头像', () => {
  it('清单里有那条相对包根的路径，而不是字节', async () => {
    await withCatalog(async (_host, catalog) => {
      const expert = entryOf(catalog.experts, 'ui-designer');

      expect(expert.avatar).toBe('avatars/expert.png');
      /*
       * **不是字节这一条要断言到。** 少了它，一个"顺手把整张图塞进清单"的实现
       * 照样让上面那条绿——而那正是这次分成两条方法要避开的东西。
       */
      expect(JSON.stringify(catalog).length).toBeLessThan(200_000);
    });
  });

  /** 团队那一路：包级一张、名单上每一位各一张。少了后者，一个团的成员全是同一枚图标。 */
  it('团队的名单上每一位各带各的头像', async () => {
    await withCatalog(async (_host, catalog) => {
      const team = entryOf(catalog.teams, 'gpt-researcher-team');

      expect(team.avatar).toBe('avatars/team.png');
      const withFace = team.members.filter((one) => one.avatar !== undefined);
      expect(withFace.length).toBe(team.members.length);
      expect(new Set(withFace.map((one) => one.avatar)).size).toBe(withFace.length);
    });
  });

  it('summon.avatar 取得回那张图的字节与类型', async () => {
    await withCatalog(async (host, catalog) => {
      const expert = entryOf(catalog.experts, 'ui-designer');

      const reply = await callAvatar(host, { id: expert.id, path: expert.avatar });

      expect(reply.result?.mediaType).toBe('image/png');
      expect((reply.result?.bytes ?? '').length).toBeGreaterThan(1000);
    });
  });

  it('穿出包根的路径被拒，不回字节', async () => {
    await withCatalog(async (host) => {
      const climbed = await callAvatar(host, {
        id: 'ui-designer',
        path: '../../../../etc/hosts',
      });
      const unknown = await callAvatar(host, { id: 'no-such-package', path: 'avatars/expert.png' });

      expect(climbed.result).toBeUndefined();
      expect(unknown.result).toBeUndefined();
    });
  });

  /**
   * **包内的一条软链指到包外时也要拦住。**
   *
   * 前两道闸（包 id 必须真装着、路径逐段过 `isSafePathSegment`）对它**完全无效**：
   * `avatars/leaked.png` 是一条再正常不过的相对路径。只有 realpath 之后那一次比对
   * 拦得住它，而少了那一次，这条方法就是一个任意读文件。
   *
   * ## 软链为什么在**装载之后**才造
   *
   * 第一版是随包一起种下去的，而那一版是**假绿的**：插件的授信摘要对带软链的目录
   * 整个拒装（「它指向的内容进不了摘要，而 import 照样会跟过去」），于是这里拿到的
   * 是一句「没有装着这个包」——realpath 那道闸一次都没走到。变异实测确认过：把那道
   * 闸整条删掉，用例照绿。
   *
   * 装载之后再造，走的就是这条方法自己那道闸。这也正是它在生产里唯一够得着的形态
   * ——随仓的 `assets/` **不过授信那道闸**（`topos-experts` 的文件头写着理由），
   * 一条种在那里的软链没有任何前置会拦它。
   */
  it('包内软链指到包外时被拒', async () => {
    await withCatalog(async (host, _catalog, home) => {
      // 这一刻包已经装好了；现在把那张头像换成一条指向包外的软链。
      const secret = path.join(home, 'topos-avatar-leak-probe.png');
      writeFileSync(secret, Buffer.from('89504e470d0a1a0a', 'hex'));
      const face = path.join(home, 'plugins', LEAKY_ID, 'avatars', 'leaked.png');
      rmSync(face);
      symlinkSync(secret, face);

      const reply = await callAvatar(host, { id: LEAKY_ID, path: 'avatars/leaked.png' });

      expect(reply.result).toBeUndefined();
    }, plantLeakyExpert);
  });

  /**
   * **类型是白名单。** 一个 `.html` 头像会被 webview 当页面渲染，而它的内容来自
   * 第三方包——那不是"图显示不出来"，那是把一段别人写的标记塞进我们的界面。
   */
  it('不在白名单里的后缀被拒', async () => {
    await withCatalog(async (host) => {
      const reply = await callAvatar(host, { id: 'ui-designer', path: 'expert.json' });

      expect(reply.result).toBeUndefined();
    });
  });
});

/** 包 id 与那个装着"包外文件"的专家包。软链那条用例专用。 */
const LEAKY_ID = 'leaky-expert';

/**
 * 种一个专家包，头像先是一张**真的图**——软链等装载之后再换（见上面那条用例）。
 *
 * 软链的落点放在 `<home>` 下而不是 `/etc`：用例不该依赖这台机器上有什么，
 * 而"包外"这个性质与目标是不是系统文件无关。
 */
function plantLeakyExpert(home: string): void {
  const root = path.join(home, 'plugins', LEAKY_ID);
  mkdirSync(path.join(root, 'agents'), { recursive: true });
  mkdirSync(path.join(root, 'avatars'), { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: LEAKY_ID,
      version: '1.0.0',
      toposKernel: { entry: 'index.mjs', registers: { experts: [LEAKY_ID] } },
    }),
  );
  writeFileSync(path.join(root, 'index.mjs'), 'export function activate() {}\n');
  writeFileSync(
    path.join(root, 'expert.json'),
    JSON.stringify({
      name: LEAKY_ID,
      version: '1.0.0',
      description: '软链探针',
      expertType: 'agent',
      agentName: LEAKY_ID,
      avatar: 'avatars/leaked.png',
    }),
  );
  writeFileSync(
    path.join(root, 'agents', `${LEAKY_ID}.md`),
    ['---', `name: ${LEAKY_ID}`, 'description: 软链探针', '---', '', '你什么都不做。', ''].join(
      '\n',
    ),
  );
  writeFileSync(path.join(root, 'avatars', 'leaked.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
}
