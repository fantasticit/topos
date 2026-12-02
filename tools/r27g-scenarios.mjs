// 全部动作只导航或操作临时输入，不发送消息、不删除数据；依赖已有任务/伙伴/技能。
const click = (name, role = 'button') => ({ role, name });
const css = (selector) => ({ css: selector });
const home = css('[data-nav="new"]');
const settings = click('设置');
const catalog = css('[data-nav="catalog"]');
const skill = click('技能', 'radio');
const partnerMenu = css('[data-sidebar-row] button[aria-label$="操作"]');
const partnerSettings = click('伙伴设置', 'menuitem');
const escape = { kind: 'press', key: 'Escape' };
const page = (id, action, setup = [], options = {}) => ({
  id,
  setup,
  actions: Array.isArray(action) ? action : [action],
  ...options,
});
const nav = (name) => ({ role: 'button', name, regex: true, scope: '[data-sidebar]' });
const setting = (id) => css(`[data-settings-pane="${id}"]`);
const settingsPages = [
  ['通用', 'user'],
  ['模型供应商', 'model'],
  ['辅助模型', 'auxiliary'],
  ['存储空间', 'storage'],
  ['任务管理', 'task-management'],
  ['权限', 'security'],
  ['诊断', 'diagnostics'],
  ['使用情况', 'usage'],
  ['插件', 'plugins'],
];
export const scenarios = [
  page('首页', home, [], {
    target: '[data-main],main',
    ready: css('[data-nav="new"][data-active="true"]'),
  }),
  page('伙伴对话', css('[data-sidebar-section] [data-sidebar-item]'), [home], {
    target: '[data-view="transcript"]',
  }),
  page('任务对话', css('[data-sidebar-scroll] [data-session]'), [home], {
    target: '[data-view="transcript"]',
  }),
  page('插件页', catalog, [home]),
  page('技能页', skill, [home, catalog], { inFrames: true }),
  page('技能/公开目录', click('公开技能', 'tab'), [home, catalog, skill], { inFrames: true }),
  page('技能/详情抽屉', css('.skill-resource-card'), [home, catalog, skill], {
    inFrames: true,
    target: '.ant-drawer-body,[role="dialog"]',
  }),
  page('自动化页', nav('自动化'), [home]),
  page('自动化/模板', css('[data-automation-templates]'), [home, nav('自动化')], {
    inFrames: true,
  }),
  page(
    '设置/外观',
    { role: 'button', name: '外观', scope: '[aria-label="设置栏目"]' },
    [home, settings],
    { target: '[data-settings-scroll]', ready: { css: '[data-scheme-option]' }, inFrames: true },
  ),
  ...settingsPages.map(([label, id]) =>
    page(`设置/${label}`, setting(id), [home, settings], {
      target: '[data-settings-scroll]',
      ready: css(`[data-settings-pane="${id}"][data-active="true"]`),
    }),
  ),
  page('伙伴设置/打开', [partnerMenu, partnerSettings], [home], {
    inFrames: true,
    target: '.ant-drawer-body,[role="dialog"]',
  }),
  ...['基本资料', '记忆', '能力'].map((name) =>
    page(`伙伴设置/${name}`, click(name, 'tab'), [home, partnerMenu, partnerSettings], {
      inFrames: true,
      target: '.ant-drawer-body,[role="tabpanel"]',
    }),
  ),
  page('伙伴设置/关闭', escape, [home, partnerMenu, partnerSettings]),
  page('设置/关闭', escape, [home, settings]),
  page('弹窗/打开', click('新建工作区'), [home], { target: '.ant-modal-body,[role="dialog"]' }),
  page('弹窗/关闭', escape, [home, click('新建工作区')]),
  page('输入框/打字', { kind: 'type', css: '[contenteditable="true"]', text: '性能测量' }, [home], {
    cleanup: [{ kind: 'clear', css: '[contenteditable="true"]' }],
  }),
  page('列表/悬停', { kind: 'hover', css: '[data-sidebar-scroll] button' }, [home]),
  page('分组/展开', css('[data-sidebar] [aria-expanded="false"]'), [home]),
  page(
    '壁纸/滑块',
    { kind: 'drag', role: 'slider', name: '壁纸可见度', regex: true },
    [home, settings, { role: 'button', name: '外观', scope: '[aria-label="设置栏目"]' }],
    { inFrames: true, requiresWallpaper: true },
  ),
  // 不伪造宿主推送；这个观察窗口采集真实推送以及对应提交。
  page('宿主推送/观察', { kind: 'observe', durationMs: 3000 }, [home]),
];
export const dismiss = [escape, escape];
