import { WaitSkeleton } from '@topos/ui/shared/ui/WaitSkeleton.js';
import { Button } from '@topos/ui/controls.js';
import { memo, useRef, useState } from 'react';
import { useStableCallback } from '@/shared/lib/use-stable-callback.js';

import type { SessionReplay } from '@topos/core/observability';

import { replaySessionTitleOf } from '@/features/diagnostics/model/session-replay-view.js';
import styles from '@/shared/ui/session-replay.module.css';
import { MentionText } from '../../../shared/ui/MentionText.js';
import { ReplayRunCard } from './ReplayRunCard.js';

/** 挑会话时认得出来的那点东西。`UiSession` 的子集——这一段用不到别的字段。 */
export interface ReplaySessionRef {
  readonly sessionId: string;
}

/**
 * 诊断页第四段：**挑一条对话，把它每一次运行都摊开看**。
 *
 * ## 为什么是「先列出来、点开才回放」两段式
 *
 * `session.list` 便宜（宿主扫一遍盘上的目录，且**换一个全新宿主实例照样列得出盘上的
 * 历史会话**），而回放一条要把整份日志读上来再折叠一遍。为了给列表凑一个标题就把
 * 每条都回放一遍，等于在用户表达任何兴趣之前先付掉全部代价——一台跑了半年的机器上
 * 那是几十份日志、几百 MB。
 *
 * ## 标题只能从第一条用户条目取，而且只有回放过才有
 *
 * `HostSession` 上根本没有标题这个字段，会话标识是一串 uuid。回放回来之后把标题
 * **记在这一层**填回列表那一行——回头再看时那一行就认得出来了。没回放过的**不编一个**：
 * 「未命名会话」会让一份坏到只剩系统提示词的日志和一份正常但还没开口的会话在列表里
 * 长得一模一样。
 *
 * ## 顺序如实说
 *
 * `session.list` 是**按标识字典序**排的，不是时间顺序。假装它是最近在前的话，用户会
 * 照着第一条去找"刚才那次"，而那一条可能是半年前的。这里不重排（重排要么得先全部
 * 回放一遍，要么得编一个时间），只把这件事说出来。
 */
export function ReplayCenter(props: {
  /** 这个工作区里的会话，**原样按宿主给的顺序**。 */
  sessions: readonly ReplaySessionRef[];
  onReplay: (query: { sessionId: string }) => Promise<SessionReplay>;
  /** 宿主按平台给的那段沙箱说明。空串即宿主没给。 */
  sandboxRemedy: string;
}) {
  const [picked, setPicked] = useState('');
  const [replay, setReplay] = useState<SessionReplay | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  /** 回放过的会话叫什么。**只记问出来的**，没问过的一律留空。 */
  const [titles, setTitles] = useState<Readonly<Record<string, string>>>({});

  const pick = useStableCallback((sessionId: string): void => {
    const revision = ++request.current;
    setPicked(sessionId);
    setReplay(null);
    setError('');
    setLoading(true);
    void props.onReplay({ sessionId }).then(
      (found) => {
        if (revision !== request.current) {
          return;
        }
        setReplay(found);
        setLoading(false);
        const title = replaySessionTitleOf(found);
        if (title !== undefined) {
          setTitles((current) => ({ ...current, [sessionId]: title }));
        }
      },
      (reason: unknown) => {
        if (revision !== request.current) {
          return;
        }
        // 读不出来要说出来：一片空白与"这条会话什么都没发生过"在屏幕上分不开。
        setError(reason instanceof Error ? reason.message : String(reason));
        setLoading(false);
      },
    );
  });

  return (
    <>
      {props.sessions.length === 0 ? (
        <p className={styles.empty}>当前工作区还没有对话。</p>
      ) : (
        <>
          <p className={styles.hint}>
            此处按会话标识排序，并非按时间先后。会话名称取自该对话中用户的第一句话，
            需回放一次后才会显示。
          </p>
          <div className={styles.picker}>
            {props.sessions.map((session) => (
              <SessionChip
                key={session.sessionId}
                sessionId={session.sessionId}
                title={titles[session.sessionId] ?? ''}
                active={session.sessionId === picked}
                onPick={pick}
              />
            ))}
          </div>
        </>
      )}
      {error === '' ? null : (
        <div role="alert" className={styles.warning} data-replay-error="">
          无法读取该会话的回放：{error}
          <Button size="small" onClick={() => pick(picked)}>
            重试
          </Button>
        </div>
      )}
      {loading ? <WaitSkeleton label="正在读取会话记录" /> : null}
      {replay === null ? null : <ReplayBody replay={replay} sandboxRemedy={props.sandboxRemedy} />}
    </>
  );
}

