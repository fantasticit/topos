import { DeleteFileButton } from '@topos/ui/shared/ui/DeleteFileButton.js';
import { useMemo, useState } from 'react';
import { Alert, Button, Input, Segmented, Select, Spin } from 'antd';
import { ArrowLeft, BookOpen, Network, RefreshCw, Search, Sparkles } from 'lucide-react';
import { WikiArticle } from './WikiArticle.js';
import { type WikiPage, type WikiSnapshot } from '@topos/plugin-wiki/browser';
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
          icon={<RefreshCw size={15} />}
          loading={props.port.loading}
          onClick={props.port.refresh}
        >
          刷新
        </Button>
        <Button
          icon={<Sparkles size={15} />}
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
      {props.port.loading ? (
        <div className={styles.empty}>
          <Spin />
          <p>正在读取知识库…</p>
        </div>
      ) : null}
      {snapshot !== undefined && !props.port.loading && snapshot.initialized ? (
        <div className={styles.layout}>
          <aside className={styles.navigation} aria-label="知识库页面">
            <Input
              aria-label="搜索知识库"
              prefix={<Search size={15} />}
              placeholder="搜索页面与正文"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              allowClear
            />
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
              {pages.slice(0, 150).map((item) => (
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
                    <span title={item.title}>{item.title}</span>
                  </Button>
                  {props.port.remove === undefined ? null : (
                    <DeleteFileButton
                      name={item.path}
                      workspace={
                        props.workspaces.find((one) => one.id === props.workspaceId)?.name ??
                        props.workspaceId
                      }
                      onDelete={async () => {
                        await props.port.remove?.(item.path);
                        setHistory((entries) =>
                          entries.filter((entry) => entry.split('#')[0] !== item.path),
                        );
                        if (page?.path === item.path) {
                          setSelected('');
                          setFragment('');
                          setMissing('');
                        }
                      }}
                    />
                  )}
                </div>
              ))}
            </div>
            {pages.length > 150 ? <p>已显示前 150 项，请搜索以缩小范围。</p> : null}
            {pages.length === 0 ? <p>没有匹配的页面，请调整搜索条件。</p> : null}
          </aside>
          <main className={styles.reader}>
            <div className={styles.readerTools}>
              <Button
                aria-label="返回上一页"
                icon={<ArrowLeft size={15} />}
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
              <span className={styles.path}>{page?.path}</span>
              <Segmented
                aria-label="知识库视图"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'read', label: '阅读', icon: <BookOpen size={14} /> },
                  { value: 'graph', label: '关系图', icon: <Network size={14} /> },
                ]}
              />
            </div>
            {missing === '' ? null : (
              <Alert
                type="warning"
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
          <WikiRelations
            snapshot={snapshot}
            page={page}
            onSelect={choose}
            onAsk={() => compose('根据当前页面和它引用的原始资料回答我的问题，回答中标明出处')}
          />
        </div>
      ) : null}
      {snapshot !== undefined && !props.port.loading && !snapshot.initialized ? (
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

function WikiRelations(props: {
  snapshot: WikiSnapshot;
  page: WikiPage | undefined;
  onSelect: (path: string) => void;
  onAsk: () => void;
}) {
  const outgoing = props.snapshot.links.filter((link) => link.from === props.page?.path);
  const incoming = props.snapshot.links.filter((link) => link.to === props.page?.path);
  const renderLinks = (paths: readonly string[]) =>
    [...new Set(paths)].map((path) => (
      <Button type="text" key={path} onClick={() => props.onSelect(path)}>
        {props.snapshot.pages.find((page) => page.path === path)?.title ?? path}
      </Button>
    ));
  const sources = outgoing.flatMap((link) =>
    link.to?.startsWith('raw/') === true ? [link.to] : [],
  );
  return (
    <aside className={styles.relations} aria-label="页面关系">
      <h3>来源资料</h3>
      {sources.length === 0 ? <p>此页没有可跳转的来源链接。</p> : renderLinks(sources)}
      <h3>引用此页</h3>
      {incoming.length === 0 ? (
        <p>还没有页面链接到这里。</p>
      ) : (
        renderLinks(incoming.map((link) => link.from))
      )}
      <h3>链接到</h3>
      {renderLinks(
        outgoing.flatMap((link) =>
          link.to !== null && !link.to.startsWith('raw/') ? [link.to] : [],
        ),
      )}
      {outgoing
        .filter((link) => link.to === null)
        .map((link, index) => (
          <p key={index}>未创建：{link.target}</p>
        ))}
      <Button icon={<Sparkles size={14} />} onClick={props.onAsk}>
        围绕此页提问
      </Button>
    </aside>
  );
}
