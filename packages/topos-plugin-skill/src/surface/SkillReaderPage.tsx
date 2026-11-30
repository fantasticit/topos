import { useCallback, useEffect, useState, type MutableRefObject, type ReactNode } from 'react';
import { ActionButton, DangerConfirmation, TextAreaField } from '@topos/ui/v6.js';
import type { LibraryCall, LibraryItem } from './library-client.js';
import { useSkillDocument } from './use-skill-document.js';
import { useReadingPosition } from './use-reading-position.js';
import { bundledSkillReadingBody, readableSkillBody } from './markdown-body.js';
import { SkillDetailDrawer } from './SkillDetailDrawer.js';
import { SkillMarkdownBody } from './skill-markdown-body.js';

export type LeaveGuard = (next: () => void) => void;
export function SkillReaderPage(props: {
  readonly item: LibraryItem;
  readonly call: LibraryCall;
  readonly guard: MutableRefObject<LeaveGuard>;
  readonly actions: ReactNode;
  readonly onClose: () => void;
  readonly sources: ReactNode;
}) {
  const state = useSkillDocument(props.call, props.item.resource);
  const [leaving, setLeaving] = useState<() => void>();
  const reading = useReadingPosition(
    props.call,
    props.item.resource,
    state.document,
    state.recovery,
  );
  const { scroll, progress } = reading;
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  const bindPane = useCallback(
    (node: HTMLDivElement | null) => {
      scroll.current = node;
      setPane(node);
    },
    [scroll],
  );
  const original = readableSkillBody(state.document?.body ?? '');
  const bundled =
    props.item.resource.kind === 'catalog'
      ? props.item.source?.catalogId === 'topos-builtin'
      : props.item.resource.origin === 'builtin';
  const body = bundled ? bundledSkillReadingBody(original) : original;
  // 目录展示名是用户标题的唯一来源，原文与编辑值不受展示替换影响。
  const text =
    props.item.resource.kind === 'catalog' ||
    (props.item.resource.kind === 'local' && props.item.resource.origin === 'builtin')
      ? body.replace(/^\s*# [^\r\n]+/u, `# ${props.item.displayName}`)
      : body;
  const [headings, setHeadings] = useState<readonly string[]>([]);
  useEffect(() => {
    if (pane === null) {
      return;
    }
    const read = () => {
      const next = [
        ...pane.querySelectorAll(
          'article h1,article h2,article h3,article h4,article h5,article h6',
        ),
      ].map((heading) => heading.textContent ?? '');
      setHeadings((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
      );
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(pane, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [pane]);
  let content: ReactNode = <p role="status">正在读取正文…</p>;
  let caption = `阅读进度 ${progress}%`;
  if (state.editing) {
    caption = {
      idle: '正文尚未修改',
      saving: '正在保存草稿…',
      saved: '草稿已保存到本机',
      failed: '草稿尚未保存，请重试',
    }[state.draftStatus];
  }
  if (state.document !== undefined) {
    content = (
      <article className="skill-document">
        <SkillMarkdownBody
          text={text}
          currentPath={state.document.path}
          files={state.files?.files.map((file) => file.path) ?? []}
          onFile={(file) => requestLeave(() => state.setPath(file))}
        />
      </article>
    );
    if (!/\.md(?:own)?$/iu.test(state.document.path)) {
      content = (
        <pre className="skill-source-code">
          <code>{state.document.body}</code>
        </pre>
      );
    }
    if (state.editing) {
      content = (
        <TextAreaField
          label="主正文原文"
          value={state.body}
          disabled={state.busy}
          onChange={(event) => state.update(event.target.value)}
        />
      );
    }
    if (state.document.unavailable !== undefined) {
      content = (
        <p role="status">
          {state.document.unavailable === 'binary'
            ? '此文件为二进制文件，无法显示文本。'
            : '此文件超过在线阅读上限，请使用本机编辑器查看。'}
        </p>
      );
    }
  }
  const requestLeave: LeaveGuard = (next) => {
    if (state.busy) {
      return;
    }
    if (state.editing) {
      setLeaving(() => next);
    } else {
      next();
    }
  };
  useEffect(() => {
    props.guard.current = requestLeave;
    return () => {
      props.guard.current = (next) => next();
    };
  });
  return (
    <SkillDetailDrawer
      open
      rootClassName="skill-hub-drawer skill-local-drawer"
      status={caption}
      title={
        <div>
          <p className="skill-eyebrow">{skillOriginLabel(props.item)}</p>
          <h2>{props.item.displayName}</h2>
          <p>{props.item.description}</p>
          <small>{[props.item.author, props.item.version].filter(Boolean).join(' · ')}</small>
        </div>
      }
      footer={
        <div className="skill-actions">
          <ActionButton onClick={() => requestLeave(props.onClose)}>关闭</ActionButton>
          {state.editing ? null : props.actions}
          {state.document?.editable && !state.editing ? (
            <ActionButton onClick={() => state.setEditing(true)}>编辑主正文</ActionButton>
          ) : null}
          {state.editing ? (
            <>
              <ActionButton disabled={state.busy} onClick={() => requestLeave(() => undefined)}>
                取消编辑
              </ActionButton>
              <ActionButton
                emphasis="primary"
                loading={state.busy}
                onClick={() => {
                  void state.save().catch(() => undefined);
                }}
              >
                保存
              </ActionButton>
            </>
          ) : null}
        </div>
      }
      onClose={() => requestLeave(props.onClose)}
      destroyOnHidden
    >
      <section
        className="skill-reading"
        onKeyDownCapture={(event) => {
          if (
            state.editing &&
            event.key === 'Escape' &&
            !(event.target instanceof Element && event.target.closest('[role="dialog"]') !== null)
          ) {
            event.stopPropagation();
            event.preventDefault();
            requestLeave(() => undefined);
          }
        }}
      >
        {props.sources}
        {reading.failed ? (
          <p role="status">阅读位置未能保存到本机，下次打开时可能需要重新定位。</p>
        ) : null}
        {state.error === undefined ? null : (
          <div role="alert" className="skill-feedback">
            {state.error}{' '}
            <ActionButton onClick={() => requestLeave(state.refresh)}>重新读取</ActionButton>
          </div>
        )}
        {state.recovery?.draft === undefined || state.editing ? null : (
          <div className="skill-feedback" role="status">
            {state.recovery.draft.recovery === 'restorable'
              ? '此文件有尚未提交的本机草稿。'
              : '本机草稿与当前文件不同，不能直接覆盖当前文件。'}
            {state.recovery.draft.recovery === 'restorable' ? (
              <ActionButton onClick={state.restore}>恢复草稿</ActionButton>
            ) : (
              <ActionButton
                onClick={() => {
                  void navigator.clipboard
                    .writeText(state.recovery!.draft!.body)
                    .catch(() => state.setError('无法复制草稿，请检查剪贴板权限。'));
                }}
              >
                复制草稿
              </ActionButton>
            )}
            <ActionButton onClick={() => setLeaving(() => () => undefined)}>放弃草稿</ActionButton>
          </div>
        )}
        <div className="skill-reader-layout">
          <aside className="skill-file-rail">
            <h2>文件</h2>
            <nav aria-label="技能文件">
              {state.files?.files.map((file) => (
                <ActionButton
                  key={file.path}
                  emphasis="tool"
                  aria-current={file.path === state.document?.path ? 'page' : undefined}
                  onClick={() => requestLeave(() => state.setPath(file.path))}
                >
                  {file.path}
                  <small>{Math.ceil(file.bytes / 1024)} KB</small>
                </ActionButton>
              ))}
            </nav>
            {state.files?.truncated ? <p>文件过多，列表未完整显示。</p> : null}
            <h2>本文目录</h2>
            <nav aria-label="本文目录">
              {headings.map((heading, index) => (
                <ActionButton
                  emphasis="tool"
                  key={index}
                  onClick={() =>
                    scroll.current
                      ?.querySelectorAll('h1,h2,h3,h4,h5,h6')
                      .item(index)
                      ?.scrollIntoView({ block: 'start' })
                  }
                >
                  {heading}
                </ActionButton>
              ))}
            </nav>
          </aside>
          <div className="skill-document-pane" ref={bindPane} onScroll={reading.onScroll}>
            <div className="skill-document-caption">
              <span>{state.document?.path}</span>
            </div>
            {content}
          </div>
        </div>
        <DangerConfirmation
          open={leaving !== undefined}
          title="放弃尚未提交的修改？"
          confirmLabel="放弃修改"
          onClose={() => setLeaving(undefined)}
          onConfirm={async () => {
            await state.discard();
            leaving?.();
          }}
        >
          <p>放弃后将清除本机草稿，已保存的正文保持不变。</p>
        </DangerConfirmation>
      </section>
    </SkillDetailDrawer>
  );
}

function skillOriginLabel(item: LibraryItem): string {
  if (item.resource.kind === 'catalog') {
    return item.source?.catalogId === 'topos-builtin' ? '随附技能 · 只读' : '已导入技能 · 只读';
  }
  if (item.resource.origin === 'builtin') {
    return '随附技能 · 只读';
  }
  return `本地技能 · ${{ user: '当前用户', workspace: '当前工作区' }[item.resource.origin]}`;
}
