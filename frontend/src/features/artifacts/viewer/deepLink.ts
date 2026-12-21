/**
 * T-20261216-267 方向 A：查看器深链拼装（只复制当前路由的 origin/pathname + 受控参数）。
 * 不复制 storageKey、绝对路径或其它查询参数。
 */
export interface ArtifactDeepLinkOptions {
  origin: string;
  pathname: string;
}

export function artifactDeepLink(
  artifactId: string,
  runId: string,
  location: ArtifactDeepLinkOptions = window.location,
): string {
  const origin = location.origin && location.origin !== 'null'
    ? location.origin
    : `${window.location.protocol}//${window.location.host}`;
  return `${origin}${location.pathname}?panel=artifacts&artifactId=${encodeURIComponent(artifactId)}&run=${encodeURIComponent(runId)}`;
}
