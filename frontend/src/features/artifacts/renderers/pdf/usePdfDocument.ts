/**
 * T-20261212-150 / T-20261213-139d：PDF 文档装载。
 *
 * 保持 T-20261211-109 的懒加载路径：pdfjs 主包与 worker 只在打开 PDF 时
 * 动态 import；进程内不读取 storageKey/数据库。
 *
 * 两种数据来源：
 * - `url`：现有整包 object URL，`fetch` 后交给 pdf.js；
 * - `range`：大 PDF 通过 `PDFDataRangeTransport` 按需请求字节区间，
 *   第一页只需少量区间即可渲染。卸载/切换时 abort 在途请求并 destroy document。
 */
import { useCallback, useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ArtifactRangeResult } from '../../gateway/ArtifactContentDataSource';

export type PdfDocumentStatus = 'loading' | 'ready' | 'error';

export type PdfDocumentSource =
  | { kind: 'url'; objectUrl: string }
  | {
      kind: 'range';
      totalSize: number;
      /** 闭区间读取；由上层闭包持有 runId/artifactId/数据源，不暴露对象地址。 */
      loadRange: (start: number, endInclusive: number, signal: AbortSignal) => Promise<ArtifactRangeResult>;
    };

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

export function usePdfDocument(source: PdfDocumentSource | undefined): PdfDocumentState {
  const [document, setDocument] = useState<PDFDocumentProxy>();
  const [status, setStatus] = useState<PdfDocumentStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!source) {
      setDocument(undefined);
      setStatus('loading');
      setErrorMessage(undefined);
      return;
    }
    let cancelled = false;
    let loaded: PDFDocumentProxy | undefined;
    let loadingTask: { promise: Promise<PDFDocumentProxy>; destroy: () => Promise<void>; destroyed?: boolean } | undefined;
    const controller = new AbortController();
    setDocument(undefined);
    setStatus('loading');
    setErrorMessage(undefined);
    void (async () => {
      try {
        const [pdfjs, worker] = await Promise.all([
          import('pdfjs-dist'),
          import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
        ]);
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        if (cancelled) return;

        let task;
        if (source.kind === 'url') {
          const response = await fetch(source.objectUrl);
          if (!response.ok) throw new Error('文件内容不可读取');
          task = pdfjs.getDocument({ data: new Uint8Array(await response.arrayBuffer()) });
        } else {
          const rangeSource = source;
          const transport = new pdfjs.PDFDataRangeTransport(rangeSource.totalSize, null);
          const inFlight = new Set<AbortController>();
          transport.requestDataRange = (begin: number, end: number) => {
            const requestController = new AbortController();
            const abortFromDocument = () => requestController.abort();
            controller.signal.addEventListener('abort', abortFromDocument, { once: true });
            inFlight.add(requestController);
            // pdf.js 的 end 是开区间；网关契约使用闭区间。
            void rangeSource.loadRange(begin, end - 1, requestController.signal)
              .then((result) => {
                if (cancelled || requestController.signal.aborted) return;
                transport.onDataRange(begin, result.bytes);
              })
              .catch(() => {
                // 失败由预览层决定是否回退整包；这里不向 pdf.js 伪造数据。
              })
              .finally(() => {
                inFlight.delete(requestController);
                controller.signal.removeEventListener('abort', abortFromDocument);
              });
          };
          transport.abort = () => {
            inFlight.forEach((requestController) => requestController.abort());
            inFlight.clear();
          };
          // T-20261213-169：range 模式禁用 pdf.js 预取，只有解析/渲染需要的
          // 区间才向网关请求字节；url/整包路径保持原样。
          task = pdfjs.getDocument({ range: transport, disableAutoFetch: true });
        }
        loadingTask = task;

        loaded = await task.promise;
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
      controller.abort();
      if (loaded) void loaded.cleanup().catch(() => undefined);
      if (loadingTask && !loadingTask.destroyed) void loadingTask.destroy().catch(() => undefined);
    };
  }, [attempt, source]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { document, status, errorMessage, retry };
}
