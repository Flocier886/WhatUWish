import { useCallback, useEffect, useRef, useState } from 'react';
import { copyText } from '../clipboard';
import { artifactDeepLink } from './deepLink';

/** 复制当前产物深链；成功后图标短暂切 check 并写查看器状态行。 */
export function useCopyArtifactLink(input: {
  artifactId: string;
  runId: string;
  say(message: string): void;
}): { copied: boolean; copyLink(): Promise<boolean> } {
  const { artifactId, runId, say } = input;
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);
  const copiedRef = useRef(false);
  copiedRef.current = copied;
  const sayRef = useRef(say);
  sayRef.current = say;

  useEffect(() => {
    setCopied(false);
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    timerRef.current = undefined;
  }, [artifactId, runId]);

  useEffect(() => () => {
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
  }, []);

  const copyLink = useCallback(async () => {
    const ok = await copyText(artifactDeepLink(artifactId, runId));
    setCopied(ok);
    sayRef.current(ok ? '已复制产物链接' : '复制链接失败，请检查浏览器权限。');
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    if (ok) {
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } else {
      timerRef.current = undefined;
    }
    return ok;
  }, [artifactId, runId]);

  return { copied, copyLink };
}
