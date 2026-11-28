import { BackButton } from '@topos/ui/shared/ui/BackButton.js';
import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { RefreshIcon } from '@topos/ui/shared/ui/RefreshIcon.js';
import { useMemo, useState } from 'react';
import { Alert, Dropdown, Segmented, Select } from 'antd';
import { Button, Input } from '@topos/ui/controls.js';
import {
  ArrowsClockwise,
  CaretRight,
  Folder,
  FolderOpen,
  GitFork,
  BookOpen,
  ClockCounterClockwise,
  Copy,
  DownloadSimple,
  FileDoc,
  FilePdf,
  FilePpt,
  FileText,
  Globe,
  Graph,
  ListBullets,
  MagnifyingGlass,
  Plus,
  Sparkle,
} from '@phosphor-icons/react';
import { WikiArticle } from './WikiArticle.js';
import { WikiFileActions } from './WikiFileActions.js';
import { WikiRelations } from './WikiRelations.js';
import { type WikiPage } from '@topos/plugin-wiki/browser';
import type { WikiService, WikiWorkspace } from '../model/ports.js';
import { useWiki, type WikiPort } from '../application/use-wiki.js';
import { WikiGraph } from './WikiGraph.js';
import styles from './wiki-pane.module.css';

const WIKI_GROUPS = [
  { value: 'all', label: '全部' },
  { value: 'pages', label: '知识' },
  { value: 'sources', label: '资料' },
] as const;

type WikiGroup = (typeof WIKI_GROUPS)[number]['value'];

/**
 * 一行前面那枚图标，**按"这是什么"分**而不是按"它长什么样"分。
 *
 * 判据先看知识库自己的分类（目录 / 约定 / 整理记录是知识库的结构，不是用户的资料），
 * 再看扩展名——收进来的资料原样保留后缀，而用户认得出的正是那个后缀。
 * 认不出来的落到通用文档图标：**不留暗档，但也不为每种冷门后缀单画一枚**。
 */
function kindIconOf(page: { readonly kind: string; readonly path: string }) {
  if (page.kind === 'index') {
    return ListBullets;
  }
  if (page.kind === 'log') {
    return ClockCounterClockwise;
  }
  if (page.kind === 'schema') {
    return BookOpen;
  }
  const extension = page.path.toLowerCase().split('.').pop() ?? '';
  if (extension === 'html' || extension === 'htm') {
    return Globe;
  }
  if (extension === 'pptx' || extension === 'ppt' || extension === 'key') {
    return FilePpt;
  }
  if (extension === 'pdf') {
    return FilePdf;
  }
  if (extension === 'docx' || extension === 'doc') {
    return FileDoc;
  }
  return FileText;
}

export function WikiRoute(props: {
  service: WikiService | undefined;
  workspaceId: string;
  workspaces: readonly WikiWorkspace[];
  onWorkspace: (id: string) => void;
  onCompose: (text: string) => void;
}) {
  const port = useWiki(props.service, props.workspaceId);
  return <WikiPane key={props.workspaceId} port={port} {...props} />;
}

