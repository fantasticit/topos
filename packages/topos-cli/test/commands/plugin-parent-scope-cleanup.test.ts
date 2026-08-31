import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { openReplSession } from '@/commands/repl-session';
import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';

function plant(home: string, id: string, trace: string, dependency?: string): void {
  const root = path.join(home, 'plugins', id);
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposKernel: {
        entry: 'index.mjs',
        registers: { capabilities: [id], services: [`${id}.parent`], tools: [`${id}_tool`] },
      },
    }),
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    `import {appendFileSync} from 'node:fs';
    const mark = (value) => appendFileSync(${JSON.stringify(trace)}, value+'\\n');
    export function activate(registry) {
      registry.addCapability({id:${JSON.stringify(id)},requires:[]});
      registry.addToolExtension(()=>[{name:${JSON.stringify(`${id}_tool`)},description:'健康检查工具',inputSchema:{type:'object',properties:{}},execute:async()=>({ok:true,output:'ok'})}]);
      registry.addScopedService({key:${JSON.stringify(`${id}.parent`)},scope:'process',dependencies:${JSON.stringify(dependency ? [dependency] : [])},async create(context,services){${dependency ? `await services.resolve(${JSON.stringify(dependency)});` : ''}mark(${JSON.stringify(`${id}:open`)});return 1;},async dispose(){await Promise.resolve();mark(${JSON.stringify(`${id}:close`)});}});
      ${id === 'broken' ? "registry.addScopedService({key:'broken.child',scope:'workspace',create(){throw new Error('child-init-failed')}});" : ''}
    }`,
  );
}

it('REPL子层失败立即await回收父服务及服务依赖者，健康资源保持到会话关闭', async () => {
  const home = makeHome();
  const trace = path.join(home.home, 'resource-trace.txt');
  writeFileSync(trace, '');
  const model = fakeModel([saysTurn('完成')]);
  const notices: string[] = [];
  try {
    plant(home.home, 'broken', trace);
    plant(home.home, 'dependent', trace, 'broken.parent');
    plant(home.home, 'healthy', trace);
    const session = await openReplSession({
      env: home.env(),
      modelTransport: model,
      pluginTrust: async () => true,
      onPluginNotice: (line) => notices.push(line),
    });
    try {
      const connection = await session.beginTurn({
        runId: 'scope-cleanup',
        prompt: '完成任务',
        maxTurns: undefined,
      });
      await connection.finished;
      const recorded = readFileSync(trace, 'utf8').trim().split('\n');
      expect(recorded.filter((one) => one.endsWith(':close'))).toEqual([
        'dependent:close',
        'broken:close',
      ]);
      expect(model.requests).toHaveLength(1);
      const names = model.requests[0]?.tools?.map((tool) => tool.name) ?? [];
      expect(names).toContain('healthy_tool');
      expect(names).not.toContain('broken_tool');
      expect(names).not.toContain('dependent_tool');
      expect(notices.filter((line) => line.includes('PLUGIN_SCOPE_FAILED'))).toHaveLength(2);
    } finally {
      await session.dispose();
    }
    expect(
      readFileSync(trace, 'utf8')
        .trim()
        .split('\n')
        .filter((one) => one.endsWith(':close')),
    ).toEqual(['dependent:close', 'broken:close', 'healthy:close']);
  } finally {
    await home.cleanup();
  }
});
