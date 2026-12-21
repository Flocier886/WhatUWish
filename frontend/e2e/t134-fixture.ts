import type { Page, Route } from '@playwright/test';

/**
 * T-20261212-134 契约夹具：真实前端 + 真实 Vite，不写 MySQL。
 * 覆盖 svg/video/audio/json/code/model3d 六个新 kind、超限媒体、搜索/facet/树/最近产物。
 */
export const API_ORIGIN = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:8091';
export const SESSION_ID = 't134-session';
export const AGENT_ID = 't134-agent';
export const RUN_ID = 't134-run';
const OCCURRED_AT = '2026-12-12T10:00:00.000Z';

export const ART = {
  svg: 't134-art-svg',
  video: 't134-art-video',
  audio: 't134-art-audio',
  json: 't134-art-json',
  code: 't134-art-code',
  model3d: 't134-art-model3d',
  markdown: 't134-art-markdown',
  huge: 't134-art-huge',
} as const;

interface ArtifactSpec {
  artifactId: string;
  name: string;
  mimeType: string;
  kind: string;
  size: number;
  relativePath: string;
  primary?: boolean;
  params?: Record<string, unknown>;
}

const ARTIFACTS: ArtifactSpec[] = [
  { artifactId: ART.markdown, name: '研究报告.md', mimeType: 'text/markdown', kind: 'markdown', size: 2048, relativePath: 'outputs/reports/report.md', primary: true },
  { artifactId: ART.svg, name: '架构图.svg', mimeType: 'image/svg+xml', kind: 'svg', size: 1024, relativePath: 'outputs/charts/architecture.svg' },
  { artifactId: ART.video, name: '演示视频.mp4', mimeType: 'video/mp4', kind: 'video', size: 4096, relativePath: 'outputs/media/demo.mp4' },
  { artifactId: ART.audio, name: '语音摘要.wav', mimeType: 'audio/wav', kind: 'audio', size: 9216, relativePath: 'outputs/media/summary.wav' },
  { artifactId: ART.json, name: '指标.json', mimeType: 'application/json', kind: 'json', size: 512, relativePath: 'outputs/data/metrics.json' },
  { artifactId: ART.code, name: process.env.T404_LONG_NAME ? '季度增长复盘_按区域及渠道对比_数据处理与计算脚本_最终确认版本.ts' : 'main.ts', mimeType: 'text/plain', kind: 'code', size: 256, relativePath: 'outputs/src/main.ts', params: { language: 'ts' } },
  { artifactId: ART.model3d, name: '场景.glb', mimeType: 'model/gltf-binary', kind: 'model3d', size: 180, relativePath: 'outputs/models/scene.glb' },
  { artifactId: ART.huge, name: '超大视频.mp4', mimeType: 'video/mp4', kind: 'video', size: 65 * 1024 * 1024, relativePath: 'outputs/media/huge.mp4' },
];

const PRIMARY = ART.markdown;

function artifactPayload(spec: ArtifactSpec) {
  return {
    artifactId: spec.artifactId,
    reference: `artifact:${spec.artifactId}`,
    name: spec.name,
    artifactType: 'file',
    mimeType: spec.mimeType,
    size: spec.size,
    visibility: 'VISIBLE',
    accessState: 'AVAILABLE',
    previewSupported: true,
    downloadSupported: true,
    preview: { kind: spec.kind, schemaVersion: 'v1' },
    sourceToolInvocationId: 't134-tool-write',
    sourceStage: 'workspace_write',
    view: {
      schemaVersion: 'v1',
      artifactId: spec.artifactId,
      reference: `artifact:${spec.artifactId}`,
      name: spec.name,
      artifactType: 'file',
      mimeType: spec.mimeType,
      size: spec.size,
      visibility: 'VISIBLE',
      primary: Boolean(spec.primary),
      relativePath: spec.relativePath,
      access: { state: 'AVAILABLE', missingReason: null, missingMessage: null },
      preview: { kind: spec.kind, schemaVersion: 'v1', ...(spec.params ? { params: spec.params } : {}) },
      capabilities: { preview: true, download: true },
      provenance: {
        sourceType: 'workspace_write', sourceName: 'workspace_write',
        toolInvocationId: 't134-tool-write', toolCallId: 't134-call-write', stepNo: 1, stage: 'workspace_write',
      },
    },
  };
}

