import { useState, type ReactNode } from 'react';
import { Button, Form, Input, Modal, Select, Tag, Tooltip } from 'antd';
import { Eye, ImagePlus, Pencil, Plus, X } from 'lucide-react';

import type { ListedModel } from './live-state.js';
import {
  DEFAULT_PROVIDER_ID,
  MODEL_CONFIG_KEY,
  baseUrlProblemOf,
  profileDraftOf,
  providerGroups,
  providerOf,
} from './model-providers.js';
import styles from './model-center.module.css';

export function ModelCenter(props: {
  models: readonly ListedModel[];
  /** 这一刻在用的那个档案。**不给即不标**——猜一个"当前"比不标更糟。 */
  currentModelId?: string | null | undefined;
  onSaveModel?: (draft: Record<string, unknown>) => void;
  /** 当前指定给**看图**用的那个档案。`null`/缺省 = 没配过。 */
  visionId?: string | null | undefined;
  /**
   * 指定（或取消指定）视觉模型。**不给即不摆这个入口**。
   *
   * 为什么它不跟着主力模型走：看图是另一次外发——把哪张截图发给谁，是用户要点头的事。
   * 替他默认一个端点，等于替他同意了一次他没同意的外发。
   */
  onPickVision?: ((profileId: string | null) => void) | undefined;
  /** 当前指定给**生图**用的那个档案。`null`/缺省 = 没配过。 */
  imageGenId?: string | null | undefined;
  /**
   * 指定（或取消指定）生图模型。**不给即不摆这个入口。**
   *
   * **与视觉那格并列的第二格，不是同一件事。** 「能识图的模型一般也能生图」不成立：
   * Claude 全系不生图；GPT-4o 看得了图，生图要 `gpt-image-1` 走另一个端点。合成一格
   * 的后果很具体——这里显示「已配置」，而第一次生图返回 404。
   */
  onPickImageGen?: ((profileId: string | null) => void) | undefined;
}) {
  /**
   * 编辑器当前在改哪一条。`null` 即新增，`undefined` 即没开。
   *
   * 配好之后改不动是实测撞上的：端点填错一个字符、密钥过期、想换模型名——
   * 一条路都没有，用户只能去手改 `config.json`。
   */
  const [editing, setEditing] = useState<ListedModel | null | undefined>(undefined);
  return (
    <div data-model-center="true" className={styles.center}>
      <section className={styles.section}>
        <h3 className={styles.heading}>自定义模型</h3>
        <div className={styles.config}>
          <div>
            <div className={styles.configTitle}>本地配置文件</div>
            <p className={styles.configHint}>
              管理写入
              <code data-model-config-key={MODEL_CONFIG_KEY}>{MODEL_CONFIG_KEY}</code>
              的模型档案，与命令行共用同一份。
            </p>
          </div>
          <Button
            data-model-add="true"
            icon={<Plus size={14} />}
            onClick={() => {
              setEditing(null);
            }}
          >
            添加模型
          </Button>
        </div>
      </section>
      <section className={styles.section}>
        <h3 className={styles.heading}>已保存模型</h3>
        {props.models.length === 0 ? (
          <div data-model-empty="true" className={styles.empty}>
            <strong>还没有配置自定义模型</strong>
            <p>添加后会写入本地配置，并出现在聊天模型下拉里。</p>
          </div>
        ) : (
          <div className={styles.list}>
            {props.models.map((profile) => (
              <article
                key={profile.id}
                data-model-profile={profile.id}
                data-model-key-set={String(profile.apiKeySet)}
                data-model-current={String(props.currentModelId === profile.id)}
                className={styles.item}
              >
                <div className={styles.itemMain}>
                  <div className={styles.itemName}>
                    {profile.displayName}
                    {props.currentModelId === profile.id ? (
                      <span className={styles.badge} data-model-in-use="true" data-tone="green">
                        使用中
                      </span>
                    ) : null}
                    {props.visionId === profile.id ? (
                      <span className={styles.badge} data-tone="rose">
                        看图用它
                      </span>
                    ) : null}
                    {props.imageGenId === profile.id ? (
                      <span className={styles.badge} data-tone="violet">
                        生图用它
                      </span>
                    ) : null}
                  </div>
                  <div className={styles.itemMeta}>
                    <span className={styles.model}>{profile.model}</span>
                    <span className={styles.key} data-tone={profile.apiKeySet ? 'green' : 'amber'}>
                      {profile.apiKeySet ? '已配密钥' : '未配密钥'}
                    </span>
                  </div>
                </div>
                {/*
                 * 操作收成一排图标：它们是**次要动作**。此前两个按钮各占一整行、居中，
                 * 一张卡看起来像两个主操作，而卡片真正要说的是"这个档案是什么"。
                 */}
                <div className={styles.itemActions}>
                  <PointerAction
                    mark="data-model-vision"
                    currentMark="data-vision-current"
                    label={props.visionId === profile.id ? '取消视觉模型' : '设为视觉模型'}
                    icon={<Eye size={15} />}
                    profileId={profile.id}
                    current={props.visionId === profile.id}
                    {...(props.onPickVision === undefined ? {} : { onPick: props.onPickVision })}
                  />
                  {/*
                   * **生图是并列的第二格，不是看图那格的别名。** 两个入口、两个标记、
                   * 两个回调：共用任何一样，点「设为生图」就会顺手把看图那格也改掉，
                   * 而那是两次不同的授权、两份不同的账单。
                   */}
                  <PointerAction
                    mark="data-model-image-gen"
                    currentMark="data-image-gen-current"
                    label={props.imageGenId === profile.id ? '取消生图模型' : '设为生图模型'}
                    icon={<ImagePlus size={15} />}
                    profileId={profile.id}
                    current={props.imageGenId === profile.id}
                    {...(props.onPickImageGen === undefined
                      ? {}
                      : { onPick: props.onPickImageGen })}
                  />
                  <Tooltip title="修改">
                    <Button
                      type="text"
                      size="small"
                      className={styles.iconAction ?? ''}
                      data-model-edit={profile.id}
                      aria-label="修改"
                      icon={<Pencil size={15} />}
                      onClick={() => {
                        setEditing(profile);
                      }}
                    />
                  </Tooltip>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <ModelEditor
        /*
         * **`key` 绑在被编辑的那一条上。**
         *
         * 编辑器的初值走 `useState(initial?.model ?? '')`，那只在首次挂载时生效；
         * 而这个组件一直挂着（`open` 只切换 Modal 的可见性）。不换 key 的话，
         * 点「修改」打开的是一张空白表——初值等于没写。
         */
        key={editing === null || editing === undefined ? 'new' : editing.id}
        open={editing !== undefined}
        {...(editing === null || editing === undefined ? {} : { editing })}
        onClose={() => {
          setEditing(undefined);
        }}
        onSave={(draft) => {
          props.onSaveModel?.(draft);
          setEditing(undefined);
        }}
      />
    </div>
  );
}

/**
 * 「把这个档案指给某件事用」的那枚图标按钮。看图与生图各摆一枚。
 *
 * 抽出来不是为了少写几行：两枚按钮的**行为**必须逐字相同——点当前那个就是取消
 * （否则用户没有回头路）、宿主没给这条能力就不摆入口。各写一份的话，某天其中一枚会
 * 悄悄变成"点了只能设不能取消"，而界面上看不出任何区别。
 *
 * **标记名是参数，不是共用的一个**：两格是两次不同的授权，共用一个 `data-` 标记会让
 * 「当前指给谁」这个问题在同一屏上有两个答案。
 */
function PointerAction(props: {
  readonly mark: string;
  readonly currentMark: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly profileId: string;
  readonly current: boolean;
  /** 不给即**不摆这个入口**：摆一个按下去什么都不会发生的按钮比没有它更糟。 */
  readonly onPick?: ((profileId: string | null) => void) | undefined;
}) {
  if (props.onPick === undefined) {
    return null;
  }
  const pick = props.onPick;
  return (
    <Tooltip title={props.label}>
      <Button
        type="text"
        size="small"
        className={styles.iconAction ?? ''}
        {...{ [props.mark]: props.profileId, [props.currentMark]: String(props.current) }}
        aria-label={props.label}
        icon={props.icon}
        onClick={() => {
          // 点当前那个就是取消：否则用户没有回头路。
          pick(props.current ? null : props.profileId);
        }}
      />
    </Tooltip>
  );
}

/**
 * 一份既有档案对应哪个提供方。按端点反查——档案里没记提供方，而端点是它唯一的凭据。
 * 认不出来就是"自定义"，那也确实是它的处境。
 */
function providerIdOf(profile: ListedModel | undefined): string {
  if (profile === undefined) {
    return DEFAULT_PROVIDER_ID;
  }
  const matched = [...providerGroups()]
    .flatMap((group) => ('options' in group ? group.options : [group]))
    .find((option) => providerOf(String(option.value)).baseUrl === profile.baseUrl);
  return matched === undefined ? 'custom' : String(matched.value);
}

/**
 * 界面**不编辑、但必须原样带回去**的那几项。
 *
 * `ModelProfile` 上有 `fillUsage` / `usageScope`，而这张表单不管它们。
 * `upsertModelProfile` 是整条替换——不带回去，一次"改个密钥"就把用户手配的东西
 * 全清了，而屏幕上没有任何区别。
 *
 * **`contextWindow` 与 `rpmLimit` 都不在这份名单里**：它们现在是表单里真正的两格，
 * 由 `positiveIntDraft` 出值。留在这里的话，用户清空那一格之后旧值会被原样带回去，
 * 于是"取消配置"这件事永远做不到。
 *
 * `fresh` 恒发 `fillUsage: []`，所以这里要**排在它后面**覆盖掉。
 */
function carriedOver(initial: ListedModel): Record<string, unknown> {
  return {
    ...(initial.fillUsage === undefined ? {} : { fillUsage: initial.fillUsage }),
    ...(initial.usageScope === undefined ? {} : { usageScope: initial.usageScope }),
  };
}

/**
 * 输入框里那串字符该变成档案里的什么。
 *
 * 三种结局分得很开：**空 = 没配过**（字段整个不发，那正是今天所有档案的形态，
 * 也是运行时「整块不装」的入口）；**正整数 = 配了**；**其余 = 拦住**。
 *
 * 拦在这里而不是等控制面拒：那边确实会回 `INVALID_PARAMS`，但用户拿到的是一条
 * 与他刚做的事毫无联系的报错，而这一格自己就判得出来。发一个 `0` 出去更糟——
 * core 对非正整数的上限是**装配期抛**，那会把此后每一次运行都带走。
 *
 * 上下文窗口与 RPM 额度**共用这一份判定**：两格的三种结局逐条同义，各写一份的话
 * 迟早分叉，而分叉的那一天没有任何地方会说——只是其中一格开始收下 `0`。
 * 差别只有量纲那一个词，所以它是参数。
 */
function positiveIntDraft(
  raw: string,
  unit: string,
): {
  readonly value?: number | undefined;
  readonly problem?: string | undefined;
} {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return {};
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return { problem: `请输入正整数${unit}；留空表示不配置。` };
  }
  return { value: parsed };
}

/** 显示名跟着模型名走；模型名没改就保留原来那个（用户可能手改过它）。 */
function displayNameOf(
  fresh: { model: string; displayName: string },
  initial: ListedModel,
): string {
  return fresh.model === initial.model ? initial.displayName : fresh.displayName;
}

function ModelEditor(props: {
  open: boolean;
  /** 在改哪一条。不给即新增。 */
  editing?: ListedModel | undefined;
  onClose: () => void;
  onSave: (draft: Record<string, unknown>) => void;
}) {
  const initial = props.editing;
  const [providerId, setProviderId] = useState(providerIdOf(initial));
  const [model, setModel] = useState(initial?.model ?? '');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(
    initial?.baseUrl ?? providerOf(DEFAULT_PROVIDER_ID).baseUrl,
  );
  const [contextWindow, setContextWindow] = useState(
    initial?.contextWindow === undefined ? '' : String(initial.contextWindow),
  );
  const [rpmLimit, setRpmLimit] = useState(
    initial?.rpmLimit === undefined ? '' : String(initial.rpmLimit),
  );
  const provider = providerOf(providerId);
  const fresh = profileDraftOf({ providerId, model, apiKey, baseUrl });
  // 判的是**最终会存下去的那个地址**（预设提供商用它自己的），不是输入框里的字符串。
  const urlProblem = baseUrlProblemOf(fresh.baseUrl);
  const windowDraft = positiveIntDraft(contextWindow, ' token 数');
  const rpmDraft = positiveIntDraft(rpmLimit, '（每分钟请求数）');
  /*
   * **改的时候 id 不动。**
   *
   * `profileDraftOf` 按 provider + 模型名现推 id，而密钥是按 id 存的：让 id 随模型名
   * 变，一次"改个模型名"就变成新增一条 + 旧的成孤儿 + 密钥留在旧 id 上。
   *
   * **密钥留空即不动它**：`apiKey` 给 `undefined` 在 core 那层的语义正是"这次不改
   * 密钥"（`upsertModelProfile` 的注释：清空会让一次改显示名的操作顺手把端点打死）。
   * 所以留空时整个字段不发出去，而不是发一个空串。
   */
  const draft: Record<string, unknown> =
    initial === undefined
      ? fresh
      : {
          ...fresh,
          id: initial.id,
          displayName: displayNameOf(fresh, initial),
          // **界面不认识的字段原样带回去**：`upsertModelProfile` 是整条替换，
          // 漏掉它们就等于一次"改个密钥"把用户手配的补零字段清空。
          ...carriedOver(initial),
        };
  if (initial !== undefined && apiKey.trim() === '') {
    delete draft.apiKey;
  }
  // 空 = 没配过，字段整个不发。发一个 `0` 或 `NaN` 出去，运行时那一整块要么装不上，
  // 要么在装配期抛——两种都是"看着配好了、实则更糟"。
  if (windowDraft.value !== undefined) {
    draft.contextWindow = windowDraft.value;
  }
  if (rpmDraft.value !== undefined) {
    draft.rpmLimit = rpmDraft.value;
  }
  return (
    <Modal open={props.open} footer={null} closable={false} width={520} centered destroyOnHidden>
      <div data-model-editor="true" className={styles.editorBody}>
        <header className={styles.editorHead}>
          <div className={styles.editorTitle}>
            <strong>添加模型</strong>
            <Tag>仅支持 OpenAI 兼容协议 API</Tag>
          </div>
          <Button type="text" aria-label="关闭" icon={<X size={16} />} onClick={props.onClose} />
        </header>
        <Form layout="vertical" className={styles.form}>
          <Form.Item
            label={
              <span className={styles.providerLabel}>
                提供商
                {provider.docsUrl === undefined ? null : (
                  <a href={provider.docsUrl} target="_blank" rel="noreferrer">
                    查看文档
                  </a>
                )}
              </span>
            }
          >
            <Select
              data-model-provider="true"
              showSearch
              optionFilterProp="label"
              options={[...providerGroups()]}
              value={providerId}
              onChange={(next) => {
                setProviderId(next);
                setBaseUrl(providerOf(next).baseUrl);
              }}
            />
          </Form.Item>
          {provider.id === 'custom' ? (
            /*
             * **地址不对当场说出来**，不要等到第一次发请求。此前只判空串，于是
             * `api.example` 这类非空但解析不了的写法一路存进配置，直到发请求时
             * 才炸成一条光秃秃的 `Invalid URL`——不说是哪个字段、哪个档案。
             */
            <Form.Item
              label="端点"
              {...(urlProblem === undefined
                ? {}
                : { validateStatus: 'error' as const, help: urlProblem })}
            >
              <Input
                data-model-base-url="true"
                value={baseUrl}
                placeholder="http://127.0.0.1:11434/v1"
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                }}
              />
            </Form.Item>
          ) : (
            <input type="hidden" data-model-base-url="true" value={baseUrl} readOnly />
          )}
          <Form.Item label="API Key">
            <Input.Password
              data-model-key="true"
              value={apiKey}
              placeholder="输入 API Key"
              onChange={(event) => {
                setApiKey(event.target.value);
              }}
            />
          </Form.Item>
          <Form.Item label="模型名称">
            <Input
              data-model-name="true"
              value={model}
              onChange={(event) => {
                setModel(event.target.value);
              }}
            />
          </Form.Item>
          {/*
           * **上下文窗口只能用户填。**
           *
           * 兼容端点既不在请求前告知窗口大小，也不随响应回传；运行时也刻意不内置
           * 「模型名 → 上限」表——那种表换模型时会静默过期，而一个过期的上限比
           * 没有上限更危险（照着它压缩，压掉的是真内容）。
           *
           * 说明文字要说清**填了会发生什么**：只有提醒，历史一个字不动。
           * 压缩会改写模型看到的对话，那不能靠一格输入框顺手打开。
           */}
          <Form.Item
            label="上下文窗口（token）"
            extra="请参考文档手动设置。配置后将在接近上限时提示收尾，避免会话中断；留空则不限制。默认仅预警，不修改对话历史"
            {...(windowDraft.problem === undefined
              ? {}
              : { validateStatus: 'error' as const, help: windowDraft.problem })}
          >
            <Input
              data-model-context-window="true"
              value={contextWindow}
              placeholder="留空表示不限制，例如 128000"
              onChange={(event) => {
                setContextWindow(event.target.value);
              }}
            />
          </Form.Item>
          {/*
           * **每分钟请求数同样只能用户填。**
           *
           * 端点不在响应里回传自己的额度，而额度还随套餐变；猜一张表出来，换个套餐
           * 那天它会静默过期。填了之后，模型请求发出前先排队——**排队不是退避**：
           * 撞了再退的话，并发的子代理各退各的，谁也不知道另外几个也在占同一份额度，
           * 于是一起退、一起冲、再一起撞（那正是 `used: 31` 的形状）。
           */}
          <Form.Item
            label="每分钟请求数上限"
            extra="请填入每分钟请求上限。设置后请求将排队发出，由团队成员共享额度；留空则不限流，触发上限时将自动重试"
            {...(rpmDraft.problem === undefined
              ? {}
              : { validateStatus: 'error' as const, help: rpmDraft.problem })}
          >
            <Input
              data-model-rpm-limit="true"
              value={rpmLimit}
              placeholder="留空表示不限流，例如 15"
              onChange={(event) => {
                setRpmLimit(event.target.value);
              }}
            />
          </Form.Item>
          <input type="hidden" data-model-id="true" value={String(draft.id)} readOnly />
          <div className={styles.actions}>
            <Button data-model-editor-cancel="true" onClick={props.onClose}>
              取消
            </Button>
            <Button
              type="primary"
              data-model-save="true"
              disabled={
                model.trim() === '' ||
                urlProblem !== undefined ||
                windowDraft.problem !== undefined ||
                rpmDraft.problem !== undefined
              }
              onClick={() => {
                props.onSave({ ...draft });
              }}
            >
              保存
            </Button>
          </div>
        </Form>
      </div>
    </Modal>
  );
}
