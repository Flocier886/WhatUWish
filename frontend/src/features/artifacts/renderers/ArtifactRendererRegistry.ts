import type { ArtifactPreviewDescriptor } from '@/domain/runtime/types';

export type ArtifactRendererChrome = 'document' | 'viewport';

export interface ArtifactRendererEntry<TRenderer> {
  component: TRenderer;
  chrome: ArtifactRendererChrome;
}

export interface ArtifactRendererRegisterOptions {
  /** 默认 document：外层沿用现有的 padding/滚动容器。 */
  chrome?: ArtifactRendererChrome;
}

function descriptorKey(descriptor: ArtifactPreviewDescriptor): string {
  return `${descriptor.kind}\u0000${descriptor.schemaVersion}`;
}

export class ArtifactRendererRegistry<TRenderer> {
  private readonly entries = new Map<string, ArtifactRendererEntry<TRenderer>>();

  register(
    descriptor: ArtifactPreviewDescriptor,
    renderer: TRenderer,
    options?: ArtifactRendererRegisterOptions,
  ): this {
    this.entries.set(descriptorKey(descriptor), {
      component: renderer,
      chrome: options?.chrome ?? 'document',
    });
    return this;
  }

  /** 兼容既有调用：只取组件。 */
  resolve(descriptor?: ArtifactPreviewDescriptor): TRenderer | undefined {
    return this.resolveEntry(descriptor)?.component;
  }

  /** 带 chrome 的解析；ArtifactPreviewContent 用它在 document/viewport 容器之间切换。 */
  resolveEntry(descriptor?: ArtifactPreviewDescriptor): ArtifactRendererEntry<TRenderer> | undefined {
    return descriptor ? this.entries.get(descriptorKey(descriptor)) : undefined;
  }

  supports(descriptor?: ArtifactPreviewDescriptor): boolean {
    return this.resolve(descriptor) !== undefined;
  }
}
