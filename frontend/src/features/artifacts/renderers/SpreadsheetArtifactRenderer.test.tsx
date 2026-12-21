import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { describe, expect, it } from 'vitest';
import { SpreadsheetArtifactRenderer } from './SpreadsheetArtifactRenderer';

describe('SpreadsheetArtifactRenderer', () => {
  it('R5：左上角表头有可读名称且不触发 empty-table-header，选择行为保持可用', async () => {
    const user = userEvent.setup();
    const { container } = render(<SpreadsheetArtifactRenderer
      preview={{ kind: 'text', content: '名称,数量\n苹果,3' }}
      scrollRootRef={createRef<HTMLDivElement>()}
    />);

    expect(screen.getByRole('status')).toHaveTextContent('正在读取工作表');
    const corner = await screen.findByRole('columnheader', { name: '行号 / 列' });
    expect(corner).toHaveTextContent('行号 / 列');
    expect(screen.getByRole('columnheader', { name: 'A' })).toBeInTheDocument();
    expect(screen.getByText('1', { selector: 'tbody th' })).toBeInTheDocument();

    const results = await axe.run(container, {
      runOnly: { type: 'rule', values: ['empty-table-header'] },
    });
    expect(results.violations).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'A2: 苹果' }));
    expect(screen.getByText('A2')).toBeInTheDocument();
  });
});
