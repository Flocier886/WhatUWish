import type { ErrorPresentation } from './error-presentation';

export interface ErrorNoticeProps {
  presentation: ErrorPresentation;
  onAction?: () => void;
}

/** 统一的 inline/page 错误呈现；traceId 收在“详情”折叠区，可复制。 */
export function ErrorNotice({ presentation, onAction }: ErrorNoticeProps) {
  const Title = presentation.kind === 'page' ? 'h1' : 'p';
  return (
    <section className={`error-notice error-notice-${presentation.kind}`} role="alert">
      <Title className="error-notice-title">{presentation.title}</Title>
      <p className="error-notice-message">{presentation.message}</p>
      {presentation.actionLabel && (
        presentation.actionHref
          ? <a className="error-notice-action" href={presentation.actionHref}>{presentation.actionLabel}</a>
          : <button type="button" className="error-notice-action" onClick={onAction}>{presentation.actionLabel}</button>
      )}
      {presentation.details?.traceId && (
        <details className="error-notice-details">
          <summary>{presentation.details.label}</summary>
          <code>{presentation.details.traceId}</code>
        </details>
      )}
    </section>
  );
}
