import { Check, ChevronDown, LoaderCircle, Pause, Play, Square } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui';
import type { RunStatus } from '@/domain/runtime/types';
import { answeredSummary, presentResumeError, type UserInputSnapshot } from './user-input';
import styles from './UserInputMarker.module.css';

interface UserInputMarkerProps {
  snapshot: UserInputSnapshot;
  runStatus: RunStatus;
  lastAnsweredRequestId?: string;
  resumedRunStatus?: RunStatus;
  onFocusDock(): void;
  onResume(): void;
}

/** 对话内只做指路的暂停标记；回答表单固定在输入区 Dock。 */
export function UserInputMarker({
  snapshot, runStatus, lastAnsweredRequestId, resumedRunStatus, onFocusDock, onResume,
}: UserInputMarkerProps) {
  const answeredRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const answered = snapshot.status === 'ANSWERED';
  useEffect(() => {
    if (!answered || lastAnsweredRequestId !== snapshot.requestId) return;
    answeredRef.current?.focus({ preventScroll: true });
  }, [answered, lastAnsweredRequestId, snapshot.requestId]);

  // 低优先级：390 刷新恢复后，把暂停标记滚入视野；不改焦点、不阻塞。
  useEffect(() => {
    if (snapshot.status !== 'PENDING' || !window.matchMedia?.('(max-width: 980px)').matches) return;
    const frame = window.requestAnimationFrame(() => {
      markerRef.current?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [snapshot.requestId, snapshot.status]);

  if (runStatus === 'CANCELLED' || snapshot.status === 'CANCELLED') {
    const hasContext = Boolean(snapshot.question) || snapshot.options.length > 0;
    return <div className={styles.answered} data-testid="user-input-marker" data-status="cancelled">
      <span className={styles.iconNeutral}><Square size={13} fill="currentColor" /></span>
      <span className={styles.copy}>
        <strong>该问题已随运行停止</strong>
        <small>{hasContext ? '该问题不再接受回答。' : '该问题不再接受回答。你可以继续追问或开始新的任务。'}</small>
      </span>
      {hasContext && <div className={styles.history} data-testid="user-input-history">
        {snapshot.question && <p className={styles.historyQuestion}>{snapshot.question}</p>}
        {snapshot.options.length > 0 && <ul className={styles.historyOptions} aria-label="停止前的问题选项">
          {snapshot.options.map((option) => <li key={option.id}>
            <strong>{option.label}</strong>
            {option.description && <small>{option.description}</small>}
          </li>)}
        </ul>}
      </div>}
    </div>;
  }

  if (answered) {
    const resuming = snapshot.submitting;
    const needsResume = !snapshot.resumeRunId && !resuming;
    const resumeError = needsResume && snapshot.answerError ? presentResumeError(snapshot.answerError) : undefined;
    const followUp = resuming ? '回答已保存，正在继续运行…'
      : snapshot.resumeRunId
        ? resumedRunStatus === 'COMPLETED' ? '已完成。'
          : resumedRunStatus === 'FAILED' ? '继续运行已失败，可在运行详情查看原因。'
            : resumedRunStatus === 'CANCELLED' || resumedRunStatus === 'DISCONNECTED' ? '继续运行已停止。'
              : '回答已提交，后续运行已开始。'
        : '回答已保存，运行没有继续。';
    return <div ref={answeredRef} tabIndex={-1} className={styles.answered} data-testid="user-input-marker"
      data-status="answered" role="status" aria-label={`已回答：${answeredSummary(snapshot)}`}>
      <span className={styles.iconDone}><Check size={14} /></span>
      <span className={styles.copy}>
        <strong>已回答：{answeredSummary(snapshot)}</strong>
        <small>{followUp}</small>
        {resumeError && <span className={styles.resumeError} role="alert">{resumeError}</span>}
      </span>
      {needsResume && (snapshot.resumeRequestId
        ? <Button size="sm" variant="secondary" onClick={onResume}
          leadingIcon={<Play size={12} fill="currentColor" aria-hidden="true" />}>继续运行</Button>
        : <small className={styles.resumeMissing}>缺少续跑标识，请刷新问题状态或停止该运行。</small>)}
      <details className={styles.details}>
        <summary><span>查看问题与回答</span><ChevronDown size={13} /></summary>
        <div>
          <p><span>问题</span>{snapshot.question || '未提供问题文本'}</p>
          <p><span>回答</span>{answeredSummary(snapshot)}</p>
        </div>
      </details>
    </div>;
  }

  if (snapshot.submitting) {
    return <div className={styles.marker} data-testid="user-input-marker" data-status="submitting" role="status">
      <span className={styles.iconBusy}><LoaderCircle className="spin" size={14} /></span>
      <span className={styles.copy}>
        <strong>Agent 正在继续</strong>
        <small>{snapshot.question || '正在根据你的回答继续执行。'}</small>
      </span>
    </div>;
  }

  if (snapshot.status === 'EXPIRED') {
    return <div className={styles.marker} data-testid="user-input-marker" data-status="expired" role="status">
      <span className={styles.iconNeutral}><Square size={12} fill="currentColor" /></span>
      <span className={styles.copy}>
        <strong>问题已过期，无法回答</strong>
        <small>{snapshot.question || '该问题已结束，可以停止该运行。'}</small>
      </span>
      <Button size="sm" variant="ghost" onClick={onFocusDock}>在下方处理</Button>
    </div>;
  }

  return <div ref={markerRef} className={styles.marker} data-testid="user-input-marker" data-status="pending">
    <span className={styles.iconPaused}><Pause size={13} fill="currentColor" /></span>
    <span className={styles.copy}>
      <strong>Agent 已暂停，等待你回答</strong>
      <small title={snapshot.question}>
        {snapshot.loadState === 'ERROR'
          ? '无法加载问题详情，请在下方重试。'
          : snapshot.question || '正在加载问题…'}
      </small>
    </span>
    <Button size="sm" variant="ghost" onClick={onFocusDock}>
      {snapshot.loadState === 'ERROR' ? '在下方处理' : '在下方回答'}
    </Button>
  </div>;
}
