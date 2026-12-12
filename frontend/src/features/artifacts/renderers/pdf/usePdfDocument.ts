/**
 * T-20261212-150：PDF 文档装载。
 *
 * 保持 T-20261211-109 的懒加载路径：pdfjs 主包与 worker 只在打开 PDF 时
 * 动态 import；进程内不读取 storageKey/数据库，data 来自现有的 objectUrl。
 */
import { useCallback, useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

export type PdfDocumentStatus = 'loading' | 'ready' | 'error';

export interface PdfDocumentState {
  document?: PDFDocumentProxy;
  status: PdfDocumentStatus;
  errorMessage?: string;
  retry: () => void;
}

/** 加密 PDF 的既有用户文案；其他解析/网络失败沿用整体错误态。 */
export const PDF_PASSWORD_ERROR = '这个 PDF 受密码保护，暂时无法预览';
export const PDF_GENERIC_ERROR = 'PDF 文件无法预览';

function isPasswordError(error: unknown): boolean {
  return error instanceof Error && error.name === 'PasswordException';
}

function isRenderingCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'RenderingCancelledException';
}

export function usePdfDocument(objectUrl: string | undefined): PdfDocumentState {
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [status, setStatus] = useState<PdfDocumentStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!objectUrl) {
      setDocument(undefined);
      setStatus('loading');
      setErrorMessage(undefined);
      return;
    }
    let cancelled = false;
    let loaded: PDFDocumentProxy | undefined;
    setDocument(undefined);
    setStatus('loading');
    setErrorMessage(undefined);
    void (async () => {
      try {
        const [pdfjs, worker, response] = await Promise.all([
          import('pdfjs-dist'),
          import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
          fetch(objectUrl),
        ]);
        if (!response.ok) throw new Error('文件内容不可读取');
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        loaded = await pdfjs.getDocument({ data: new Uint8Array(await response.arrayBuffer()) }).promise;
        if (cancelled) { await loaded.cleanup(); return; }
        if (loaded.numPages < 1) {
          await loaded.cleanup();
          loaded = undefined;
          throw new Error(PDF_GENERIC_ERROR);
        }
        setDocument(loaded);
        setStatus('ready');
      } catch (error) {
        if (cancelled || isRenderingCancelled(error)) return;
        setStatus('error');
        setErrorMessage(isPasswordError(error) ? PDF_PASSWORD_ERROR : PDF_GENERIC_ERROR);
      }
    })();
    return () => {
      cancelled = true;
      if (loaded) void loaded.cleanup();
    };
  }, [attempt, objectUrl]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { document, status, errorMessage, retry };
}
