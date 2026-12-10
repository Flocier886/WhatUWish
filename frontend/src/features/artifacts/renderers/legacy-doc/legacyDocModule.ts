/**
 * 旧版 Word（`.doc`）预览引擎 —— 懒加载 `@extend-ai/react-docx`。
 *
 * ## 为什么 `.doc` 用这个库
 *
 * 它的 WASM 解析器不只吃 OOXML，也认 OLE2/CFB（Word 97-2003 `.doc` 的魔数
 * `d0 cf 11 e0 a1 b1 1a e1`），并归一成同一个 `OoxmlPackage`。
 *
 * ## 为什么不能「转成 .docx 再交给 docx-preview」
 *
 * 转换会丢分页：多页 `.doc` 只剩第 1 页，后续页被 `overflow: hidden` 裁掉。
 * 所以 `.doc` 必须走 react-docx 自己的分页排版引擎（与 master 一致）。
 *
 * ## 为什么自己解析 + 传 model
 *
 * `useDocxModel` / `<ReactDocxViewer file=...>` 会走库内 worker；worker 相对
 * `import.meta.url` 的写法被 Vite 依赖预打包后会 404。自己
 * `parseDocx → buildDocModel → ensureDocModelBlockIds` 再把 model 交给
 * `useDocxEditor` / `DocxEditorViewer`，可完全绕开 worker。
 *
 * ## 懒加载
 *
 * JS 约 1.9MB + wasm 约 1.07MB。模块与 wasm 都只在真正打开 `.doc` 时拉取，
 * 首屏 bundle 不得静态引入本文件之外的 react-docx 实现。
 */
import type {
  DocModel,
  DocNode,
  ParagraphNode,
} from '@extend-ai/react-docx';

export type LegacyDocModule = typeof import('@extend-ai/react-docx');

let modulePromise: Promise<LegacyDocModule> | undefined;

/** 懒加载并设置 wasm 地址；整个模块（含 wasm）只在打开 `.doc` 时拉取。 */
export function loadLegacyDocModule(): Promise<LegacyDocModule> {
  modulePromise ??= (async () => {
    const [module, wasmModule] = await Promise.all([
      import('@extend-ai/react-docx'),
      import('@extend-ai/react-docx/docx_wasm_bg.wasm?url'),
    ]);
    // 必须在任何解析动作之前指定 wasm 地址，否则库会按默认路径去取。
    module.setWasmSource(wasmModule.default);
    return module;
  })();
  return modulePromise;
}

/**
 * 把 `.doc` / `.docx` 字节解析成 react-docx 文档模型。
 *
 * `ensureDocModelBlockIds` 是库内部 `importDocxOnMainThread` 的同款收尾步骤；
 * 缺了它渲染时拿不到稳定的块 id。
 */
export async function buildLegacyDocModel(buffer: ArrayBuffer): Promise<DocModel> {
  const module = await loadLegacyDocModule();
  const pkg = await module.parseDocx(buffer);
  return module.ensureDocModelBlockIds(await module.buildDocModel(pkg));
}

function paragraphHasContent(node: ParagraphNode): boolean {
  return node.children.some((child) => {
    if (child.type === 'text') {
      return child.text.trim().length > 0;
    }
    if (child.type === 'image') {
      return Boolean(child.data?.byteLength || child.src || child.textBoxText?.trim());
    }
    // 表单域本身可交互，即使没有文字也应视为有内容。
    return true;
  });
}

function nodeHasContent(node: DocNode): boolean {
  if (node.type === 'paragraph') {
    return paragraphHasContent(node);
  }
  return node.rows.some((row) => row.cells.some((cell) => cell.nodes.some(nodeHasContent)));
}

/**
 * 空文档判定：0 页、无正文节点，或所有段落/表格都没有实际可显示内容。
 *
 * Word 的空白文档通常仍带一个空段落，因此只看 `nodes.length` 会误判。
 */
export function isLegacyDocModelEmpty(model: DocModel): boolean {
  if (model.metadata.documentPageCount === 0) {
    return true;
  }
  if (model.nodes.length === 0) {
    return true;
  }
  return !model.nodes.some(nodeHasContent);
}
