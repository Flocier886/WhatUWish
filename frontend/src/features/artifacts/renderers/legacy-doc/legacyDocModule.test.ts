import { describe, expect, it, vi } from 'vitest';
import type { DocModel } from '@extend-ai/react-docx';
import {
  buildLegacyDocModel,
  isLegacyDocModelEmpty,
  loadLegacyDocModule,
} from './legacyDocModule';

const mockState = vi.hoisted(() => ({
  factoryCalls: 0,
  setWasmSource: vi.fn(),
  parseDocx: vi.fn(),
  buildDocModel: vi.fn(),
  ensureDocModelBlockIds: vi.fn(),
}));

vi.mock('@extend-ai/react-docx', () => {
  mockState.factoryCalls += 1;
  return {
    setWasmSource: mockState.setWasmSource,
    parseDocx: mockState.parseDocx,
    buildDocModel: mockState.buildDocModel,
    ensureDocModelBlockIds: mockState.ensureDocModelBlockIds,
  };
});

vi.mock('@extend-ai/react-docx/docx_wasm_bg.wasm?url', () => ({
  default: '/assets/docx_wasm_bg.wasm',
}));

function model(overrides: Partial<DocModel> = {}): DocModel {
  return {
    nodes: [],
    metadata: {
      sourceParts: 1,
      warnings: [],
      headerSections: [],
      footerSections: [],
      paragraphStyles: [],
    },
    ...overrides,
  } as DocModel;
}

describe('legacyDocModule lazy loading', () => {
  it('静态导入本模块不会加载 react-docx；首次 load 才执行动态 import 并设置 wasm', async () => {
    expect(mockState.factoryCalls).toBe(0);

    const module = await loadLegacyDocModule();
    expect(module).toBeDefined();
    expect(mockState.factoryCalls).toBe(1);
    expect(mockState.setWasmSource).toHaveBeenCalledTimes(1);
    expect(mockState.setWasmSource).toHaveBeenCalledWith('/assets/docx_wasm_bg.wasm');

    // 缓存：重复打开 `.doc` 不再重复加载 1.9MB 模块。
    await loadLegacyDocModule();
    expect(mockState.factoryCalls).toBe(1);
  });

  it('buildLegacyDocModel 按 parseDocx → buildDocModel → ensureDocModelBlockIds 收尾', async () => {
    const pkg = { parts: [] };
    const raw = model({ nodes: [{ type: 'paragraph', children: [{ type: 'text', text: '正文' }] }] });
    mockState.parseDocx.mockResolvedValueOnce(pkg);
    mockState.buildDocModel.mockResolvedValueOnce(raw);
    mockState.ensureDocModelBlockIds.mockReturnValueOnce(raw);

    const result = await buildLegacyDocModel(new ArrayBuffer(16));

    expect(result).toBe(raw);
    expect(mockState.parseDocx).toHaveBeenCalledWith(expect.any(ArrayBuffer));
    expect(mockState.buildDocModel).toHaveBeenCalledWith(pkg);
    expect(mockState.ensureDocModelBlockIds).toHaveBeenCalledWith(raw);
  });
});

describe('isLegacyDocModelEmpty', () => {
  it('0 页或无正文节点视为空', () => {
    expect(isLegacyDocModelEmpty(model({ metadata: { ...model().metadata, documentPageCount: 0 } }))).toBe(true);
    expect(isLegacyDocModelEmpty(model({ nodes: [] }))).toBe(true);
  });

  it('只有空白段落/空表格仍视为空', () => {
    expect(isLegacyDocModelEmpty(model({
      nodes: [{ type: 'paragraph', children: [{ type: 'text', text: '   ' }] }],
    }))).toBe(true);
    expect(isLegacyDocModelEmpty(model({
      nodes: [{
        type: 'table',
        rows: [{ type: 'table-row', cells: [{ type: 'table-cell', nodes: [{ type: 'paragraph', children: [] }] }] }],
      }],
    }))).toBe(true);
  });

  it('正文、表格文字或图片视为非空', () => {
    expect(isLegacyDocModelEmpty(model({
      nodes: [{ type: 'paragraph', children: [{ type: 'text', text: '第一页' }] }],
    }))).toBe(false);
    expect(isLegacyDocModelEmpty(model({
      nodes: [{
        type: 'table',
        rows: [{ type: 'table-row', cells: [{ type: 'table-cell', nodes: [{ type: 'paragraph', children: [{ type: 'text', text: '表格' }] }] }] }],
      }],
    }))).toBe(false);
    expect(isLegacyDocModelEmpty(model({
      nodes: [{ type: 'paragraph', children: [{ type: 'image', src: 'data:image/png;base64,AA==' }] }],
    }))).toBe(false);
  });
});