/**
 * 摊开之后的正文。
 *
 * **默认只展开最近那一次运行**：一条聊了两小时的会话有几十次运行，全摊开会把这一段
 * 撑成一条几千行的长带，而用户九成九是来看"刚才那次为什么停"的。
 */
function ReplayBody(props: { replay: SessionReplay; sandboxRemedy: string }) {
  const runs = props.replay.runs;
  return (
    <>
      {/*
       * **对账口**：分块是一个划分而不是一次过滤，每一条记录要么成了条目、要么是运行
       * 边界、要么被计进了轮次。少了记录的日志与完整的日志在界面上长得一模一样，
       * 所以这个数字必须能被拿去核。
       */}
      <p
        className={styles.hint}
        data-replay-tally=""
        data-events={String(props.replay.events)}
        data-runs={String(runs.length)}
      >
        日志共 {props.replay.events.toLocaleString('en-US')} 条记录，划分为 {runs.length} 次运行。
      </p>
      {runs.length === 0 ? (
        <p className={styles.empty}>该会话的日志中没有任何运行记录。</p>
      ) : (
        <div className={styles.runs}>
          {runs.map((run, index) => (
            <ReplayRunCard
              key={`${run.runId ?? 'no-run'}-${String(index)}`}
              run={run}
              index={index}
              defaultOpen={index === runs.length - 1}
              sandboxRemedy={props.sandboxRemedy}
            />
          ))}
        </div>
      )}
    </>
  );
}

/**
 * 列表里的一条会话。
 *
 * 标识只摆前 8 位：全长等宽摆出来，一排芯片就只剩十六进制。**完整值在 `title` 里**
 * ——与运行标识那枚芯片同一条（`RunIdChip.tsx`）。
 */
/**
 * `memo` 过：这一排是**全部**会话各一枚（可能上千），设置浮层开着时随根组件每帧重渲。
 * 点下去交回会话标识，处理器由上层钉住身份，这一枚才只在自己那格变了时重画。
 */
const SessionChip = memo(function SessionChip(props: {
  sessionId: string;
  title: string;
  active: boolean;
  onPick: (sessionId: string) => void;
}) {
  return (
    <Button
      type="text"
      size="small"
      className={styles.session ?? ''}
      title={props.sessionId}
      aria-pressed={props.active}
      data-replay-session={props.sessionId}
      data-active={String(props.active)}
      data-title={props.title}
      onClick={() => props.onPick(props.sessionId)}
    >
      <span className={styles.sessionId}>{props.sessionId.slice(0, 8)}</span>
      {/*
       * 标题就是用户自己说的第一句话，因此**同样可能带提及**——摆原始语法的话，
       * 这一排芯片上会出现 `@file{uploads/image.png|image.png}` 这种东西，
       * 而它在一个本来就窄的按钮里会把整条会话的标题挤没。`MentionChip` 是 `span`，
       * 嵌在按钮里合法；不给 `onOpenFile` 它就不带 `role="button"`，不会造出嵌套按钮。
       */}
      {props.title === '' ? null : (
        <span className={styles.sessionTitle}>
          <MentionText text={props.title} />
        </span>
      )}
    </Button>
  );
});
