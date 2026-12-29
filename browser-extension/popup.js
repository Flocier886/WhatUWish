const API_ORIGIN_KEY = 'whatuwish_api_origin';
const originInput = document.getElementById('origin');
const codeInput = document.getElementById('code');
const statusEl = document.getElementById('status');
const statusHint = document.getElementById('statusHint');
const dot = document.getElementById('dot');
const mainView = document.getElementById('mainView');
const settingsView = document.getElementById('settingsView');
const settingsStatus = document.getElementById('settingsStatus');

let apiOrigin = '';

function normalizeApiOrigin(value) {
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      return '';
    }
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.origin}${path}`;
  } catch {
    return '';
  }
}

async function getActiveTabOrigin() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tabUrl = tabs.find((tab) => tab.url)?.url;
  if (!tabUrl) return '';
  try {
    const url = new URL(tabUrl);
    return ['http:', 'https:'].includes(url.protocol) ? url.origin : '';
  } catch {
    return '';
  }
}

async function initializeApiOrigin() {
  const stored = await chrome.storage.local.get([API_ORIGIN_KEY]);
  const configuredOrigin = typeof stored[API_ORIGIN_KEY] === 'string'
    ? normalizeApiOrigin(stored[API_ORIGIN_KEY])
    : '';
  if (configuredOrigin) {
    apiOrigin = configuredOrigin;
  } else {
    apiOrigin = await getActiveTabOrigin();
    if (apiOrigin) await chrome.storage.local.set({ [API_ORIGIN_KEY]: apiOrigin });
  }
  originInput.value = apiOrigin;
}

const apiOriginReady = initializeApiOrigin().catch(() => {
  originInput.value = '';
});

const DEFAULT_HINT = '通过 WhatUWish 服务端 relay 连接。';
const NEEDS_REPAIR_HINT = '配对地址已失效或服务器地址已变更，请重新配对';
const STATUS_POLL_INTERVAL_MS = 1000;
let localMessageUntil = 0;

function setStatusText(text, connected) {
  statusEl.textContent = text;
  dot.classList.toggle('connected', connected);
}

function setConnected(connected) {
  setStatusText(connected ? '已连接' : '未连接', connected);
  statusHint.textContent = DEFAULT_HINT;
  statusHint.classList.remove('error');
}

function showLocalStatus(text) {
  setStatusText(text, false);
  localMessageUntil = Date.now() + 4000;
}

function applyStatus(resp) {
  if (!resp) return;
  const connected = Boolean(resp.connected);
  const needsRepair = Boolean(resp.needsRepair);
  if (Date.now() >= localMessageUntil) {
    if (connected) setStatusText('已连接', true);
    else if (needsRepair) setStatusText('需重新配对', false);
    else setStatusText('未连接', false);
  }
  if (needsRepair) {
    statusHint.textContent = NEEDS_REPAIR_HINT;
    statusHint.classList.add('error');
  } else {
    statusHint.textContent = DEFAULT_HINT;
    statusHint.classList.remove('error');
  }
}

function pollStatus() {
  chrome.runtime.sendMessage({ type: 'getStatus' }, (resp) => {
    if (chrome.runtime.lastError) return;
    applyStatus(resp);
  });
}

pollStatus();
const statusPollTimer = setInterval(pollStatus, STATUS_POLL_INTERVAL_MS);
window.addEventListener('unload', () => clearInterval(statusPollTimer));

document.getElementById('connectBtn').addEventListener('click', async () => {
  await apiOriginReady;
  const origin = apiOrigin;
  const code = codeInput.value.trim();
  if (!origin) {
    showLocalStatus('请先设置网页 API 地址');
    return;
  }
  if (code.length !== 6) {
    showLocalStatus('请填写 6 位配对码');
    return;
  }
  try {
    const res = await fetch(`${origin}/api/agent/browser/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    const responseText = await res.text();
    let json;
    try {
      json = JSON.parse(responseText);
    } catch {
      showLocalStatus(`服务响应不是 JSON（HTTP ${res.status}）`);
      return;
    }
    if (!res.ok) {
      showLocalStatus(json.info || json.msg || `配对请求失败（HTTP ${res.status}）`);
      return;
    }
    const data = json.data || json;
    if (!data || !data.token || !data.relayUrl) {
      showLocalStatus(json.info || json.msg || '配对失败：验证码无效、已过期或 API 地址错误');
      return;
    }
    chrome.runtime.sendMessage({ type: 'pair', token: data.token, relayUrl: data.relayUrl }, (resp) => {
      if (chrome.runtime.lastError) {
        showLocalStatus(chrome.runtime.lastError.message || '扩展后台连接失败');
        return;
      }
      if (!resp || !resp.ok) {
        showLocalStatus((resp && resp.error) || '配对成功但 WSS 连接失败');
        return;
      }
      localMessageUntil = 0;
      setConnected(true);
    });
  } catch (err) {
    showLocalStatus(err instanceof Error ? err.message : '配对失败');
  }
});

document.getElementById('disconnectBtn').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'disconnect' }, () => {
    localMessageUntil = 0;
    setConnected(false);
  });
});

document.getElementById('settingsBtn').addEventListener('click', async () => {
  await apiOriginReady;
  mainView.hidden = true;
  settingsView.hidden = false;
  settingsStatus.textContent = '';
  settingsStatus.className = 'hint';
  originInput.focus();
});

document.getElementById('backBtn').addEventListener('click', () => {
  settingsView.hidden = true;
  mainView.hidden = false;
});

document.getElementById('saveSettingsBtn').addEventListener('click', async () => {
  const normalizedOrigin = normalizeApiOrigin(originInput.value);
  if (!normalizedOrigin) {
    settingsStatus.textContent = '请输入有效的 HTTP 或 HTTPS 地址';
    settingsStatus.className = 'hint error';
    return;
  }

  await chrome.storage.local.set({ [API_ORIGIN_KEY]: normalizedOrigin });
  apiOrigin = normalizedOrigin;
  originInput.value = normalizedOrigin;
  settingsStatus.textContent = '已保存';
  settingsStatus.className = 'hint success';
});