function event(sequence: number, eventType: string, payload: Record<string, unknown>) {
  return {
    schemaVersion: 'v1',
    eventId: `${RUN_ID}-event-${sequence}`,
    sequence,
    eventType,
    occurredAt: OCCURRED_AT,
    sessionId: SESSION_ID,
    runId: RUN_ID,
    requestId: `${RUN_ID}-request`,
    agentId: AGENT_ID,
    payload,
  };
}

function runEvents() {
  const events: ReturnType<typeof event>[] = [
    event(1, 'RUN_STARTED', { status: 'RUNNING', task: '整理本会话产物并预览。' }),
  ];
  ARTIFACTS.forEach((spec, index) => events.push(event(index + 2, 'ARTIFACT_CREATED', artifactPayload(spec))));
  events.push(event(ARTIFACTS.length + 2, 'RUN_COMPLETED', {
    status: 'COMPLETED', summary: '产物已整理。', primaryArtifactId: PRIMARY,
    artifactIds: ARTIFACTS.map((spec) => spec.artifactId),
  }));
  return events;
}

const RUN = {
  runId: RUN_ID, sessionId: SESSION_ID, requestId: `${RUN_ID}-request`, agentId: AGENT_ID,
  task: '整理本会话产物并预览。', status: 'COMPLETED', startedAt: OCCURRED_AT, finishedAt: OCCURRED_AT,
  historical: true, summary: '产物已整理。', events: runEvents(),
};

const SVG_TEXT = '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"><rect x="0" y="0" width="160" height="80" fill="#eef3f7"/><circle cx="40" cy="40" r="24" fill="#2f5d8a"/><text x="76" y="46" font-size="14" fill="#171717">T-134</text></svg>';
const JSON_TEXT = JSON.stringify({ name: '季度指标', metrics: [{ key: 'revenue', value: 128 }, { key: 'growth', value: 0.42 }], ok: true }, null, 2);
const CODE_TEXT = [
  '// T-134 代码产物',
  'const answer: number = 42;',
  'export function summarize(items: string[]): string {',
  '  return items.join(" + ");',
  '}',
].join('\n');

function wavBytes(): Buffer {
  const sampleRate = 8000;
  const seconds = 1;
  const samples = sampleRate * seconds;
  const buffer = Buffer.alloc(44 + samples);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples, 40);
  for (let index = 0; index < samples; index += 1) {
    buffer[44 + index] = 128 + Math.round(Math.sin((index / sampleRate) * Math.PI * 2 * 440) * 40);
  }
  return buffer;
}

