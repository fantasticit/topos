/**
 * **就绪探测在后台服务起来时就开跑，不等「插件」页第一次来问。**
 *
 * 首屏的插件列表要问每个声明了就绪自报的插件；本插件第一次答要在沙箱里跑一遍
 * `soffice --version`（实测约 0.3 s），整条首屏链就被它拖住。渲染器自己有状态缓存，
 * 且同一时刻只探测一次——所以只要在进程刚起来时**先问一次**，之后的就绪询问拿到的
 * 就是已经在途或已经落定的那一份。
 */
import type { ProcessContext } from '@topos/core';
import type { DocumentRenderer, DocumentRenderStatus } from '@topos/document-render';
import { describe, expect, it } from 'vitest';

import { createReadinessHandler } from '@/readiness.js';
import { createRendererSource } from '@/renderer-source.js';
import { documentRenderWarmupService } from '@/warmup.js';

import { fakeRenderer } from './support/context.js';

const runtime = {} as ProcessContext;

function counting(status: () => Promise<DocumentRenderStatus>): {
  renderer: DocumentRenderer;
  probes: () => number;
} {
  let probes = 0;
  const renderer = {
    ...fakeRenderer(),
    status: () => {
      probes += 1;
      return status();
    },
  };
  return { renderer, probes: () => probes };
}

describe('就绪探测预热', () => {
  it('后台服务一启动就对同一个渲染器发起探测，不等就绪询问', async () => {
    const { renderer, probes } = counting(async () => ({
      available: true,
      version: '26.8.1.2',
      executable: '/opt/lo/program/soffice',
    }));
    const renderers = createRendererSource(() => renderer);

    const handle = await documentRenderWarmupService(renderers).start({ home: '/h', runtime });

    expect(probes()).toBe(1);
    expect(renderers.of(runtime)).toBe(renderer);
    expect(await createReadinessHandler(renderers)({ home: '/h', runtime } as never)).toEqual({
      ready: true,
    });
    await handle.close();
  });

  it('探测失败不让后台服务启动失败，也不留未处理的拒绝', async () => {
    const { renderer, probes } = counting(() => Promise.reject(new Error('沙箱不可用')));
    const renderers = createRendererSource(() => renderer);
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    globalThis.process.on('unhandledRejection', onUnhandled);
    try {
      const handle = await documentRenderWarmupService(renderers).start({ home: '/h', runtime });
      await new Promise((resolve) => setImmediate(resolve));

      expect(probes()).toBe(1);
      expect(unhandled).toEqual([]);
      await handle.close();
    } finally {
      globalThis.process.off('unhandledRejection', onUnhandled);
    }
  });

  it('宿主没给进程上下文时什么都不做', async () => {
    let made = 0;
    const renderers = createRendererSource(() => {
      made += 1;
      return fakeRenderer();
    });

    const handle = await documentRenderWarmupService(renderers).start({ home: '/h' });

    expect(made).toBe(0);
    await handle.close();
  });
});
