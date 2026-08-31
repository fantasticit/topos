import { describe, expect, it } from 'vitest';
import { createUiExtensionRegistry } from '@topos/ui-extension';

import { activateUi, AUTOMATION_UI_ROUTE, AUTOMATION_UI_OWNER } from '@/ui/index.js';
import * as automationUi from '@/ui/index.js';

describe('定时任务界面纵切', () => {
  it('独立入口自带标准归属，无需聚合目录重建模块描述', () => {
    expect(Reflect.get(automationUi, 'owner')).toBe(AUTOMATION_UI_OWNER);
  });
  it('一次激活同时贡献导航与路由，App 无需认识 automation', async () => {
    const registry = createUiExtensionRegistry();
    await registry.activate(AUTOMATION_UI_OWNER, activateUi);

    expect(registry.list('nav.item').map((one) => one.route)).toEqual([AUTOMATION_UI_ROUTE]);
    expect(registry.keyed('panes.route', AUTOMATION_UI_ROUTE)?.owner).toBe(AUTOMATION_UI_OWNER);
  });
});
