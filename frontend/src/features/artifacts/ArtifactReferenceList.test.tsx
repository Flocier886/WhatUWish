import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ArtifactReferenceList } from './ArtifactReferenceList';

describe('ArtifactReferenceList', () => {
  it('只显示安全的 artifact 元数据与不透明引用', () => {
    render(<ArtifactReferenceList artifacts={[{ artifactId: 'artifact-1', reference: 'artifact:safe-report', name: '报告.md', artifactType: 'report', visibility: 'VISIBLE', summary: '安全摘要' }]} />);
    expect(screen.getByText('artifact:safe-report')).toBeInTheDocument();
    expect(screen.queryByText(/storageRef|private/)).not.toBeInTheDocument();
  });
});
