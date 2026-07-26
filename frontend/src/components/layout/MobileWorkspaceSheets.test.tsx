import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MobileWorkspaceSheets } from './MobileWorkspaceSheets';

describe('MobileWorkspaceSheets', () => {
  it('打开和关闭移动端导航 Sheet', async () => {
    const user = userEvent.setup();
    render(<MobileWorkspaceSheets navigation={<p>导航内容</p>} detail={<p>详情内容</p>} />);
    await user.click(screen.getByRole('button', { name: '打开 Agent 和会话导航' }));
    expect(screen.getByText('导航内容')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '关闭导航' }));
    expect(screen.queryByText('导航内容')).not.toBeInTheDocument();
  });
});
