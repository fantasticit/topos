import { ComposerMenuSlot } from './composer-toolbar-context.js';
import { FolderPlus } from 'lucide-react';
import type { SummonRef } from '@topos/core/protocol';
import { Button } from '@topos/ui/controls.js';
import {
  ChevronRight as CaretRight,
  Plus,
  Puzzle as PuzzlePiece,
  Bot as Robot,
} from '@topos/ui/icons.js';
import { useState, type ReactNode } from 'react';

import styles from '@/features/conversation/ui/composer/composer-plus.module.css';
import type { SummonPort } from '@/features/launchpad/application/index.js';
import { SummonPicker } from '@/features/launchpad/index.js';
import type { SummonCard } from '@/features/launchpad/model/index.js';
import {
  CandidateAvatar,
  type CandidateImageRef,
  type MentionSection,
} from '@/features/mention-sources/index.js';
import { cx } from '@/shared/lib/cx.js';
import type { Mention } from '@/shared/lib/mention.js';
import { useDismiss } from '@/shared/lib/use-dismiss.js';
import { DocumentOverlay } from '@topos/ui/shared/ui/DocumentOverlay.js';
import menu from '@/shared/ui/composer-menu.module.css';

/** 添加内容入口；运行配置与状态由框外操作行承担。 */
type PlusPane = 'root' | 'summon-expert' | 'summon-group' | `extension:${string}`;

function extensionKey(section: MentionSection): PlusPane {
  return `extension:${section.owner}:${section.source}`;
}

function selectableSection(
  section: MentionSection,
): section is MentionSection & { readonly mentionKind: string } {
  return section.mentionKind !== undefined && section.candidates.length > 0;
}

/** 两类执行配置共用一个入口，进入后按目录分组。 */
const SUMMON_PANES = [{ pane: 'summon-expert' as const, label: '智能体', icon: Robot }];

/**
 * **入参就是这一档剩下的全部。**
 *
 * 选人入口撤掉那一轮，五个入参留在了签名里，调用方也老实传着，而渲染体一个字都不读。
 * 那不是"留着以后用"——TypeScript 不会为此报一个字，屏幕上也看不出区别，于是它能
 * 一直躺着。**签名里只留读得到的那几个**，多一个就是一句没人验证的承诺。
 */