/** 最小三角形 GLB：有实际几何体，避免“预览成功但画面空白”的假证据。 */
function glbBytes(): Buffer {
  const positions = Buffer.alloc(36);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, index) => positions.writeFloatLE(value, index * 4));
  const json = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{
      bufferView: 0, componentType: 5126, count: 3, type: 'VEC3',
      min: [0, 0, 0], max: [1, 1, 0],
    }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.length, target: 34962 }],
    buffers: [{ byteLength: positions.length }],
  });
  const jsonChunk = Buffer.alloc(Math.ceil(Buffer.byteLength(json) / 4) * 4, 0x20);
  jsonChunk.write(json, 0, 'utf8');
  const binChunk = Buffer.alloc(Math.ceil(positions.length / 4) * 4);
  positions.copy(binChunk);
  const total = 12 + (8 + jsonChunk.length) + (8 + binChunk.length);
  const header = Buffer.alloc(12);
  header.write('glTF', 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(total, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
}

export interface T134State {
  previewRequests: Record<string, number>;
}

export function installT134Contract(page: Page): T134State {
  const state: T134State = { previewRequests: {} };
  const cors = (route: Route) => {
    const origin = route.request().headers().origin ?? 'http://127.0.0.1:5173';
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,Accept',
      'Access-Control-Expose-Headers': 'X-Run-Id, X-Request-Id',
    };
  };

  void page.route(`${API_ORIGIN}/api/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const headers = cors(route);
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const envelope = (data: unknown, status = 200) => route.fulfill({
      status, contentType: 'application/json', headers, body: JSON.stringify({ code: '0000', data }),
    });

    if (path === '/api/auth/refresh' && method === 'POST') {
      return envelope({
        accessToken: 't134-token', expiresIn: 3600,
        account: { userId: 't134-user', loginName: 't134', nickname: 'T134', role: 'USER' },
      });
    }
    if (path.endsWith('/runtime-events/agents')) {
      return envelope([{ agentId: AGENT_ID, displayName: '研究分析 Agent', available: true }]);
    }
    if (path.endsWith('/runtime-events/sessions') && method === 'GET') {
      return envelope([{ sessionId: SESSION_ID, title: 'T-134 产物工作区', updatedAt: OCCURRED_AT, runCount: 1 }]);
    }
    if (/\/runtime-events\/sessions\/[^/]+$/.test(path) && method === 'GET') {
      return envelope({
        session: { sessionId: SESSION_ID, title: 'T-134 产物工作区', updatedAt: OCCURRED_AT, runCount: 1 },
        replays: [RUN], hasMore: false,
      });
    }
    if (/\/runtime-events\/runs\/[^/]+$/.test(path) && method === 'GET') {
      return envelope(RUN);
    }
    if (/\/runtime-events\/sessions\/[^/]+\/desktop-controls$/.test(path)) return envelope([]);
    if (/\/conversation-files\/sessions\/[^/]+\/files$/.test(path) && method === 'GET') return envelope([]);
    if (path.endsWith('/browser/status')) return envelope({ connected: false });
    if (path.endsWith('/agent-browser/status')) return envelope({ exists: false });

    const artifactMatch = path.match(/\/artifacts\/runs\/([^/]+)\/([^/]+)\/(preview|download)$/);
    if (artifactMatch) {
      const artifactId = decodeURIComponent(artifactMatch[2]);
      const action = artifactMatch[3];
      if (action === 'preview') state.previewRequests[artifactId] = (state.previewRequests[artifactId] ?? 0) + 1;
      switch (artifactId) {
        case ART.svg: return route.fulfill({ status: 200, contentType: 'image/svg+xml; charset=utf-8', headers, body: SVG_TEXT });
        case ART.json: return route.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', headers, body: JSON_TEXT });
        case ART.code: return route.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', headers, body: CODE_TEXT });
        case ART.markdown: return route.fulfill({ status: 200, contentType: 'text/markdown; charset=utf-8', headers, body: '# 研究报告\n\n本会话产物已按类型归档。' });
        case ART.audio: return route.fulfill({ status: 200, contentType: 'audio/wav', headers, body: wavBytes() });
        case ART.model3d: return route.fulfill({ status: 200, contentType: 'model/gltf-binary', headers, body: glbBytes() });
        case ART.video: return route.fulfill({ status: 200, contentType: 'video/mp4', headers, body: Buffer.from('not-a-real-video') });
        case ART.huge: return route.fulfill({ status: 200, contentType: 'video/mp4', headers, body: Buffer.from('should-not-load') });
        default: return route.fulfill({ status: 404, contentType: 'application/json', headers, body: JSON.stringify({ code: 'NOT_FOUND' }) });
      }
    }
    return route.fulfill({ status: 404, headers, body: '' });
  });

  return state;
}
