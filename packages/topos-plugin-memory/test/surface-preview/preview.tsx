/**
 * 记忆设置页的实现验收预览（design §23.13）：挂真实的 owner 界面，平台连接换成假的 surface client，
 * 回包是虚构示例数据。`?edit=1` 时载入后打开第二条记录的「修改」弹层（A-02）。
 * 由 `openspec/.../assets/render-memory-settings-impl.mjs` 作为设置弹窗里那一格的 iframe 地址使用。
 */
import { mountMemorySurface, type MemorySurfaceClient } from '@/surface/memory-surface.js';
import '@/surface/standalone.css';

const NOW = Date.UTC(2026, 9, 8, 9, 0);

function record(
  id: string,
  scope: 'user' | 'workspace',
  recall: 'always' | 'relevant',
  text: string,
) {
  return {
    id,
    revision: 1,
    scope,
    recall,
    text,
    tags: [],
    source: 'user',
    createdAt: NOW,
    updatedAt: NOW,
  };
}

const REPLIES: Readonly<Record<string, (params: Record<string, unknown>) => unknown>> = {
  'memory.list': (params) => ({
    records:
      params.scope === 'user'
        ? [
            record('m1', 'user', 'always', '回复使用简体中文，结论先行。'),
            record('m2', 'user', 'relevant', '提交前先运行本地验证命令。'),
          ]
        : [record('m3', 'workspace', 'relevant', '发布说明使用季度编号命名。')],
    problems: [],
  }),
  'memory.proposals.list': () => ({ proposals: [], problems: [] }),
  'memory.settings.get': () => ({ proposalFormation: true, proposalFormationBlockedReason: null }),
};

const query = new URLSearchParams(location.search);

const client: MemorySurfaceClient = {
  call: async (method: string) =>
    method === 'appearance.tokens'
      ? { appearance: { scheme: query.get('scheme') === 'dark' ? 'dark' : 'light' } }
      : { currentWorkspaceId: 'w1', workspaces: [{ id: 'w1', name: '示例工作区' }] },
  callControl: async (method: string, params?: unknown) =>
    REPLIES[method]?.((params ?? {}) as Record<string, unknown>) ?? {},
  close: () => undefined,
} as unknown as MemorySurfaceClient;

const root = document.getElementById('root') as HTMLElement;
document.documentElement.dataset['scheme'] = query.get('scheme') === 'dark' ? 'dark' : 'light';
void mountMemorySurface(root, client).then(() => {
  if (query.get('edit') !== '1') {
    return;
  }
  const open = () => {
    const buttons = document.querySelectorAll<HTMLElement>('[aria-label="修改记忆"]');
    if (buttons.length < 2) {
      setTimeout(open, 50);
      return;
    }
    buttons[1]?.click();
  };
  open();
});
