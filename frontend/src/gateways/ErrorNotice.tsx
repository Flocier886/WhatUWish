import { Button, ErrorState } from '@/components/ui';
import uiStyles from '@/components/ui/ui.module.css';
import type { ErrorPresentation } from './error-presentation';

export interface ErrorNoticeProps {
  presentation: ErrorPresentation;
  onAction?: () => void;
}

/** ErrorPresentation → ErrorState 适配层；traceId 收在默认折叠的详情区，保持现有 props 签名。 */
export function ErrorNotice({ presentation, onAction }: ErrorNoticeProps) {
  const variant = presentation.kind === 'page' ? 'page' : 'inline';
  const action = presentation.actionLabel
    ? presentation.actionHref
      ? <a className={uiStyles.button} data-variant="secondary" data-size="sm" href={presentation.actionHref}>{presentation.actionLabel}</a>
      : <Button variant="secondary" size="sm" onClick={onAction}>{presentation.actionLabel}</Button>
    : undefined;
  return <ErrorState variant={variant} title={presentation.title} description={presentation.message}
    actions={action} details={presentation.details} />;
}
