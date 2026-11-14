/* eslint-env browser */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Dropdown, Segmented, Select, Tooltip } from 'antd';
import {
  ArrowLeft,
  ArrowUpRight,
  ArrowsClockwise,
  CaretDown,
  CaretLeft,
  CaretRight,
  Circle,
  CircleDashed,
  FolderSimple,
  GitMerge,
  GithubLogo,
  GitPullRequest,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';

const issues = [
  '恢复网络后重复提交任务',
  '在窄窗中显示完整附件标题',
  '切换工作区后列表跳回顶部',
  '差异预览偶尔无法打开',
  '同步失败后缺少重试入口',
  '保留终端窗格尺寸',
];
const pulls = [
  '修复离线队列的重复提交',
  '保存列表的滚动位置',
  '统一附件读取错误提示',
  '改进长文件的差异预览',
  '补充本地仓库配置说明',
  '修复键盘返回后的焦点',
];
const times = ['2 小时前', '5 小时前', '昨天', '昨天', '11 月 12 日', '11 月 11 日'];
const statusByKind = {
  Issues: ['open', 'closed', 'open', 'open', 'closed', 'open'],
  PR: ['pull', 'merged', 'draft', 'pull', 'closed', 'pull'],
};
const states = {
  open: [Circle, '未关闭'],
  pull: [GitPullRequest, '未关闭'],
  merged: [GitMerge, '已合并'],
  closed: [XCircle, '已关闭'],
  draft: [CircleDashed, '草稿'],
};
const views = [
  ['列表互动', 'list'],
  ['首次加载', 'loading'],
  ['后台更新', 'updating'],
  ['更新失败', 'stale'],
  ['首次读取失败', 'failed'],
  ['空列表', 'empty'],
  ['未关联仓库', 'missing'],
];

function IconButton({ icon: Icon, label, ...props }) {
  const button = (
    <Button
      type="text"
      className="icon-button"
      aria-label={label}
      icon={<Icon size={16} />}
      {...props}
    />
  );
  return <Tooltip title={label}>{button}</Tooltip>;
}

function RepositoryMenu({ missing }) {
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [
          {
            key: 'current',
            label: 'acme / sync',
            icon: <GithubLogo size={16} />,
            disabled: missing,
          },
          { type: 'divider' },
          { key: 'folder', label: '选择本地仓库…', icon: <FolderSimple size={16} /> },
        ],
      }}
    >
      <Button type="text" className="repo-button" icon={<GithubLogo size={18} weight="fill" />}>
        <span>{missing ? '选择仓库' : 'acme / sync'}</span>
        <CaretDown size={12} aria-hidden />
      </Button>
    </Dropdown>
  );
}

function Pagination({ page, setPage }) {
  return (
    <nav aria-label="列表分页" className="pagination">
      <IconButton
        label="上一页"
        icon={CaretLeft}
        disabled={page === 1}
        onClick={() => setPage(page - 1)}
      />
      <span>
        第 <b>{page}</b> 页
      </span>
      <IconButton
        label="下一页"
        icon={CaretRight}
        disabled={page === 3}
        onClick={() => setPage(page + 1)}
      />
    </nav>
  );
}

function ItemList({ kind, page, open, listRef }) {
  const titles = kind === 'Issues' ? issues : pulls;
  const offset = kind === 'Issues' ? 84 : 128;
  return (
    <div className="list" ref={listRef} aria-label={kind + ' 列表'} tabIndex={0}>
      {titles.map((title, i) => {
        const [Status, label] = states[statusByKind[kind][i]];
        const id = offset - i - (page - 1) * titles.length;
        return (
          <button
            className="item"
            key={id}
            data-item-id={id}
            onClick={() => open({ title, id, label })}
          >
            <Status
              size={16}
              className={'state ' + statusByKind[kind][i]}
              role="img"
              aria-label={label}
            />
            <span className="number">#{id}</span>
            <span className="item-title">{title}</span>
            <span className="time">{times[i]}</span>
          </button>
        );
      })}
    </div>
  );
}

function Detail({ item, kind, back }) {
  return (
    <div
      className="detail"
      onKeyDown={(event) => {
        if (event.key === 'Escape') back();
      }}
    >
      <div className="top">
        <Button type="text" icon={<ArrowLeft size={16} />} onClick={back}>
          返回 {kind}
        </Button>
        <Button type="text" icon={<ArrowUpRight size={15} />} iconPlacement="end">
          在 GitHub 查看
        </Button>
      </div>
      <article className="detail-content">
        <div className="eyebrow">
          #{item.id}
          <span>{item.label}</span>
        </div>
        <h2 tabIndex={-1} ref={(node) => node?.focus({ preventScroll: true })}>
          {item.title}
        </h2>
        <p>恢复网络后，待同步的请求可能被发送两次。</p>
        <h3>验证步骤</h3>
        <p>断开网络并提交一个任务。恢复网络后，检查待同步队列和提交记录。</p>
      </article>
      <footer className="footer repair">
        <Select
          aria-label="代码代理"
          defaultValue="Codex"
          options={[{ value: 'Codex' }, { value: 'Claude Code' }]}
        />
        <Button type="primary">启动修复</Button>
      </footer>
    </div>
  );
}

