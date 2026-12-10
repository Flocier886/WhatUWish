import { ChevronDown, RefreshCw, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Badge, Button, IconButton, InlineNotice, Skeleton, Textarea, type BadgeTone } from '@/components/ui';
import { activeRunPath, runInProgressDetails } from '@/gateways/app-error';
import {
  clearUserInputDraft, describeExpiry, presentAnswerError, readUserInputDraft, USER_INPUT_DOCK_FOCUS_EVENT,
  writeUserInputDraft, type UserInputSnapshot,
} from './user-input';
import styles from './UserInputDock.module.css';

interface UserInputDockProps {
  snapshot: UserInputSnapshot;
  cancelling: boolean;
  onAnswer(optionId: string | undefined, text: string | undefined): Promise<boolean>;
  onStop(): void;
  onRetryLoad(): void;
  onRefreshStatus(): void;
  /** 409 RUN_IN_PROGRESS 时打开已有任务；缺省用整页跳转兜底。 */
  onOpenRunningRun?(path: string): void;
}

const VALIDATION_MESSAGE = '还没有回答。先选择一个选项，或写一段回答，再提交。';

/** 方案 B：等待期间替代普通输入框；桌面常驻，窄屏为底部 sheet。 */
export function UserInputDock({ snapshot, cancelling, onAnswer, onStop, onRetryLoad, onRefreshStatus, onOpenRunningRun }: UserInputDockProps) {
  const { requestId, options, allowFreeText } = snapshot;
  const [selectedOptionId, setSelectedOptionId] = useState<string>();
  const [text, setText] = useState('');
  const [validation, setValidation] = useState<string>();
  const [collapsed, setCollapsed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const rootRef = useRef<HTMLDivElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const collapseRef = useRef<HTMLButtonElement>(null);

  const expiresAtMs = snapshot.expiresAt ? Date.parse(snapshot.expiresAt) : Number.NaN;
  // 服务端惰性判定过期；本地计时器只负责把已到的截止时间立即变成不可提交。
  const expired = snapshot.status === 'EXPIRED'
    || (snapshot.status === 'PENDING' && Number.isFinite(expiresAtMs) && expiresAtMs <= now);
  // 已过期时不再显示倒计时，避免「已过期 + 还剩 N 分钟」自相矛盾。
  const expiryLabel = expired ? undefined : describeExpiry(snapshot.expiresAt, now);
  const error = snapshot.answerError ? presentAnswerError(snapshot.answerError) : undefined;
  const conflictDetails = runInProgressDetails(snapshot.answerError);
  const conflictPath = activeRunPath(conflictDetails);
  // IDLE 表示等待事件已到、查询尚未开始；先按载入态禁用，避免用未校验状态提交。
  const loading = snapshot.loadState === 'LOADING' || snapshot.loadState === 'IDLE';
  const loadFailed = snapshot.loadState === 'ERROR';
  const locked = Boolean(error?.locked);
  const disabled = expired || loading || loadFailed || locked || snapshot.submitting;
  const canSubmit = !disabled && (Boolean(selectedOptionId) || (allowFreeText && Boolean(text.trim())));

  // 新问题：恢复本地草稿；过期数据不再回填。
  useEffect(() => {
    const draft = readUserInputDraft(requestId);
    setSelectedOptionId(options.some((option) => option.id === draft.optionId) ? draft.optionId : undefined);
    setText(draft.text ?? '');
    setValidation(undefined);
    setCollapsed(false);
  }, [options, requestId]);

  useEffect(() => {
    if (!snapshot.expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [snapshot.expiresAt]);

  // 提交失败后焦点回到错误处；错误解除后由用户继续操作，不抢焦点。
  useEffect(() => {
    if (snapshot.answerError) alertRef.current?.focus({ preventScroll: true });
  }, [snapshot.answerError]);

  const focusFirstField = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const target = root.querySelector<HTMLElement>(
      'input[type="radio"]:not(:disabled), textarea:not(:disabled), button[data-hitl-primary]:not(:disabled)',
    );
    (target ?? collapseRef.current)?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const focusDock = () => {
      setCollapsed(false);
      window.requestAnimationFrame(focusFirstField);
    };
    window.addEventListener(USER_INPUT_DOCK_FOCUS_EVENT, focusDock);
    return () => window.removeEventListener(USER_INPUT_DOCK_FOCUS_EVENT, focusDock);
  }, [focusFirstField]);

  const rememberDraft = (next: { optionId?: string; text?: string }) => {
    writeUserInputDraft(requestId, next);
  };

  const selectOption = (optionId: string) => {
    setSelectedOptionId(optionId);
    setValidation(undefined);
    rememberDraft({ optionId, text });
  };

  const changeText = (value: string) => {
    setText(value);
    setValidation(undefined);
    rememberDraft({ optionId: selectedOptionId, text: value });
  };

  const submit = async () => {
    if (disabled || snapshot.submitting) return;
    if (!canSubmit) {
      setValidation(VALIDATION_MESSAGE);
      focusFirstField();
      return;
    }
    setValidation(undefined);
    const ok = await onAnswer(selectedOptionId, allowFreeText ? text.trim() || undefined : undefined);
    if (ok) clearUserInputDraft(requestId);
  };

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      if (value) window.requestAnimationFrame(focusFirstField);
      return !value;
    });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      void submit();
      return;
    }
    if (event.key === 'Escape' && window.matchMedia?.('(max-width: 980px)').matches) {
      event.preventDefault();
      setCollapsed(true);
      collapseRef.current?.focus();
    }
  };

  const openRunningRun = () => {
    if (!conflictPath) return;
    if (onOpenRunningRun) onOpenRunningRun(conflictPath);
    else window.location.assign(conflictPath);
  };

  const pillTone: BadgeTone = snapshot.submitting ? 'info' : expired ? 'neutral' : error ? 'danger' : loading ? 'info' : 'warning';
  // 并发会话门不是“回答未提交”；回答保存后的续跑冲突在标记行展示，Dock 只显示任务进行中。
  const pillLabel = snapshot.submitting ? '正在继续…' : expired ? '已过期'
    : error ? (conflictDetails ? '已有任务进行中' : '回答未提交') : loading ? '正在加载问题…' : '等待你的回答';
  const liveMessage = snapshot.submitting ? '正在继续执行。' : expired ? '问题已过期，无法回答。'
    : error ? `${conflictDetails ? '已有任务进行中。' : '回答未提交。'}${error.message}` : '';

  return <section ref={rootRef} className={`${styles.dock} ${collapsed ? styles.collapsed : ''}`}
    id="user-input-dock" data-user-input-dock data-testid="user-input-dock" aria-label="回答 Agent 的问题"
    aria-busy={snapshot.submitting || loading} onKeyDown={onKeyDown}>
    <div className={styles.head}>
      <Badge tone={pillTone} dot>{pillLabel}</Badge>
      {expiryLabel && <span className={styles.expiry}>{expiryLabel}</span>}
      <IconButton ref={collapseRef} size="sm" className={styles.collapse} aria-expanded={!collapsed}
        aria-controls="user-input-dock-body" label={collapsed ? '展开回答面板' : '收起回答面板'}
        title={collapsed ? '展开回答面板' : '收起回答面板'} onClick={toggleCollapsed}>
        <ChevronDown size={16} aria-hidden="true" />
      </IconButton>
    </div>

    {!collapsed && <>
      <div className={styles.body} id="user-input-dock-body">
        <h2 className={styles.question}>{snapshot.question || 'Agent 正在等待你的回答'}</h2>
        <p className={styles.note}>回答后从原步骤继续，已执行的工具不会重复。</p>

        {loadFailed && <InlineNotice tone="error" title="无法加载问题详情。" actions={
          <Button size="sm" variant="secondary" leadingIcon={<RefreshCw size={13} aria-hidden="true" />} onClick={onRetryLoad}>重试</Button>
        }>请重试，或先停止该运行。</InlineNotice>}

        {loading && <Skeleton lines={1} label="正在加载问题…" />}

        {expired
          ? <p className={styles.expiredNote}>问题已过期，无法回答。可以停止该运行。</p>
          : <>
            {options.length > 0 && <fieldset className={styles.options} disabled={disabled}>
              <legend className="sr-only">选择一个回答</legend>
              {options.map((option) => <label key={option.id}
                className={`${styles.option} ${selectedOptionId === option.id ? styles.optionSelected : ''}`}>
                <input type="radio" name={`user-input-${requestId}`} value={option.id}
                  checked={selectedOptionId === option.id} disabled={disabled}
                  aria-describedby={option.description ? `user-input-option-${requestId}-${option.id}` : undefined}
                  onChange={() => selectOption(option.id)} />
                <span>
                  <strong>{option.label}</strong>
                  {option.description && <small id={`user-input-option-${requestId}-${option.id}`}>{option.description}</small>}
                </span>
              </label>)}
            </fieldset>}

            {allowFreeText && <Textarea id={`user-input-text-${requestId}`}
              label={options.length > 0 ? '补充说明（可选）' : '回答'} value={text} disabled={disabled} maxLength={2000}
              rows={2} placeholder={options.length > 0 ? '例如：只看企业账号，排除测试用户。' : '输入你的回答…'}
              onChange={(event) => changeText(event.target.value)} />}

            {options.length === 0 && !allowFreeText && <p className={styles.expiredNote}>这个问题没有提供可回答的选项，请停止该运行后重试。</p>}

            {validation && <InlineNotice tone="error">{validation}</InlineNotice>}
            {error && <div ref={alertRef} tabIndex={-1}>
              <InlineNotice tone="error" title={conflictDetails ? '已有任务进行中。' : '回答未提交。'} actions={
                conflictPath && <Button size="sm" variant="secondary" onClick={openRunningRun}>打开正在运行的任务</Button>
              }>{error.message}</InlineNotice>
            </div>}
          </>}
      </div>

      <div className={styles.foot}>
        <p className={styles.hint}>
          {expired ? '问题已过期，无法回答。' : error?.locked ? '错误原因见上方提示。'
            : conflictDetails ? '已有任务进行中，等待结束或停止后可重试。'
              : error ? '回答没有提交成功，可重试或停止运行。' : '回答后从原步骤继续。'}
        </p>
        <div className={styles.actions}>
          <Button size="sm" variant="ghost" onClick={onStop}
            disabled={cancelling} loading={cancelling} loadingLabel="正在停止…"
            leadingIcon={<Square size={13} fill="currentColor" aria-hidden="true" />}>
            停止运行
          </Button>
          {error?.locked
            ? <Button size="sm" variant="secondary" onClick={onRefreshStatus}
              leadingIcon={<RefreshCw size={14} aria-hidden="true" />}>刷新问题状态</Button>
            : !expired && <Button variant="primary" data-hitl-primary onClick={() => { void submit(); }}
              disabled={snapshot.submitting || loading || loadFailed}
              loading={snapshot.submitting} loadingLabel="正在继续…">
              {error?.retryable ? '重试提交' : '提交回答'}
            </Button>}
        </div>
      </div>
    </>}

    <p className="sr-only" aria-live="polite">{liveMessage}</p>
  </section>;
}
