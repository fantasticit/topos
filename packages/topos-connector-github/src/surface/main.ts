import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';

import type { ItemKind, RepositoryItem, RepositoryPage } from '../reader.js';
import { button, element, message, select } from './view.js';
import './surface.css';

interface Repository {
  readonly root: string | null;
  readonly repos: readonly string[];
}
interface Agent {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
}
const LABELS: Readonly<Record<string, string>> = {
  open: '未关闭',
  closed: '已关闭',
  merged: '已合并',
  draft: '草稿',
};

class Sidebar {
  private scope: { workspaceId: string; sessionId: string } | undefined;
  private project: string | undefined;
  private repo = '';
  private kind: ItemKind = 'issues';
  private page = 1;
  private generation = 0;

  public constructor(
    private readonly client: PluginSurfaceClient,
    private readonly root: HTMLElement,
  ) {}

  public async connect(): Promise<void> {
    const [{ workspace }, { sessionId }] = await Promise.all([
      this.client.call('workspace.current') as Promise<{ workspace: { id: string } }>,
      this.client.call('conversation.current') as Promise<{ sessionId: string }>,
    ]);
    this.scope = { workspaceId: workspace.id, sessionId };
    await this.load();
  }

  private async control<T>(method: string, params?: Record<string, unknown>): Promise<T> {
    return this.client.callControl(method, {
      ...this.scope,
      ...params,
      project: this.project,
    }) as Promise<T>;
  }

  private show(...content: Node[]): void {
    this.root.replaceChildren(...content);
  }

  private async run(work: (generation: number) => Promise<void>, retry: () => void): Promise<void> {
    const generation = ++this.generation;
    this.show(message('正在载入…', 'status'));
    try {
      await work(generation);
    } catch (error) {
      if (generation === this.generation) {
        this.show(
          message(error instanceof Error ? error.message : '无法读取 GitHub 数据。', 'alert'),
          button('重试', retry),
          this.folderButton(),
          this.settingsButton('连接设置', 'mcp'),
        );
      }
    }
  }

  private settingsButton(label: string, key: string): HTMLButtonElement {
    return button(label, () => {
      void this.client
        .call('navigation.targets')
        .then((value) => {
          const handle = (value as { targets?: Record<string, string> }).targets?.[key];
          if (handle === undefined) {
            throw new Error('可在「插件」页打开对应的配置。');
          }
          return this.client.call('navigation.open', { handle });
        })
        .catch((error: unknown) => this.notice(error));
    });
  }

  private notice(error: unknown): void {
    this.root.querySelector('[data-action-error]')?.remove();
    const alert = message(error instanceof Error ? error.message : '无法完成此操作。', 'alert');
    alert.dataset['actionError'] = 'true';
    this.root.append(alert);
  }

  private folderButton(): HTMLButtonElement {
    return button('选择本地仓库', () => {
      void this.client
        .call('folder.pick')
        .then((value) => {
          const { path } = value as { path: string | null };
          if (path === null) {
            return;
          }
          this.project = path;
          this.repo = '';
          this.page = 1;
          return this.load();
        })
        .catch((error: unknown) => this.notice(error));
    });
  }

  private query(): Record<string, unknown> {
    return { repo: this.repo, kind: this.kind, page: this.page };
  }

  private async load(focus?: number): Promise<void> {
    await this.run(
      async (generation) => {
        const repository = await this.control<Repository>('github.repository');
        if (generation !== this.generation) {
          return;
        }
        if (repository.repos.length === 0) {
          this.show(message('请选择已关联 GitHub 远端的本地仓库。', 'status'), this.folderButton());
          return;
        }
        if (!repository.repos.includes(this.repo)) {
          this.repo = repository.repos[0] ?? '';
        }
        const result = await this.control<RepositoryPage>('github.items', this.query());
        if (generation !== this.generation) {
          return;
        }
        this.show(
          this.repositoryBar(repository),
          this.tabs(),
          this.list(result, focus),
          this.pager(result),
        );
        if (focus !== undefined) {
          this.root.querySelector<HTMLElement>(`[data-item="${focus}"]`)?.focus();
        }
      },
      () => void this.load(focus),
    );
  }

  private repositoryBar(repository: Repository): HTMLElement {
    const row = element('div');
    row.className = 'actions';
    row.append(
      repository.repos.length === 1
        ? element('strong', this.repo)
        : select(
            '仓库',
            repository.repos.map((value) => ({ value, label: value })),
            this.repo,
            (value) => {
              this.repo = value;
              this.page = 1;
              void this.load();
            },
          ),
      this.folderButton(),
    );
    return row;
  }

  private tabs(): HTMLElement {
    const nav = element('div');
    nav.className = 'actions';
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', '条目类型');
    for (const [kind, label] of [
      ['issues', 'Issue'],
      ['pulls', 'PR'],
    ] as const) {
      const tab = button(label, () => {
        this.kind = kind;
        this.page = 1;
        void this.load();
      });
      tab.setAttribute('aria-pressed', String(kind === this.kind));
      nav.append(tab);
    }
    return nav;
  }

