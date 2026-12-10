import { describe, expect, it } from 'vitest';
import {
  buildPresentationPageElements,
  hitTestPresentationElement,
  type PresentationElementNodeInput,
} from './presentationElementModel';

function shape(overrides: Partial<PresentationElementNodeInput> = {}): PresentationElementNodeInput {
  return {
    id: 'shape-1',
    name: '标题',
    nodeType: 'shape',
    position: { x: 10, y: 20 },
    size: { w: 100, h: 40 },
    text: '季度汇报',
    ...overrides,
  };
}

describe('presentationElementModel', () => {
  it('直接节点生成元素，group/unknown 不进入命中层', () => {
    const elements = buildPresentationPageElements({
      slideIndex: 0,
      slidePart: 'ppt/slides/slide1.xml',
      nodes: [
        shape(),
        shape({ id: 'group-1', name: '组', nodeType: 'group' }),
        shape({ id: 'unknown-1', name: '未知', nodeType: 'unknown' }),
        shape({ id: 'pic-1', name: '图片', nodeType: 'picture', text: undefined }),
      ],
      groupTextEntries: [],
    });

    expect(elements.map((element) => element.nodeId)).toEqual(['shape-1', 'pic-1']);
    expect(elements[0]).toMatchObject({
      nodeType: 'shape',
      text: '季度汇报',
      bounds: { x: 10, y: 20, width: 100, height: 40 },
      zIndex: 0,
    });
  });

  it('表格展开为单元格并跳过 merge continuation', () => {
    const elements = buildPresentationPageElements({
      slideIndex: 0,
      slidePart: 'ppt/slides/slide1.xml',
      nodes: [{
        id: 'table-1',
        name: '表格',
        nodeType: 'table',
        position: { x: 0, y: 0 },
        size: { w: 200, h: 100 },
        columns: [100, 100],
        rows: [
          { height: 50, cells: [
            { gridSpan: 1, rowSpan: 1, hMerge: false, vMerge: false, text: 'A' },
            { gridSpan: 1, rowSpan: 1, hMerge: false, vMerge: false, text: 'B' },
          ] },
          { height: 50, cells: [
            { gridSpan: 2, rowSpan: 1, hMerge: false, vMerge: false, text: '合并' },
          ] },
        ],
      }],
      groupTextEntries: [],
    });

    const cells = elements.filter((element) => element.nodeType === 'table-cell');
    expect(cells).toHaveLength(3);
    expect(cells[0]).toMatchObject({ rowIndex: 0, cellIndex: 0, text: 'A' });
    expect(cells[0].bounds).toEqual({ x: 0, y: 0, width: 100, height: 50 });
    expect(cells[2]).toMatchObject({ rowIndex: 1, cellIndex: 0, text: '合并' });
    expect(cells[2].bounds).toEqual({ x: 0, y: 50, width: 200, height: 50 });
  });

  it('组内文本作为独立元素挂到 group zIndex，且不与直接节点重复', () => {
    const elements = buildPresentationPageElements({
      slideIndex: 0,
      slidePart: 'ppt/slides/slide1.xml',
      nodes: [
        shape(),
        shape({ id: 'group-1', name: '组', nodeType: 'group' }),
      ],
      groupTextEntries: [
        {
          nodeId: 'group-child',
          nodePath: 'slides/0/nodes/group-1/children/shape-2',
          text: '组内文本',
          bounds: { x: 5, y: 5, w: 30, h: 10 },
        },
        {
          nodeId: 'shape-1',
          nodePath: 'slides/0/nodes/shape-1',
          text: '重复直接节点',
          bounds: { x: 10, y: 20, w: 100, h: 40 },
        },
      ],
    });

    const groupElement = elements.find((element) => element.nodeId === 'group-child');
    expect(groupElement).toMatchObject({ nodeType: 'shape', text: '组内文本', zIndex: 1 });
    expect(elements.some((element) => element.nodeId === 'shape-1' && element.text === '重复直接节点')).toBe(false);
  });

  it('hitTest 优先表格单元格，其次 zIndex 更高的元素', () => {
    const elements = buildPresentationPageElements({
      slideIndex: 0,
      slidePart: 'ppt/slides/slide1.xml',
      nodes: [
        shape({ id: 'back', position: { x: 0, y: 0 }, size: { w: 200, h: 200 }, text: '底层' }),
        shape({ id: 'front', position: { x: 10, y: 10 }, size: { w: 50, h: 50 }, text: '顶层' }),
      ] as PresentationElementNodeInput[],
      groupTextEntries: [],
    });

    expect(hitTestPresentationElement(elements, { x: 20, y: 20 })?.nodeId).toBe('front');
    expect(hitTestPresentationElement(elements, { x: 300, y: 300 })).toBeNull();
  });
});
