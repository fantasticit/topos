/**
 * 归属者在没有认领时发布的队列快照（宿主重启后它一激活就先报一份）：只有日志归属事实上的那一位报的
 * 才作数；归属已知是别的插件时直接拒。
 */
import { describe, expect, it } from 'vitest';

import {
  createPluginSessionControl,
  PluginSessionNotOwnedError,
  publishedQueueOf,
  queueRestoringOf,
  rememberSessionHolder,
} from '@/plugin-session-control.js';

import { openWorkspace, withHost } from './support.js';

const HOLDER = { id: '@fixture/holder', version: '1.0.0', generation: 1 };
const OTHER = { id: '@fixture/other', version: '1.0.0', generation: 1 };
const SESSION = { sessionId: 's1', workspaceId: 'w1' };
const ITEM = { id: 'q1', text: '下一句', at: 1 };

describe('没有认领时的队列快照', () => {
  it('归属还不知道时先记下；知道归属后只认归属者那一份', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      createPluginSessionControl(host, HOLDER).publishQueue(SESSION, []);
      // 别的插件后报的那一份覆盖不了归属者的。
      createPluginSessionControl(host, OTHER).publishQueue(SESSION, [ITEM]);

      rememberSessionHolder(host, 's1', HOLDER.id);

      expect(publishedQueueOf(host, 's1')).toEqual([]);
      expect(queueRestoringOf(host, 's1')).toBe(false);
    });
  });

  it('只有别的插件报过：不作数；归属已知是别的插件时直接拒', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      createPluginSessionControl(host, OTHER).publishQueue(SESSION, [ITEM]);
      rememberSessionHolder(host, 's1', HOLDER.id);

      expect(publishedQueueOf(host, 's1')).toBeUndefined();
      expect(() => createPluginSessionControl(host, OTHER).publishQueue(SESSION, [ITEM])).toThrow(
        PluginSessionNotOwnedError,
      );
    });
  });
});
