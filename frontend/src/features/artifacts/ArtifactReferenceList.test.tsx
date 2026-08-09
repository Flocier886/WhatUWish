import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ArtifactReference } from '@/domain/runtime/types';
import { ArtifactReferenceList } from './ArtifactReferenceList';

const markdownArtifact: ArtifactReference = {
  artifactId: 'artifact-1',
  runId: 'run-1',
  reference: 'artifact:safe-report',
  name: 'report.md',
  artifactType: 'report',
  mimeType: 'text/markdown',
  size: 128,
  summary: 'safe summary',
  visibility: 'VISIBLE',
  sourceStage: 'deep_search_tool',
  accessState: 'AVAILABLE',
  previewSupported: true,
  downloadSupported: true,
};

describe('ArtifactReferenceList', () => {
  beforeEach(() => {
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('loads Markdown preview through the file service and keeps download scoped to the run', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => '# Preview title' });
    vi.stubGlobal('fetch', fetchMock);
    render(<ArtifactReferenceList artifacts={[markdownArtifact]} />);

    await userEvent.setup().click(screen.getByRole('button', { name: '预览文件' }));

    expect(await screen.findByRole('heading', { name: 'Preview title' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/api\/v1\/artifacts\/runs\/run-1\/artifact-1\/preview$/));
    expect(screen.getByRole('link', { name: '下载文件' })).toHaveAttribute(
      'href', expect.stringMatching(/\/api\/v1\/artifacts\/runs\/run-1\/artifact-1\/download$/),
    );
    expect(screen.getByText(/deep_search_tool/)).toBeInTheDocument();
  });

  it('shows download only when preview capability is disabled', () => {
    render(<ArtifactReferenceList artifacts={[{
      ...markdownArtifact,
      artifactId: 'artifact-json',
      name: 'data.json',
      mimeType: 'application/json',
      previewSupported: false,
    }]} />);

    expect(screen.queryByRole('button', { name: /预览文件/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '下载文件' })).toBeInTheDocument();
  });

  it('disables preview and download for unavailable content', () => {
    render(<ArtifactReferenceList artifacts={[{
      ...markdownArtifact,
      accessState: 'NOT_FOUND',
      previewSupported: false,
      downloadSupported: false,
    }]} />);

    expect(screen.getByText('文件当前不可访问。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /预览文件/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '下载文件' })).not.toBeInTheDocument();
  });

  it('does not render internal locator fields from an unsafe input object', () => {
    render(<ArtifactReferenceList artifacts={[{
      ...markdownArtifact,
      storageRef: '/private/file',
      storageKey: 'private-key',
      downloadUrl: 'https://persistent.example/private',
    } as ArtifactReference]} />);

    expect(screen.queryByText(/private-key|private\/file|persistent\.example/)).not.toBeInTheDocument();
  });
});
