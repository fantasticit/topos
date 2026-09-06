import { Tag } from 'antd';

import { expertPreviewOf, markdownBodyOf } from '@/features/skill-catalog/model/asset-preview.js';
import styles from '@/features/skill-catalog/ui/asset-preview.module.css';
import { expertIdentityOf } from '../../../shared/lib/agent-identity.js';
import { AgentIcon } from '../../../shared/ui/AgentIcon.js';
import { MarkdownBody } from '../../../shared/ui/MarkdownBody.js';

export function SkillMarkdownPreview(props: { text: string }) {
  return (
    <div className={styles.preview} data-asset-preview="markdown">
      {/* 桌面壳整页禁选（`native-chrome.css`），这里是技能正文，用户要复制它。 */}
      <div data-md="true" data-selectable>
        <MarkdownBody text={markdownBodyOf(props.text)} live={false} />
      </div>
    </div>
  );
}

export function ExpertCardPreview(props: { body: string }) {
  const preview = expertPreviewOf(props.body);
  if (preview === undefined) {
    return null;
  }
  const identity = expertIdentityOf(preview.name ?? '');
  return (
    <div className={styles.preview} data-asset-preview="expert">
      <header className={styles.hero}>
        <span className={styles.face} data-tone={identity.tone} aria-hidden>
          <AgentIcon icon={identity.icon} size={22} />
        </span>
        <div className={styles.heroCopy}>
          <span className={styles.heroName}>{identity.label}</span>
          {preview.name === undefined || identity.label === preview.name ? null : (
            <span className={styles.heroId}>{preview.name}</span>
          )}
        </div>
      </header>
      {preview.description === undefined ? null : (
        // 这是一段散文，不是结构化事实卡的一格——与技能正文同一条理由，得让人抄得走。
        <p
          className={styles.lead}
          data-expert-field="description"
          data-expert-text={preview.description}
          data-selectable
        >
          {preview.description}
        </p>
      )}
      {preview.tools.length === 0 ? null : (
        <section className={styles.block}>
          <h3 className={styles.label}>工具</h3>
          <div className={styles.tools}>
            {preview.tools.map((tool) => (
              <Tag
                key={tool}
                variant="filled"
                className={styles.chip ?? ''}
                data-expert-tool={tool}
              >
                {tool}
              </Tag>
            ))}
          </div>
        </section>
      )}
      <dl className={styles.facts}>
        {preview.tier === undefined ? null : (
          <div className={styles.fact} data-expert-tier={preview.tier}>
            <dt>档位</dt>
            <dd>{preview.tier}</dd>
          </div>
        )}
        {preview.mode === undefined ? null : (
          <div className={styles.fact} data-expert-mode={preview.mode}>
            <dt>模式</dt>
            <dd>{preview.mode}</dd>
          </div>
        )}
        {preview.extras.map((field) => (
          <div key={field.key} className={styles.fact} data-expert-extra={field.key}>
            <dt>{field.key}</dt>
            <dd>{field.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
