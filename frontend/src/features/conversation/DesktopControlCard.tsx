import { Check, Monitor } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge, Spinner, type BadgeTone } from '@/components/ui';
import type { DesktopControlPayload } from '@/domain/runtime/types';
import styles from './DesktopControlCard.module.css';

function statusPresentation(control: DesktopControlPayload, expired: boolean): { label: string; tone: BadgeTone } {
  if (control.status === 'PENDING' && !expired) return { label: '待操作', tone: 'warning' };
  if (control.status === 'RESUMING') return { label: '继续执行中', tone: 'info' };
  if (control.status === 'COMPLETED' || control.status === 'RESUME_PENDING') return { label: '已完成', tone: 'success' };
  return { label: '已结束', tone: 'neutral' };
}

export function DesktopControlCard({ control, onOpen, onComplete }: {
  control: DesktopControlPayload;
  onOpen: () => void;
  onComplete: () => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(() => control.holdUntil !== undefined && control.holdUntil <= Date.now() / 1000);
  useEffect(() => {
    setExpired(control.holdUntil !== undefined && control.holdUntil <= Date.now() / 1000);
    if (control.status !== 'PENDING' || control.holdUntil === undefined) return;
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, control.holdUntil * 1000 - Date.now()));
    return () => window.clearTimeout(timer);
  }, [control.holdUntil, control.status]);
  const pending = control.status === 'PENDING';
  const status = statusPresentation(control, expired);
  const complete = async () => {
    if (busy) return;
    setBusy(true);
    try { await onComplete(); } finally { setBusy(false); }
  };
  return <section className={styles.card} aria-label="桌面接管">
    <div className={styles.heading}><Monitor size={17} aria-hidden="true" /><strong>桌面控制</strong>
      <Badge tone={status.tone} size="sm" dot className={styles.statusBadge}>{status.label}</Badge></div>
    <p>{control.reason}</p>
    <div className={styles.actions}>
      {pending && !expired && control.streamUrl && <button type="button" onClick={onOpen}><Monitor size={15} aria-hidden="true" />在工作区查看</button>}
      <button type="button" disabled={!pending || expired || busy} onClick={() => void complete()}>
        {busy ? <Spinner size={15} /> : <Check size={15} aria-hidden="true" />}
        {pending && !expired ? '我已完成' : '操作已结束'}
      </button>
    </div>
  </section>;
}
