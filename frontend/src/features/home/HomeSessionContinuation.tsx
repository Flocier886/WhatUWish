import { useEffect, useRef, useState, type RefObject } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { SessionSummary } from '@/domain/runtime/types';
import {
  continuationAction, continuationMeta, continuationTitle, type ContinuationActivityInfo,
} from './homeContinuation';
import styles from './HomeSessionContinuation.module.css';

export type HomeContinuationView =
  | { status: 'hidden' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'forbidden' }
  | { status: 'ready'; session: SessionSummary; activity?: ContinuationActivityInfo; offline: boolean };

interface HomeSessionContinuationProps {
  view: HomeContinuationView;
  /** 首页待发送/上传中附件数量；>0 时先做行内确认，不静默丢弃。 */
  attachmentCount: number;
  /** 确认后由调用方清空首页附件队列（不碰输入框草稿）。 */
  onClearAttachments(): void;
  onActivate(sessionId: string, activity?: ContinuationActivityInfo): void;
  onRetry(): void;
  onRelogin(): void;
  entryRef: RefObject<HTMLButtonElement | null>;
}

/**
 * A · 续接行：输入框正上方 56px 单行，整行一个原生按钮。
 * 不显示摘要、不内嵌正文、不拉详情；所有状态文字可读，不只用颜色。
 */
export function HomeSessionContinuation({
  view, attachmentCount, onClearAttachments, onActivate, onRetry, onRelogin, entryRef,
}: HomeSessionContinuationProps) {
  const [confirming, setConfirming] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const ready = view.status === 'ready' ? view : undefined;

  useEffect(() => {
    if (view.status !== 'ready') setConfirming(false);
  }, [view.status]);

  useEffect(() => {
    if (!confirming) return;
    const frame = window.requestAnimationFrame(() => cancelRef.current?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [confirming]);

  useEffect(() => {
    if (!confirming) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setConfirming(false);
      window.requestAnimationFrame(() => entryRef.current?.focus({ preventScroll: true }));
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirming, entryRef]);

  if (view.status === 'hidden') return null;

  if (view.status === 'loading') {
    return <div className={styles.continuation} data-testid="home-session-continuation-loading" role="status">
      <span className={styles.skeleton} aria-hidden="true" />
      <span className={styles.srOnly}>正在读取上次会话…</span>
    </div>;
  }

  if (view.status === 'error' || view.status === 'forbidden') {
    const forbidden = view.status === 'forbidden';
    return <div className={`${styles.continuation} ${styles.notice}`}
      data-testid={forbidden ? 'home-session-continuation-forbidden' : 'home-session-continuation-error'}
      role="alert">
      <div className={styles.noticeBody}>
        <strong>{forbidden ? '当前账号无法读取上次会话' : '上次会话暂时没读出来'}</strong>
        <p>{forbidden
          ? '登录状态可能已失效，或该会话不属于当前账号。请重新登录，或切换有权限的账号。'
          : '网络或服务暂时不可用；你仍然可以在下方开始新任务。'}</p>
      </div>
      <Button size="sm" className={styles.noticeAction}
        onClick={forbidden ? onRelogin : onRetry}>{forbidden ? '重新登录' : '重试'}</Button>
    </div>;
  }

  if (!ready) return null;

  const title = continuationTitle(ready.session);
  const meta = continuationMeta(ready.session, ready.activity, ready.offline);
  const action = continuationAction(ready.activity);

  const activate = () => {
    if (attachmentCount > 0) {
      setConfirming(true);
      return;
    }
    onActivate(ready.session.sessionId, ready.activity);
  };

  const cancelConfirm = () => {
    setConfirming(false);
    window.requestAnimationFrame(() => entryRef.current?.focus({ preventScroll: true }));
  };

  const continueConfirm = () => {
    setConfirming(false);
    onClearAttachments();
    onActivate(ready.session.sessionId, ready.activity);
  };

  return <div className={styles.continuation}>
    {confirming ? <div className={`${styles.notice} ${styles.confirm}`}
      data-testid="home-session-continuation-confirm" role="alert">
      <div className={styles.noticeBody}>
        <strong>继续上次会话会清空当前未发送的附件</strong>
        <p>{`还有 ${attachmentCount} 个附件没有发送。继续后会取消上传；输入框里的文字会保留在首页。`}</p>
      </div>
      <div className={styles.confirmActions}>
        <button ref={cancelRef} type="button" className={styles.cancelButton} onClick={cancelConfirm}>取消</button>
        <Button variant="primary" size="sm" className={styles.noticeAction} onClick={continueConfirm}>继续</Button>
      </div>
    </div> : <button
      ref={entryRef}
      type="button"
      className={styles.row}
      data-testid="home-session-continuation"
      title={title}
      onClick={activate}>
      <span className={styles.icon} aria-hidden="true"><RotateCcw size={16} /></span>
      <span className={styles.text}>
        <span className={styles.title}>{title}</span>
        <span className={styles.meta}>{meta}</span>
      </span>
      <span className={styles.action}>{action}</span>
    </button>}
  </div>;
}