export function WikiPane(props: {
  port: WikiPort;
  workspaceId: string;
  workspaces: readonly WikiWorkspace[];
  onWorkspace: (id: string) => void;
  onCompose: (text: string) => void;
}) {
  const [fragment, setFragment] = useState('');
  const [selected, setSelected] = useState('gen/index.md');
  const [history, setHistory] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<WikiGroup>('all');
  const [mode, setMode] = useState('read');
  const [missing, setMissing] = useState('');
  /*
   * **缺省全展开。** 收起来的目录树在一个只有两层、每层几行的结构上买不到什么，
   * 却让人每次都要先点一下才找得到东西；而搜索之后如果还要展开，搜索就废了。
   * 这里记的是**被收起来的那几个**，不是被展开的——于是新出现的目录天然是开着的。
   */
  const [collapsed, setCollapsed] = useState<readonly string[]>([]);
  const snapshot = props.port.snapshot;
  const page = snapshot?.pages.find((item) => item.path === selected) ?? snapshot?.pages[0];
  const choose = (path: string) => {
    setHistory((items) => [
      ...items,
      (page?.path ?? selected) + (fragment === '' ? '' : `#${fragment}`),
    ]);
    setSelected(path.split('#')[0] ?? path);
    setFragment(path.includes('#') ? path.slice(path.indexOf('#') + 1) : '');
    setMissing('');
    setMode('read');
  };
  const pages = useMemo(
    () =>
      snapshot?.pages.filter((item) => {
        const inGroup =
          group === 'all' ||
          (group === 'sources' ? item.kind === 'source' : item.kind !== 'source');
        const needle = query.trim().toLocaleLowerCase();
        return (
          inGroup &&
          `${item.title} ${item.path} ${item.text ?? ''}`.toLocaleLowerCase().includes(needle)
        );
      }) ?? [],
    [snapshot, group, query],
  );
  const compose = (action: string) =>
    props.onCompose(
      `请维护当前工作区的知识库：${action}${page === undefined ? '' : `。当前阅读页面：wiki/${page.path}`}。请先阅读 wiki/SCHEMA.md，并将结果写回知识库，保留来源引用。`,
    );
  return (
    <section className={styles.page} data-view="wiki">
      <header className={styles.toolbar}>
        <Select
          aria-label="知识库工作区"
          value={props.workspaceId || null}
          options={props.workspaces.map((item) => ({ value: item.id, label: item.name }))}
          onChange={props.onWorkspace}
          className={styles.workspace ?? ''}
        />
        <Button
          icon={
            <RefreshIcon waiting={props.port.loading && snapshot !== undefined}>
              <ArrowsClockwise size={15} />
            </RefreshIcon>
          }
          aria-busy={props.port.loading}
          aria-disabled={props.port.loading}
          onClick={() => {
            if (!props.port.loading) {
              props.port.refresh();
            }
          }}
        >
          刷新
        </Button>
        <Button
          icon={<Sparkle size={15} />}
          onClick={() => compose('检查缺失链接、孤立页面和未整理资料，并更新目录与整理记录')}
        >
          交给 AI 整理
        </Button>
      </header>
      {props.port.error === undefined ? null : (
        <Alert
          type="error"
          showIcon
          title="无法读取知识库"
          description={props.port.error}
          action={<Button onClick={props.port.refresh}>重试</Button>}
        />
      )}
      {props.port.loading && snapshot === undefined ? (
        <div className={styles.layout}>
          <WaitSkeleton className={styles.navigation} label="正在读取知识库" />
          <WaitSkeleton rows={5} />
        </div>
      ) : null}
      {snapshot !== undefined && snapshot.initialized ? (
        <div className={styles.layout}>
          <aside className={styles.navigation} aria-label="知识库页面">
            <Input
              aria-label="搜索知识库"
              prefix={<MagnifyingGlass size={15} />}
              placeholder="搜索页面与正文"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              allowClear
            />
            {/*
             * **「添加知识」摆在最显眼的地方**：这一页的日常动作只有两个——找一份已有的，
             * 或者放一份新的进来。此前放一份新的只能靠顶部那枚「交给 AI 整理」，而那句话
             * 说的是整理已有的，不是收录新的，两件事被并成了一个入口。
             *
             * 它交回输入框而不是直接落盘：收录要先读知识库自己的约定、再决定放在哪、
             * 还要更新目录与时间线——那是一次对话，不是一次点击。
             */}
            <Button
              className={styles.add ?? ''}
              icon={<Plus size={15} />}
              data-wiki-add="true"
              onClick={() =>
                compose('我要把一份资料收录进知识库，请先告诉我你需要什么，然后收录并更新目录')
              }
            >
              添加知识
            </Button>
            <div className={styles.groupTabs} role="tablist" aria-label="知识库内容类型">
              {WIKI_GROUPS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={group === item.value}
                  className={styles.groupTab}
                  onClick={() => setGroup(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className={styles.muted}>{pages.length} 个结果</span>
            <div className={styles.pageList}>
              {foldersOf(pages.slice(0, 150)).map((folder) => (
                <div key={folder.name || '.'} className={styles.folder}>
                  {folder.name === '' ? null : (
                    <Button
                      type="text"
                      htmlType="button"
                      className={styles.folderRow ?? ''}
                      data-wiki-folder={folder.name}
                      aria-expanded={!collapsed.includes(folder.name)}
                      onClick={() =>
                        setCollapsed((names) =>
                          names.includes(folder.name)
                            ? names.filter((one) => one !== folder.name)
                            : [...names, folder.name],
                        )
                      }
                    >
                      <CaretRight size={12} className={styles.caret} aria-hidden />
                      {collapsed.includes(folder.name) ? (
                        <Folder size={15} className={styles.rowIcon} aria-hidden />
                      ) : (
                        <FolderOpen size={15} className={styles.rowIcon} aria-hidden />
                      )}
                      <span>{folder.name}</span>
                      <span className={styles.folderCount}>{folder.pages.length}</span>
                    </Button>
                  )}
                  {collapsed.includes(folder.name)
                    ? null
                    : folder.pages.map((item) => (
                        <div
                          key={item.path}
                          className={styles.pageEntry}
                          data-active={item.path === page?.path || undefined}
                        >
                          <Button
                            type="text"
                            htmlType="button"
                            data-wiki-page={item.path}
                            aria-current={item.path === page?.path ? 'page' : undefined}
                            onClick={() => choose(item.path)}
                          >
                            {/*
                             * 图标只是**辅助**：它旁边永远有标题，而颜色与形状都不承担
                             *「这一行是不是当前」——那件事由整行的底色说（`control/rules/ux-design-principles.md`
                             * §2：状态判据只有一处，且不只靠颜色）。
                             */}
                            <PageIcon page={item} />
                            <span title={item.title}>{item.title}</span>
                          </Button>
                          {props.port.remove === undefined ? null : (
                            <WikiFileActions
                              path={item.path}
                              workspace={
                                props.workspaces.find((one) => one.id === props.workspaceId)
                                  ?.name ?? props.workspaceId
                              }
                              port={props.port}
                              onDeleted={() => {
                                setHistory((entries) =>
                                  entries.filter((entry) => entry.split('#')[0] !== item.path),
                                );
                                if (page?.path === item.path) {
                                  setSelected('');
                                  setFragment('');
                                  setMissing('');
                                }
                              }}
                              onRenamed={(next) => {
                                setHistory((entries) =>
                                  entries.map((entry) =>
                                    entry.split('#')[0] === item.path
                                      ? [next, ...entry.split('#').slice(1)].join('#')
                                      : entry,
                                  ),
                                );
                                if (page?.path === item.path) {
                                  setSelected(next);
                                }
                              }}
                            />
                          )}
                        </div>
                      ))}
                </div>
              ))}
            </div>
            {pages.length > 150 ? <p>已显示前 150 项，请搜索以缩小范围。</p> : null}
            {pages.length === 0 ? <p>没有匹配的页面，请调整搜索条件。</p> : null}
          </aside>
          <main className={styles.reader}>
            <div className={styles.readerTools}>
              <BackButton
                aria-label="返回上一页"
                disabled={history.length === 0}
                onClick={() => {
                  const previous = history.at(-1) ?? selected;
                  setSelected(previous.split('#')[0] ?? previous);
                  setFragment(
                    previous.includes('#') ? previous.slice(previous.indexOf('#') + 1) : '',
                  );
                  setHistory((items) => items.slice(0, -1));
                  setMissing('');
                }}
              />
              <span className={styles.path} title={page?.path}>
                {page?.path}
              </span>
              {page === undefined || mode !== 'read' ? null : (
                <Dropdown
                  trigger={['click']}
                  placement="bottomRight"
                  popupRender={() => (
                    <div className={styles.relationsPanel}>
                      <WikiRelations
                        snapshot={snapshot}
                        page={page}
                        onSelect={choose}
                        onAsk={() =>
                          compose('根据当前页面和它引用的原始资料回答我的问题，回答中标明出处')
                        }
                      />
                    </div>
                  )}
                >
                  <Button
                    type="text"
                    aria-label="这一页的关系"
                    data-wiki-relations="true"
                    icon={<GitFork size={15} />}
                  />
                </Dropdown>
              )}
              {page === undefined ? null : (
                <>
                  <Button
                    type="text"
                    aria-label="复制这一页的正文"
                    data-wiki-copy="true"
                    icon={<Copy size={15} />}
                    onClick={() => {
                      void copyToClipboard(page.text ?? '');
                    }}
                  />
                  <Button
                    type="text"
                    aria-label="下载这一页"
                    data-wiki-download="true"
                    icon={<DownloadSimple size={15} />}
                    onClick={() => {
                      downloadText(page.path, page.text ?? '');
                    }}
                  />
                </>
              )}
              <Segmented
                aria-label="知识库视图"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'read', label: '阅读', icon: <BookOpen size={14} /> },
                  { value: 'graph', label: '关系图', icon: <Graph size={14} /> },
                ]}
              />
            </div>
            {missing === '' ? null : (
              <Alert
                type="warning"
                data-wiki-missing={missing}
                title={`尚未找到链接目标：${missing}`}
                closable
                onClose={() => setMissing('')}
              />
            )}
            {mode === 'graph' ? (
              <WikiGraph snapshot={snapshot} selected={page?.path ?? ''} onSelect={choose} />
            ) : null}
            {mode === 'read' && page === undefined ? (
              <div className={styles.empty}>知识库还没有页面。可交给 AI 收录资料并建立索引。</div>
            ) : null}
            {mode === 'read' && page !== undefined ? (
              <WikiArticle
                key={`${props.workspaceId}:${page.path}`}
                image={props.port.image}
                page={page}
                fragment={fragment}
                navigationRevision={history.length}
                snapshot={snapshot}
                onSelect={choose}
                onMissing={setMissing}
              />
            ) : null}
          </main>
        </div>
      ) : null}
      {snapshot !== undefined && !snapshot.initialized ? (
        <div className={styles.empty}>
          <BookOpen size={32} />
          <h2>把资料沉淀为可探索的知识</h2>
          <p>由 AI 收录资料、整理页面和建立链接；你可以在这里阅读、追溯出处与探索关系。</p>
          <Button
            type="primary"
            onClick={() =>
              props.onCompose('请初始化当前工作区的知识库，然后询问我希望收录哪些资料。')
            }
          >
            与 AI 建立知识库
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/**
 * 把一串路径折成**目录树**。
 *
 * 知识库本来就是有结构的：`gen/` 是 AI 整理出来的知识，`raw/` 是原样收进来的资料，
 * 而此前左栏把它们平铺成一列——七八页时还看得过来，几十页之后那一列只是一堆标题，
 * 用户认不出哪几页属于同一份资料。
 *
 * **只按第一段分组，不做多层递归**：知识库的布局是约定好的两层（目录 / 文件），
 * 真出现第三层时把余下的路径整段当文件名显示——那比画一棵深不见底的树好读。
 * 根目录下的散页归到一个空名字的组里，由调用点决定摆在最前。
 */
interface WikiFolder {
  readonly name: string;
  readonly pages: readonly WikiPage[];
}

function foldersOf(pages: readonly WikiPage[]): readonly WikiFolder[] {
  const groups = new Map<string, WikiPage[]>();
  for (const page of pages) {
    const cut = page.path.indexOf('/');
    const name = cut < 0 ? '' : page.path.slice(0, cut);
    const bucket = groups.get(name);
    if (bucket === undefined) {
      groups.set(name, [page]);
    } else {
      bucket.push(page);
    }
  }
  return [...groups]
    .map(([name, items]) => ({ name, pages: items }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/** 一行前面那枚图标。抽成组件是为了让调用点只剩一句话。 */
function PageIcon(props: { page: WikiPage }) {
  const Icon = kindIconOf(props.page);
  return <Icon size={15} className={styles.rowIcon} aria-hidden />;
}

/**
 * 把这一页存成本地文件。
 *
 * **不经宿主**：这一页的正文已经在内存里（`snapshot.pages` 带着它），再走一趟 RPC
 * 只是把同一份字节搬两遍。`URL.revokeObjectURL` 必须配对调用，否则每下载一次就漏一份
 * 正文在内存里，而这一页的正文可以很长。
 */
function downloadText(path: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = path.split('/').pop() ?? 'wiki.md';
  anchor.click();
  URL.revokeObjectURL(url);
}

/**
 * 写剪贴板，**并如实吞掉失败**。
 *
 * 非安全上下文的 webview 里 `navigator.clipboard` 整个不在。这一处不报错也不谎报：
 * 它旁边就是下载按钮，那是同一件事的另一条路——而在一枚图标按钮上摆不下一句解释。
 */
async function copyToClipboard(text: string): Promise<void> {
  await navigator.clipboard?.writeText(text).catch(() => undefined);
}