function Panel({ demo, initialKind = 'PR', narrow = false, onRetry, onRefresh }) {
  const [kind, setKind] = useState(initialKind);
  const [pages, setPages] = useState({ Issues: 1, PR: 1 });
  const [item, setItem] = useState();
  const list = useRef(null);
  const positions = useRef({});
  const focus = useRef(null);
  const page = pages[kind];
  const key = kind + page;
  const visible = ['list', 'stale', 'updating'].includes(demo);
  function save() {
    positions.current[key] = list.current?.scrollTop ?? 0;
  }
  useLayoutEffect(() => {
    if (list.current) {
      list.current.scrollTop = positions.current[key] ?? 0;
      if (focus.current !== null) {
        list.current
          .querySelector('[data-item-id="' + focus.current + '"]')
          ?.focus({ preventScroll: true });
        focus.current = null;
      }
    }
  }, [key, item, demo]);
  return (
    <section className={'panel' + (narrow ? ' narrow' : '')} aria-label="GitHub 侧栏">
      {item ? (
        <Detail
          item={item}
          kind={kind}
          back={() => {
            focus.current = item.id;
            setItem(undefined);
          }}
        />
      ) : (
        <>
          <div className="top">
            <RepositoryMenu missing={demo === 'missing'} />
            <IconButton
              icon={ArrowsClockwise}
              label="刷新列表"
              onClick={() => {
                save();
                onRefresh?.();
              }}
              disabled={demo === 'missing'}
            />
          </div>
          <div className="bar">
            <Segmented
              aria-label="列表类型"
              value={kind}
              options={['Issues', 'PR']}
              onChange={(value) => {
                save();
                setKind(value);
              }}
            />
            {demo === 'loading' && (
              <span role="status" className="sync">
                <ArrowsClockwise size={13} />
                正在读取 {kind}…
              </span>
            )}
          </div>
          {visible ? (
            <ItemList
              kind={kind}
              page={page}
              listRef={list}
              open={(one) => {
                save();
                setItem(one);
              }}
            />
          ) : (
            <div className="list">
              {demo === 'loading' ? null : (
                <div className="empty">
                  {demo === 'failed' && <WarningCircle size={20} />}
                  <b>
                    {demo === 'failed'
                      ? '无法读取 ' + kind
                      : demo === 'missing'
                        ? '未关联 GitHub 仓库'
                        : '此仓库暂无 ' + kind}
                  </b>
                  {demo === 'missing' && <span>从页头选择包含 GitHub 远端的本地目录。</span>}
                  {demo === 'failed' && (
                    <div>
                      <Button onClick={onRetry}>重试</Button>
                      <Button type="text">连接设置</Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          <footer className="footer">
            <div className="feedback" aria-live="polite">
              {demo === 'updating' && (
                <span className="sync">
                  <ArrowsClockwise size={13} />
                  正在更新
                </span>
              )}
              {demo === 'stale' && (
                <>
                  <span className="sync">
                    <WarningCircle size={14} />
                    更新失败
                  </span>
                  <Button type="text" size="small" onClick={onRetry}>
                    重试
                  </Button>
                </>
              )}
            </div>
            {visible && (
              <Pagination
                page={page}
                setPage={(next) => {
                  save();
                  setPages({ ...pages, [kind]: next });
                }}
              />
            )}
          </footer>
        </>
      )}
    </section>
  );
}

function Review() {
  const [demo, setDemo] = useState('list');
  return (
    <main>
      <header className="review-head">
        <p>TOPOS / 设计评审</p>
        <h1>GitHub 侧栏</h1>
        <span>v6 · 待确认</span>
      </header>
      <div className="review-bar">
        <Segmented
          aria-label="演示状态"
          value={demo}
          onChange={setDemo}
          options={views.map(([label, value]) => ({ label, value }))}
        />
      </div>
      <div className="previews">
        <figure>
          <figcaption>浅色 · 常规侧栏</figcaption>
          <SurfaceConfigProvider scheme="light">
            <Panel
              demo={demo}
              onRetry={() => setDemo('list')}
              onRefresh={() => setDemo('updating')}
            />
          </SurfaceConfigProvider>
        </figure>
        <figure className="dark">
          <figcaption>深色 · 340 px 窄栏</figcaption>
          <SurfaceConfigProvider scheme="dark">
            <Panel
              demo={demo === 'list' ? 'updating' : demo}
              narrow
              onRetry={() => setDemo('list')}
              onRefresh={() => setDemo('updating')}
            />
          </SurfaceConfigProvider>
        </figure>
      </div>
      <p className="review-note">
        可试切换 Issues／PR、翻页和打开详情。顶部可预览加载、更新失败等状态。
      </p>
    </main>
  );
}
createRoot(document.querySelector('#root')).render(<Review />);
