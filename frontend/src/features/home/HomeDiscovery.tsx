import { ArrowRight } from 'lucide-react';
import { useRef, useState, type KeyboardEvent } from 'react';
import { HOME_CATEGORIES, type HomeCategoryId } from './homeDiscoveryData';
import styles from './HomeDiscovery.module.css';

const DEFAULT_CATEGORY: HomeCategoryId = 'research';

interface HomeDiscoveryProps {
  /** Agent 列表已加载且没有可用项时显示真实说明，不伪造可用状态。 */
  noAgent?: boolean;
  onRetryAgents?(): void;
  /** 建议点击只填任务文本，由 HomePage 负责写入 Composer，不在这里发送。 */
  onPickSuggestion(label: string): void;
}

/**
 * 首页发现区：静态品牌 + 标题 + 说明 + 4 类 pill + 2 列 48px 建议行。
 * 没有“你可以让 Agent 做什么”区块标题，也不渲染打字机/彩球/卡片墙。
 */
export function HomeDiscovery({ noAgent = false, onRetryAgents, onPickSuggestion }: HomeDiscoveryProps) {
  const [activeCategoryId, setActiveCategoryId] = useState<HomeCategoryId>(DEFAULT_CATEGORY);
  const pillRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeCategory = HOME_CATEGORIES.find((category) => category.id === activeCategoryId) ?? HOME_CATEGORIES[0];
  const ActiveIcon = activeCategory.icon;

  const handlePillKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const lastIndex = HOME_CATEGORIES.length - 1;
    let nextIndex: number | undefined;
    if (event.key === 'ArrowLeft') nextIndex = index === 0 ? lastIndex : index - 1;
    else if (event.key === 'ArrowRight') nextIndex = index === lastIndex ? 0 : index + 1;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = lastIndex;
    if (nextIndex === undefined) return;
    event.preventDefault();
    setActiveCategoryId(HOME_CATEGORIES[nextIndex].id);
    pillRefs.current[nextIndex]?.focus();
  };

  return <section className={styles.stack} aria-label="工作台首页">
      <header className={styles.hero}>
        <img className={styles.logo} src="/whatuwish-logo.png" alt="" />
        <h1>把目标交给会持续执行的 Agent</h1>
        <p>描述目标，Agent 会持续执行、调用工具并交付产物。</p>
      </header>

      {noAgent && <div className={styles.agentNotice} role="status">
        <div>
          <strong>没有可用的 Agent</strong>
          <p>任务建议仍可填入输入框，配置 Agent 后即可发送。</p>
        </div>
        {onRetryAgents && <button type="button" className={styles.agentRetry} onClick={onRetryAgents}>重试</button>}
      </div>}

      <section className={styles.discovery} aria-label="推荐任务">
        <div className={styles.pills} role="group" aria-label="任务分类">
          {HOME_CATEGORIES.map((category, index) => <button
            key={category.id}
            ref={(element) => { pillRefs.current[index] = element; }}
            type="button"
            className={styles.pill}
            aria-pressed={category.id === activeCategory.id}
            onClick={() => setActiveCategoryId(category.id)}
            onKeyDown={(event) => handlePillKeyDown(event, index)}>
            {category.name}
          </button>)}
        </div>
        <p className={styles.srOnly} role="status" aria-live="polite">
          {`已显示「${activeCategory.name}」下的 ${activeCategory.suggestions.length} 个任务。`}
        </p>
        <div className={styles.grid} role="group" aria-label="建议提示">
          {activeCategory.suggestions.map((suggestion) => <button
            key={suggestion.id}
            type="button"
            className={styles.row}
            aria-label={`${suggestion.label}。填入输入框，不发送。`}
            onClick={() => onPickSuggestion(suggestion.label)}>
            <ActiveIcon size={17} className={styles.icon} aria-hidden="true" />
            <span className={styles.label}>{suggestion.label}</span>
            <ArrowRight size={15} className={styles.arrow} aria-hidden="true" />
          </button>)}
        </div>
      </section>
  </section>;
}
