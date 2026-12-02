import { Alert, Button, Popover, Progress, Space, Tag, Typography } from 'antd';
import { createPortal } from 'react-dom';
import { useEffect, useState, type ReactNode } from 'react';
import manifest from '../../../../packages/topos-plugin-external-agent/package.json';
import menuStyles from '@/shared/ui/composer-menu.module.css';
import { sandboxModeLabelOf } from '@/shared/lib/sandbox-labels.js';
import { copy } from './catalog.mjs';

const strings = new Map(copy.map(([id, , value]) => [id, value]));
export function candidate(id: string, values: Record<string, string | number> = {}): string {
  return (strings.get(id) ?? id).replace(/\{(\w+)\}/g, (_, key: string) =>
    String(values[key] ?? `{${key}}`),
  );
}
function Text(props: { id: string; values?: Record<string, string | number> }) {
  return <span data-copy={props.id}>{candidate(props.id, props.values)}</span>;
}
export function engineIconSource(kind = 'codex') {
  const icon = manifest.toposPlugin.declares.brandIcons.find((item) => item.id === kind)!;
  const darkSrc = 'darkSrc' in icon ? icon.darkSrc : icon.src;
  return document.documentElement.dataset.scheme === 'dark' ? darkSrc : icon.src;
}
export function EngineIcon(props: { kind?: string }) {
  return <img className="draft-engine-icon" src={engineIconSource(props.kind)} alt="" />;
}
const sources = [
  { id: 'local-source-a', name: 'OpenAI', percent: 64, engine: 'codex', label: 'N01' },
  { id: 'local-source-b', name: 'Anthropic', percent: 79, engine: 'claude', label: 'N02' },
];
export function useModelMenuOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const update = () =>
      setOpen(Boolean(document.querySelector('[data-composer-model][aria-expanded="true"]')));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-expanded'],
    });
    return () => observer.disconnect();
  }, []);
  return open;
}
function quotaStateId(state: string | null) {
  if (state === 'stale') {
    return 'N12';
  }
  return state === 'none' ? 'N13' : 'N11';
}
export function QuotaSummary() {
  const menuOpen = useModelMenuOpen();
  const [open, setOpen] = useState(false);
  const state = new URLSearchParams(location.search).get('quotaState');
  const detail = (
    <div data-draft-change="Q02" className="draft-quota-detail">
      <Typography.Text strong>
        <Text id="N08" />
      </Typography.Text>
      {state ? (
        <p>
          <Text id={quotaStateId(state)} />
        </p>
      ) : (
        <>
          <p>
            OpenAI · <Text id="N07" values={{ percent: 64 }} />
          </p>
          <Progress percent={64} showInfo={false} size="small" />
          <p>
            <Text id="N09" values={{ duration: '3天' }} />
          </p>
          <Typography.Text type="secondary">
            <Text id="N10" values={{ time: '11:30' }} />
          </Typography.Text>
        </>
      )}
    </div>
  );
  let summary = (
    <>
      OpenAI · <Text id="N07" values={{ percent: 64 }} />
    </>
  );
  if (state) {
    summary = <Text id={quotaStateId(state)} />;
  }
  if (open) {
    summary = <Text id="N08" />;
  }
  return (
    <div className="draft-quota-summary" hidden={menuOpen}>
      <Popover
        open={open}
        onOpenChange={setOpen}
        trigger="click"
        placement="topRight"
        content={detail}
      >
        <Button type="text" size="small" data-quota-trigger data-draft-change="Q02">
          {summary}
        </Button>
      </Popover>
    </div>
  );
}
export function FailureNotice(props: { screen: string }) {
  const id = { 's06-missing': 'N14', 's07-version': 'N17', 's08-grant': 'N18', 's09-login': 'N20' }[
    props.screen
  ]!;
  return (
    <div className="draft-failure" data-draft-change={props.screen}>
      <Alert
        type="warning"
        showIcon
        title={
          <Text id={id} values={{ engine: 'Codex', current: '0.150.0', minimum: '0.160.0' }} />
        }
        description={
          <Space className="draft-failure-actions" wrap>
            <Button size="small">
              <Text id={props.screen === 's08-grant' ? 'N19' : 'N15'} />
            </Button>
            <Button
              size="small"
              onClick={() =>
                document.querySelector<HTMLButtonElement>('[data-composer-model]')?.click()
              }
            >
              <Text id="N16" />
            </Button>
          </Space>
        }
      />
    </div>
  );
}
function replaceText(node: HTMLElement | null, before: string, after: string) {
  if (!node) {
    return;
  }
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let child = walker.nextNode();
  while (child) {
    if (child.textContent === before) {
      child.textContent = after;
    }
    child = walker.nextNode();
  }
}
// 只为设计中增加了第四档的菜单补齐视口避让，不改产品组件。
export function settlePermissionMenu() {
  const menu = document.querySelector<HTMLElement>('[data-permission-menu]');
  const host = menu?.closest<HTMLElement>('[data-document-overlay]');
  if (!menu || !host) {
    return;
  }
  const anchor = host.getBoundingClientRect();
  const width = Math.min(280, window.innerWidth - 32);
  const left = Math.max(16, Math.min(anchor.left, window.innerWidth - width - 16));
  menu.style.setProperty('--draft-permission-left', `${left - anchor.left}px`);
  menu.style.setProperty('--draft-permission-height', `${Math.max(120, anchor.top - 60)}px`);
}
interface Target {
  key: string;
  node: HTMLElement;
  content: ReactNode;
}
function discover(scene: string): Target[] {
  const targets: Target[] = [];
  for (const [index, source] of sources.entries()) {
    const row = document.querySelector<HTMLElement>(
      `[data-model-option="local-model-${index === 0 ? 'a' : 'b'}"]`,
    );
    if (row) {
      targets.push({
        key: source.engine,
        node: row,
        content: (
          <div data-draft-change="M01" className="draft-engine-badge">
            <EngineIcon kind={source.engine} />
            <Text id={source.label} />
          </div>
        ),
      });
    }
    const heading = document.querySelector<HTMLElement>(
      `[data-model-channel-group="${source.id}"] h3`,
    );
    if (heading) {
      targets.push({
        key: source.id,
        node: heading,
        content: (
          <span data-draft-change="Q01" className="draft-source-quota">
            <Text id="N07" values={{ percent: source.percent }} />
            <Progress
              className="draft-quota-bar"
              percent={source.percent}
              showInfo={false}
              size="small"
            />
          </span>
        ),
      });
    }
  }
  const model = document.querySelector<HTMLElement>('[data-composer-model]');
  if (model) {
    const selected = model.dataset.modelId === 'local-model-b' ? 'claude' : 'codex';
    model.querySelector('svg')?.setAttribute('data-draft-replaced', 'true');
    targets.push({
      key: `selected-${selected}`,
      node: model,
      content: (
        <span
          data-draft-change="M02"
          className="draft-selected-engine"
          title={candidate(selected === 'codex' ? 'N01' : 'N02')}
        >
          <EngineIcon kind={selected} />
        </span>
      ),
    });
  }
  const trigger = document.querySelector<HTMLElement>('[data-permission-pick]');
  replaceText(trigger, sandboxModeLabelOf('workspace-write'), candidate('N03'));
  if (trigger) {
    trigger.dataset.draftChange = 'P01';
    trigger.title = `权限：${candidate('N03')}`;
  }
  const permissionMenu = document.querySelector<HTMLElement>('[data-permission-menu]');
  permissionMenu?.classList.add('draft-permission-menu');
  permissionMenu?.querySelector(':scope > p')?.classList.add('draft-permission-note');
  const rows = permissionMenu?.querySelectorAll<HTMLElement>('[data-sandbox-option]') ?? [];
  for (const row of rows) {
    row.dataset.draftChange = 'P01';
    row.dataset.draftPermissionRow = '';
  }
  const workspace =
    permissionMenu?.querySelector<HTMLElement>('[data-sandbox-option="workspace-write"]') ?? null;
  replaceText(workspace, sandboxModeLabelOf('workspace-write'), candidate('N03'));
  const danger =
    permissionMenu?.querySelector<HTMLElement>('[data-sandbox-option="danger-full-access"]') ??
    null;
  replaceText(danger, sandboxModeLabelOf('danger-full-access'), candidate('N05'));
  workspace?.parentElement?.classList.add('draft-permission-options');
  if (danger && !permissionMenu?.querySelector('[data-draft-auto-slot]')) {
    const slot = document.createElement('div');
    slot.dataset.draftAutoSlot = '';
    danger.before(slot);
  }
  const auto = permissionMenu?.querySelector<HTMLElement>('[data-draft-auto-slot]');
  if (auto) {
    targets.push({
      key: 'auto',
      node: auto,
      content: (
        <Button
          type="text"
          block
          className={menuStyles.row}
          data-draft-change="P02"
          data-draft-permission-row
        >
          <span className="draft-permission-copy">
            <Text id="N04" />
            <span className="draft-auto-note">
              <Text id="N06" />
            </span>
          </span>
        </Button>
      ),
    });
  }
  settlePermissionMenu();
  const approval = document.querySelector<HTMLElement>('[data-permission-header] strong');
  if (approval) {
    targets.push({
      key: 'issuer',
      node: approval,
      content: (
        <Tag data-draft-change="R01">
          <EngineIcon />
          <Text id="N01" />
        </Tag>
      ),
    });
  }
  if (scene === 's04-output') {
    const tool = document.querySelector<HTMLElement>(
      '[data-call-id="build-current"] [data-process-content]',
    );
    if (tool) {
      tool.dataset.draftChange = 'O01';
    }
  }
  if (scene === 's13-header-option') {
    const heading = document.querySelector<HTMLElement>('[data-workbar]');
    if (heading) {
      heading.dataset.draftChange = 'H01';
    }
  }
  return targets;
}
export function DraftExtensions(props: { scene: string }) {
  const [targets, setTargets] = useState<Target[]>([]);
  useEffect(() => {
    const update = () => {
      const next = discover(props.scene);
      setTargets((previous) =>
        previous.length === next.length &&
        previous.every(
          (target, index) => target.key === next[index]?.key && target.node === next[index]?.node,
        )
          ? previous
          : next,
      );
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [props.scene]);
  return targets.map(({ key, node, content }) => createPortal(content, node, key));
}