  private list(page: RepositoryPage, focus?: number): HTMLElement {
    if (page.items.length === 0) {
      return message('这一页没有条目。', 'status');
    }
    const list = element('ul');
    for (const item of page.items) {
      const row = element('li');
      const open = button(`#${item.number} ${item.title}`, () => void this.detail(item.number));
      open.dataset['item'] = String(item.number);
      if (focus === item.number) {
        open.autofocus = true;
      }
      row.append(open, element('small', LABELS[item.state] ?? ''));
      list.append(row);
    }
    return list;
  }

  private pager(page: RepositoryPage): HTMLElement {
    const nav = element('div');
    nav.className = 'actions';
    nav.append(
      button(
        '上一页',
        () => {
          this.page -= 1;
          void this.load();
        },
        this.page === 1,
      ),
      element('small', `第 ${this.page} 页`),
      button(
        '下一页',
        () => {
          this.page += 1;
          void this.load();
        },
        !page.more,
      ),
    );
    return nav;
  }

  private async detail(number: number): Promise<void> {
    await this.run(
      async (generation) => {
        const [item, { items }] = await Promise.all([
          this.control<RepositoryItem>('github.items', { ...this.query(), number }),
          this.control<{ items: readonly Agent[] }>('github.agents'),
        ]);
        if (generation !== this.generation) {
          return;
        }
        const heading = element('h2', `#${item.number} ${item.title}`);
        heading.tabIndex = -1;
        const body = element('p', item.body || '此条目没有正文。');
        body.className = 'description';
        this.show(
          button('返回列表', () => void this.load(number)),
          heading,
          element('small', `${this.repo} · ${LABELS[item.state] ?? ''}`),
          body,
          button(
            '在 GitHub 查看',
            () =>
              void this.client
                .call('external.open', { url: item.url })
                .catch((error: unknown) => this.notice(error)),
          ),
          this.repairForm(item, items),
        );
        heading.focus();
      },
      () => void this.detail(number),
    );
  }

  private repairForm(item: RepositoryItem, agents: readonly Agent[]): HTMLElement {
    const box = element('section');
    box.className = 'repair';
    box.append(element('h3', '使用代码代理修复'));
    if (this.kind === 'pulls' && item.head === undefined) {
      box.append(message('无法确认此 PR 的源提交。', 'status'));
      return box;
    }
    if (!agents.some((agent) => agent.detail === undefined)) {
      box.append(
        message('请先配置并检查 Claude Code 或 Codex。', 'status'),
        this.settingsButton('运行时设置', 'agent-runtimes'),
      );
      return box;
    }
    let agentId = '';
    const start = button(
      '启动修复',
      () => {
        start.disabled = true;
        void this.start(item, agentId, box).catch((error: unknown) => {
          this.notice(error);
          start.disabled = false;
        });
      },
      true,
    );
    box.append(
      select(
        '代码代理',
        [
          { value: '', label: '请选择', disabled: true },
          ...agents.map((agent) => ({
            value: agent.id,
            label: agent.detail ? `${agent.label}（${agent.detail}）` : agent.label,
            disabled: agent.detail !== undefined,
          })),
        ],
        agentId,
        (value) => {
          agentId = value;
          start.disabled = false;
        },
      ),
      element(
        'p',
        item.head === undefined
          ? '从所选本地分支的当前提交开始，修改保存在独立工作树。'
          : `从 PR 源提交 ${item.head.slice(0, 12)} 开始，修改保存在独立工作树。`,
      ),
      start,
    );
    return box;
  }

  private async start(item: RepositoryItem, agent: string, box: HTMLElement): Promise<void> {
    const { sessionId } = await this.control<{ sessionId: string }>('github.repair', {
      ...this.query(),
      number: item.number,
      head: item.head,
      agent,
    });
    const open = () =>
      this.client.call('conversation.open', { workspaceId: this.scope?.workspaceId, sessionId });
    box.replaceChildren(
      message('修复任务已提交。请在修复对话中查看授权、进度和差异。', 'status'),
      button('打开修复对话', () => void open().catch((error: unknown) => this.notice(error))),
    );
    await open().catch(() => undefined);
  }
}

async function mount(root: HTMLElement): Promise<void> {
  const client = await connectPluginSurface('repository-items');
  const report = () =>
    void client
      .report({
        height: Math.ceil(root.getBoundingClientRect().height),
        active: true,
      })
      .catch(() => undefined);
  const observer = new ResizeObserver(report);
  observer.observe(root);
  await new Sidebar(client, root).connect();
  report();
}

const root = document.querySelector<HTMLElement>('#root');
if (root !== null) {
  void mount(root).catch(() => {
    root.replaceChildren(message('无法打开此会话的 GitHub 侧栏。', 'alert'));
    root.dataset['surfaceState'] = 'failed';
  });
}
