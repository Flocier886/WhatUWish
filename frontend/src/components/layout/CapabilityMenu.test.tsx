import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { CapabilityMenu } from './CapabilityMenu';

function renderMenu() {
  return render(<MemoryRouter><CapabilityMenu /></MemoryRouter>);
}

describe('CapabilityMenu', () => {
  it('打开后列出三项能力，并回答是什么/什么时候用/第一次', async () => {
    const user = userEvent.setup();
    renderMenu();

    const trigger = screen.getByRole('button', { name: '能力' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    await user.click(trigger);

    const menu = await screen.findByRole('menu', { name: '特殊能力' });
    const items = screen.getAllByRole('menuitem');
    expect(items).toHaveLength(3);
    expect(items.map((item) => item.textContent)).toEqual(expect.arrayContaining([
      expect.stringContaining('产物库'), expect.stringContaining('文件库'), expect.stringContaining('图片生成'),
    ]));
    expect(menu).toHaveTextContent('什么时候用');
    expect(menu).toHaveTextContent('第一次');
    expect(screen.getByRole('menuitem', { name: /产物库/ })).toHaveAttribute('href', '/artifacts');
  });

  it('Esc 关闭菜单并把焦点还给触发按钮', async () => {
    const user = userEvent.setup();
    renderMenu();
    const trigger = screen.getByRole('button', { name: '能力' });
    await user.click(trigger);
    await screen.findByRole('menu', { name: '特殊能力' });

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu', { name: '特殊能力' })).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
});
