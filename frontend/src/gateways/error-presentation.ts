import type { AppError, AppErrorAction } from './app-error';

export type ErrorPresentationKind = 'inline' | 'page' | 'toast';

export interface ErrorPresentationDetails {
  label: string;
  traceId: string;
}

export interface ErrorPresentation {
  kind: ErrorPresentationKind;
  title: string;
  message: string;
  actionLabel?: string;
  actionHref?: string;
  /** traceId 只放在“详情”折叠区，不占据主视觉。 */
  details?: ErrorPresentationDetails;
}

export interface ErrorPresentationOptions {
  /** 登录回跳路径；由路由层传入当前 pathname + search。 */
  nextPath?: string;
}

const TITLE_BY_CODE: Record<string, string> = {
  VALIDATION_FAILED: '请求参数有误',
  AUTH_REQUIRED: '需要重新登录',
  AUTH_EXPIRED: '需要重新登录',
  AUTH_FAILED: '登录失败',
  FORBIDDEN: '没有访问权限',
  NOT_FOUND: '内容不存在',
  METHOD_NOT_ALLOWED: '操作不被支持',
  CONFLICT: '数据已变化',
  RUN_NOT_CANCELLABLE: '无法停止',
  FILE_TOO_LARGE: '文件过大',
  UNSUPPORTED_MEDIA_TYPE: '不支持的内容类型',
  RATE_LIMITED: '请求过于频繁',
  UPSTREAM_UNAVAILABLE: '服务暂时不可用',
  FEATURE_UNAVAILABLE: '功能未开放',
  INTERNAL: '服务异常',
};

const ACTION_LABEL: Record<AppErrorAction, string | undefined> = {
  LOGIN: '重新登录',
  RETRY: '重试',
  REFRESH: '刷新',
  BACK: '返回',
  FIX_INPUT: undefined,
  CONTACT_SUPPORT: '复制错误信息',
};

function kindFor(error: AppError): ErrorPresentationKind {
  // 登录/注册表单里的凭据错误只做 inline，不触发全局登录态回退。
  if (error.code === 'AUTH_FAILED') return 'inline';
  if (error.action === 'LOGIN' || error.status === 401) return 'page';
  if (error.status === 403 || error.status === 404) return 'page';
  if (error.status >= 500 || error.action === 'CONTACT_SUPPORT') return 'page';
  return 'inline';
}

function loginHref(nextPath?: string): string {
  return nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : '/login';
}

/** 把 AppError 映射为展示模型；本轮只落地 inline/page，toast 保留类型、不实现全局提示。 */
export function mapErrorPresentation(error: AppError, options: ErrorPresentationOptions = {}): ErrorPresentation {
  const title = TITLE_BY_CODE[error.code] ?? (error.status === 0 ? '网络连接失败' : '请求失败');
  const actionLabel = error.action ? ACTION_LABEL[error.action] : undefined;
  return {
    kind: kindFor(error),
    title,
    message: error.message,
    actionLabel,
    actionHref: error.action === 'LOGIN' ? loginHref(options.nextPath) : undefined,
    details: error.traceId ? { label: '详情', traceId: error.traceId } : undefined,
  };
}