export function ComposerPlus(props: {
  renderAttachment?: ((close: () => void) => ReactNode) | undefined;
  onAddFolder?: (() => Promise<void>) | undefined;
  onAddFiles?: (() => void) | undefined;
  onOpenChange?: (open: boolean) => void;
  /**
   * 召唤。**不给即那两档整个不出现**——摆一个点了没反应的入口比不摆更糟。
   *
   * 它不是 mention：选中发的是一次真的状态变更（`summon.select`），而 mention 只是
   * 往编辑器里插一段文本。两者在这一层长得像，语义完全不同。
   */
  summon?: SummonPort | undefined;
  extensions?: readonly MentionSection[] | undefined;
  readImage?: ((ref: CandidateImageRef) => Promise<string | undefined>) | undefined;
  cachedImage?: ((ref: CandidateImageRef) => string | undefined) | undefined;
  invalidateImage?: ((ref: CandidateImageRef) => void) | undefined;
  onOpenSources?: (() => void) | undefined;
  onPickExtension?: ((mention: Mention) => void) | undefined;
}) {
  const [pane, setPane] = useState<PlusPane | null>(null);
  const [query, setQuery] = useState('');
  const setOpen = (next: PlusPane | null) => {
    setPane(next);
    props.onOpenChange?.(next !== null);
  };
  const root = useDismiss(pane !== null, () => {
    setOpen(null);
  });
  const cardsOf = (which: PlusPane): readonly SummonCard[] =>
    which === 'summon-group' ? (props.summon?.groups ?? []) : (props.summon?.experts ?? []);
  const defaultSummonPane = cardsOf('summon-expert').length > 0 ? 'summon-expert' : 'summon-group';
  const extensions = (props.extensions ?? []).filter(selectableSection);
  const activeExtension =
    props.onPickExtension === undefined
      ? undefined
      : extensions.find((section) => extensionKey(section) === pane);
  const takeSummon = (ref: SummonRef): void => {
    props.summon?.onSummon?.(ref);
    setOpen(null);
    setQuery('');
  };
  return (
    <div
      className={styles.wrap}
      ref={root}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && pane !== null) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(null);
          setQuery('');
        }
      }}
    >
      <Button
        type="text"
        htmlType="button"
        data-plus-toggle="true"
        aria-expanded={pane !== null}
        aria-label="添加"
        icon={<Plus size={16} />}
        onClick={() => {
          if (pane === null) {
            // 清单要露面之前先把召唤目录取回来——模型可能刚刚装上一个新的专家包。
            props.summon?.onOpen?.();
            props.onOpenSources?.();
          }
          setOpen(pane === null ? 'root' : null);
          setQuery('');
        }}
      />
      <DocumentOverlay anchor={root} open={pane !== null}>
        <div className={styles.flyout}>
          <div
            className={cx(menu.panel, styles.categories)}
            data-plus-menu={pane === null ? undefined : 'true'}
          >
            {props.renderAttachment?.(() => setOpen(null))}
            <ComposerMenuSlot />
            {props.onAddFiles === undefined ? null : (
              <Button
                type="text"
                block
                className={menu.row ?? ''}
                onClick={() => {
                  setOpen(null);
                  props.onAddFiles?.();
                }}
              >
                <FolderPlus size={16} />
                <span className={menu.name}>添加文件</span>
              </Button>
            )}
            {props.onAddFolder === undefined ? null : (
              <Button
                type="text"
                block
                className={menu.row ?? ''}
                onClick={() => {
                  setOpen(null);
                  void props.onAddFolder?.();
                }}
              >
                <FolderPlus size={16} />
                <span className={menu.name}>添加文件夹</span>
              </Button>
            )}
            {pane === null ? null : (
              <>
                {SUMMON_PANES.filter(
                  () =>
                    (props.summon?.experts.length ?? 0) + (props.summon?.groups.length ?? 0) > 0,
                ).map((entry) => (
                  <PlusEntry
                    key={entry.pane}
                    pane={entry.pane}
                    label={entry.label}
                    icon={entry.icon}
                    active={pane === 'summon-expert' || pane === 'summon-group'}
                    onOpen={(next) => {
                      setPane(next === 'summon-expert' ? defaultSummonPane : next);
                      props.onOpenChange?.(true);
                    }}
                  />
                ))}
                {props.onPickExtension === undefined
                  ? null
                  : extensions.map((section) => (
                      <PlusEntry
                        key={extensionKey(section)}
                        pane={extensionKey(section)}
                        label={section.title}
                        icon={PuzzlePiece}
                        active={pane === extensionKey(section)}
                        onOpen={(next) => {
                          setPane(next);
                          props.onOpenChange?.(true);
                        }}
                      />
                    ))}
              </>
            )}
          </div>
          {pane === 'summon-expert' || pane === 'summon-group' ? (
            <div className={cx(menu.panel, styles.submenu)} data-plus-summon-panel="true">
              <div className={styles.agentGroups} data-plus-summon-groups="true">
                {(['summon-expert', 'summon-group'] as const)
                  .filter((group) => cardsOf(group).length > 0)
                  .map((group) => (
                    <Button
                      key={group}
                      type="text"
                      aria-pressed={pane === group}
                      onClick={() => setPane(group)}
                    >
                      {group === 'summon-expert' ? '智能体' : '小队'}
                    </Button>
                  ))}
              </div>
              <SummonPicker
                cards={cardsOf(pane)}
                summoned={props.summon?.summoned ?? null}
                query={query}
                nested
                onQuery={setQuery}
                onPick={takeSummon}
                {...(props.summon?.onClear === undefined
                  ? {}
                  : {
                      onClear: () => {
                        props.summon?.onClear?.();
                        setOpen(null);
                        setQuery('');
                      },
                    })}
              />
            </div>
          ) : null}
          {activeExtension === undefined ? null : (
            <div
              className={cx(menu.panel, styles.submenu)}
              data-plus-extension={extensionKey(activeExtension)}
            >
              <div className={menu.list}>
                {activeExtension.candidates.map((candidate) => (
                  <Button
                    key={candidate.id}
                    type="text"
                    block
                    className={cx(menu.row)}
                    data-plus-candidate={candidate.id}
                    icon={
                      <CandidateAvatar
                        id={candidate.id}
                        label={candidate.label}
                        image={candidate.image}
                        tone={candidate.tone}
                        readImage={props.readImage}
                        cachedImage={props.cachedImage}
                        invalidateImage={props.invalidateImage}
                      />
                    }
                    onClick={() => {
                      props.onPickExtension?.({
                        kind: activeExtension.mentionKind,
                        id: candidate.id,
                        label: candidate.label,
                      });
                      setOpen(null);
                    }}
                  >
                    <span className={menu.copy}>
                      <span className={menu.name}>{candidate.label}</span>
                      {candidate.detail === undefined ? null : (
                        <span className={menu.summary}>{candidate.detail}</span>
                      )}
                    </span>
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      </DocumentOverlay>
    </div>
  );
}

function PlusEntry(props: {
  pane: PlusPane;
  label: string;
  icon: typeof Robot;
  active: boolean;
  onOpen: (pane: PlusPane) => void;
}) {
  const Icon = props.icon;
  return (
    <Button
      type="text"
      block
      className={cx(menu.row, props.active && menu.rowActive)}
      data-plus-item={props.pane}
      onClick={() => {
        props.onOpen(props.pane);
      }}
    >
      <Icon size={16} />
      <span className={menu.name}>{props.label}</span>
      <CaretRight size={14} className={menu.trail ?? ''} />
    </Button>
  );
}
