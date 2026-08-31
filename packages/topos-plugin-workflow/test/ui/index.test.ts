import { describe, expect, it } from 'vitest';
import {
  createPresentationRegistry,
  createUiExtensionRegistry,
  evaluateSummary,
} from '@topos/ui-extension';
import { owner, activateUi, presentation } from '@/ui/index.js';

describe('流程插件浏览器入口', () => {
  it('流程沿用工作项树，不创建重复执行面；工具摘要属于插件', async () => {
    const registry = createUiExtensionRegistry();
    const disposeUi = await registry.activate(owner, activateUi);
    const presentations = createPresentationRegistry();
    const dispose = presentations.register(owner, presentation);
    expect(registry.list('transcript.row')).toEqual([]);
    expect(presentations.tool('workflow_start')?.owner).toBe(owner);
    expect(evaluateSummary(presentations.tool('workflow_start')!.summary!, { name: 'alpha' })).toBe(
      'alpha',
    );
    dispose();
    disposeUi();
    expect(presentations.tool('workflow_start')).toBeUndefined();
  });
});
