import localforage from 'localforage';
import { WebGAL } from '@/Core/WebGAL';
import { webgalStore } from '@/store/store';
import { IUserData, ISaveData } from '@/store/userDataInterface';
import { ISavesData, saveActions } from '@/store/savesReducer';
import { getStorageAsync } from '@/Core/controller/storage/storageController';
import {
  dumpFastSaveToStorage,
  dumpSavesToStorage,
  getFastSaveFromStorage,
  getSavesFromStorage,
} from '@/Core/controller/storage/savesController';

import {
  applyGameImportData,
  collectGameExportData,
  type IExportGameData,
} from '@/Core/controller/storage/exportImport';

export { applyGameImportData, collectGameExportData, type IExportGameData };

export interface ICloudSyncConfig {
  endpoint: string;
  token: string;
  gameKey: string;
  profile: string;
}

export interface ICloudSaveMeta {
  gameKey?: string;
  gameName?: string;
  profile?: string;
  updatedAt?: string;
  device?: string;
  slotCount?: number;
  hasQuickSave?: boolean;
  latestSaveTime?: string;
  latestScene?: string;
  latestText?: string;
  sourceGameKey?: string;
  rawBytes?: number;
}

const GLOBAL_CFG_KEY = 'wg_cloud_sync_global_v2';
const GAME_CFG_PREFIX = 'wg_cloud_sync_game_v2:';

// 云同步服务地址与访问口令不内置到仓库：本机自用构建可在 packages/webgal/.env.local
// 中通过 VITE_CLOUD_SYNC_ENDPOINT / VITE_CLOUD_SYNC_TOKEN 注入，也可在 game/config.txt
// 中通过 Cloud_sync_endpoint / Cloud_sync_token 配置，或在选项页「云同步设置」中填写。
export const DEFAULT_CLOUD_SYNC_GLOBAL_CFG = {
  endpoint: '',
  token: '',
};

export function configureDefaultCloudSync(cfg?: { endpoint?: string; token?: string }): void {
  if (!cfg) return;
  if (typeof cfg.endpoint === 'string') {
    DEFAULT_CLOUD_SYNC_GLOBAL_CFG.endpoint = cfg.endpoint.trim().replace(/\/+$/, '');
  }
  if (typeof cfg.token === 'string') {
    DEFAULT_CLOUD_SYNC_GLOBAL_CFG.token = cfg.token.trim();
  }
}

function assertCloudCfg(endpoint: string, token: string): void {
  if (!endpoint || !token) {
    throw new Error('未配置云同步地址或访问口令，请在「云同步设置」中填写');
  }
}

function getConfigDefaults() {
  const gv = webgalStore.getState().userData.globalGameVar;
  const endpoint =
    typeof gv.Cloud_sync_endpoint === 'string' && gv.Cloud_sync_endpoint.trim()
      ? gv.Cloud_sync_endpoint.trim().replace(/\/+$/, '')
      : DEFAULT_CLOUD_SYNC_GLOBAL_CFG.endpoint;
  const token =
    typeof gv.Cloud_sync_token === 'string' && gv.Cloud_sync_token.trim()
      ? gv.Cloud_sync_token.trim()
      : DEFAULT_CLOUD_SYNC_GLOBAL_CFG.token;
  const profile =
    typeof gv.Cloud_sync_profile === 'string' && gv.Cloud_sync_profile.trim()
      ? gv.Cloud_sync_profile.trim()
      : 'default';
  return { endpoint, token, profile };
}

export function detectAutoGameInfo(): { gameKey: string; gameName: string } {
  const state = webgalStore.getState();
  const gv = state.userData.globalGameVar;
  const cfgInit = state.userData.gameConfigInit;
  let gameKey =
    WebGAL.gameKey ||
    (typeof cfgInit?.Game_key === 'string' ? cfgInit.Game_key : '') ||
    (typeof gv?.Game_key === 'string' ? gv.Game_key : '');

  if (!gameKey) {
    const pathSlug = (location.pathname || '').replace(/[^a-zA-Z0-9_\u4e00-\u9fa5]+/g, '_').replace(/^_+|_+$/g, '');
    gameKey = pathSlug || document.title || 'webgal_default';
  }
  const gameName =
    WebGAL.gameName ||
    (typeof cfgInit?.Game_name === 'string' ? cfgInit.Game_name : '') ||
    (typeof gv?.Game_name === 'string' ? gv.Game_name : '') ||
    (document.title && document.title !== 'WebGAL' ? document.title : gameKey);

  return { gameKey, gameName };
}

export function loadEffectiveCloudCfg(autoGameKey: string): ICloudSyncConfig {
  const defaults = getConfigDefaults();
  const globalCfg = { endpoint: defaults.endpoint, token: defaults.token };
  const gameCfg = { gameKey: autoGameKey, profile: defaults.profile };

  try {
    const gRaw = localStorage.getItem(GLOBAL_CFG_KEY);
    if (gRaw) {
      const g = JSON.parse(gRaw);
      if (g.endpoint) globalCfg.endpoint = String(g.endpoint).trim().replace(/\/+$/, '');
      if (g.token) globalCfg.token = String(g.token).trim();
    }
  } catch {
    // ignore invalid local config
  }

  try {
    const pRaw = localStorage.getItem(GAME_CFG_PREFIX + autoGameKey);
    if (pRaw) {
      const p = JSON.parse(pRaw);
      if (p.gameKey) gameCfg.gameKey = String(p.gameKey).trim() || autoGameKey;
      if (p.profile) gameCfg.profile = String(p.profile).trim() || defaults.profile;
    }
  } catch {
    // ignore invalid local profile
  }

  return {
    endpoint: globalCfg.endpoint,
    token: globalCfg.token,
    gameKey: gameCfg.gameKey,
    profile: gameCfg.profile,
  };
}

export function saveEffectiveCloudCfg(autoGameKey: string, next: Partial<ICloudSyncConfig>): ICloudSyncConfig {
  const defaults = getConfigDefaults();
  const endpoint = (next.endpoint || defaults.endpoint).trim().replace(/\/+$/, '');
  const token = (next.token || defaults.token).trim();
  const gameKey = (next.gameKey || autoGameKey).trim() || autoGameKey;
  const profile = (next.profile || defaults.profile).trim() || defaults.profile;

  try {
    localStorage.setItem(GLOBAL_CFG_KEY, JSON.stringify({ endpoint, token }));
    localStorage.setItem(GAME_CFG_PREFIX + autoGameKey, JSON.stringify({ gameKey, profile }));
  } catch {
    // ignore storage quota errors
  }
  return { endpoint, token, gameKey, profile };
}

export function resetEffectiveCloudCfg(autoGameKey: string): ICloudSyncConfig {
  try {
    localStorage.removeItem(GLOBAL_CFG_KEY);
    localStorage.removeItem(GAME_CFG_PREFIX + autoGameKey);
  } catch {
    // ignore
  }
  return loadEffectiveCloudCfg(autoGameKey);
}

function getDeviceLabel(): string {
  if ((window as any).AndroidBridge || location.hostname === 'appassets.androidplatform.net') {
    return 'Android';
  }
  if (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || '')) {
    return '移动网页';
  }
  return 'PC网页';
}

function parseSaveTimeScore(str: string): number {
  if (!str) return 0;
  const m1 = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{1,2}):(\d{1,2})/);
  if (m1) return Date.UTC(+m1[3], +m1[2] - 1, +m1[1], +m1[4], +m1[5], +m1[6]);
  const m2 = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s+(\d{1,2}):(\d{1,2}):(\d{1,2})/);
  if (m2) return Date.UTC(+m2[1], +m2[2] - 1, +m2[3], +m2[4], +m2[5], +m2[6]);
  const t = Date.parse(str);
  return Number.isNaN(t) ? 0 : t;
}

export function summarizeSaves(jsonText: string, fallbackGameName: string): ICloudSaveMeta {
  const obj = JSON.parse(jsonText) as IExportGameData;
  if (!obj || typeof obj !== 'object' || !obj.userData || !obj.saves) {
    throw new Error('存档数据格式无效');
  }
  const list = Array.isArray(obj.saves.saveData) ? obj.saves.saveData : [];
  const validSlots = list.filter(Boolean);
  const quick = obj.saves.quickSaveData || null;
  const candidates = [...validSlots];
  if (quick) candidates.push(quick);

  let latest: ISaveData | null = null;
  let bestScore = -1;
  for (const item of candidates) {
    const score = parseSaveTimeScore(item.saveTime || '');
    if (score >= bestScore) {
      bestScore = score;
      latest = item;
    }
  }

  const latestScene = (latest?.sceneData?.sceneName || '').replace(/\.txt$/i, '');
  const rawText = (latest?.nowStageState?.showText || '').replace(/\s+/g, ' ').trim();
  const latestText = rawText.length > 22 ? `${rawText.slice(0, 22)}…` : rawText;
  const saveGameKey = String(obj.userData?.gameConfigInit?.Game_key || obj.userData?.globalGameVar?.Game_key || '');
  const saveGameName = String(
    obj.userData?.gameConfigInit?.Game_name || obj.userData?.globalGameVar?.Game_name || fallbackGameName || '',
  );

  return {
    rawBytes: new TextEncoder().encode(jsonText).byteLength,
    gameName: saveGameName,
    sourceGameKey: saveGameKey,
    slotCount: validSlots.length,
    hasQuickSave: Boolean(quick),
    latestSaveTime: latest?.saveTime || '',
    latestScene,
    latestText,
    device: getDeviceLabel(),
  };
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function maybeGzipCompress(jsonText: string): Promise<{ body: ArrayBuffer; encoding: string }> {
  const rawBytes = new TextEncoder().encode(jsonText);
  if (typeof (globalThis as any).CompressionStream === 'function') {
    const CS = (globalThis as any).CompressionStream;
    const cs = new CS('gzip');
    const stream = (new Blob([rawBytes]).stream() as any).pipeThrough(cs);
    const buf = await new Response(stream).arrayBuffer();
    return { body: buf, encoding: 'gzip' };
  }
  return { body: rawBytes.buffer, encoding: 'identity' };
}

async function maybeGzipDecompress(buf: ArrayBuffer, encoding: string): Promise<string> {
  if (encoding === 'gzip' && typeof (globalThis as any).DecompressionStream === 'function') {
    const DS = (globalThis as any).DecompressionStream;
    const ds = new DS('gzip');
    const stream = (new Blob([buf]).stream() as any).pipeThrough(ds);
    const out = await new Response(stream).arrayBuffer();
    return new TextDecoder('utf-8').decode(out);
  }
  return new TextDecoder('utf-8').decode(buf);
}

export function formatCloudTime(iso?: string): string {
  if (!iso) return '未知时间';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '未知时间';
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}:${String(dt.getSeconds()).padStart(2, '0')}`;
}

export function formatCloudMetaLine(meta: ICloudSaveMeta | null, gameKey: string, profile: string): string {
  if (!meta) {
    return `云端 [${gameKey} / ${profile}]：暂无云端存档，点击「上传至云端」即可备份当前进度`;
  }
  const label = meta.gameName
    ? `${meta.gameName} · ${meta.profile || profile}`
    : `${meta.gameKey || gameKey} / ${meta.profile || profile}`;
  const parts = [`云端 [${label}]：${formatCloudTime(meta.updatedAt)} 同步`];
  if (meta.device) parts.push(`来自 ${meta.device}`);
  if (meta.slotCount != null) {
    parts.push(`${meta.slotCount} 个存档${meta.hasQuickSave ? '+快存' : ''}`);
  }
  if (meta.latestScene || meta.latestText) {
    parts.push(`最新：${meta.latestScene || ''}${meta.latestText ? ` ${meta.latestText}` : ''}`);
  }
  return parts.join(' · ');
}

export async function fetchCloudMeta(cfg: ICloudSyncConfig): Promise<{ exists: boolean; meta: ICloudSaveMeta | null }> {
  assertCloudCfg(cfg.endpoint, cfg.token);
  const url = `${cfg.endpoint}/api/saves/${encodeURIComponent(cfg.gameKey)}/${encodeURIComponent(cfg.profile)}/meta`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${cfg.token}` },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return { exists: Boolean(data.exists), meta: data.exists ? data.meta : null };
}

export async function uploadCloudSaves(
  cfg: ICloudSyncConfig,
  fallbackGameName: string,
): Promise<{ meta: ICloudSaveMeta; compressedKb: string }> {
  assertCloudCfg(cfg.endpoint, cfg.token);
  const exportObj = await collectGameExportData();
  const jsonText = JSON.stringify(exportObj);
  const summary = summarizeSaves(jsonText, fallbackGameName);
  const { body, encoding } = await maybeGzipCompress(jsonText);
  const compressedKb = (body.byteLength / 1024).toFixed(1);

  const url = `${cfg.endpoint}/api/saves/${encodeURIComponent(cfg.gameKey)}/${encodeURIComponent(cfg.profile)}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/octet-stream',
      'X-Content-Encoding': encoding,
      'X-Sync-Meta': encodeBase64Utf8(JSON.stringify(summary)),
    },
    body,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `上传失败 (HTTP ${res.status})`);
  }
  return { meta: data.meta, compressedKb };
}

export async function downloadCloudSaves(
  cfg: ICloudSyncConfig,
  fallbackGameName: string,
): Promise<{ saveData: IExportGameData; summary: ICloudSaveMeta; meta: ICloudSaveMeta | null }> {
  assertCloudCfg(cfg.endpoint, cfg.token);
  const canGunzip = typeof (globalThis as any).DecompressionStream === 'function';
  const query = canGunzip ? '?encoding=gzip' : '';
  const url = `${cfg.endpoint}/api/saves/${encodeURIComponent(cfg.gameKey)}/${encodeURIComponent(cfg.profile)}${query}`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${cfg.token}` },
  });
  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    throw new Error(errData?.error || `下载失败 (HTTP ${res.status})`);
  }
  const encoding = (res.headers.get('X-Content-Encoding') || 'identity').toLowerCase();
  let meta: ICloudSaveMeta | null = null;
  const metaHeader = res.headers.get('X-Sync-Meta');
  if (metaHeader) {
    try {
      meta = JSON.parse(decodeBase64Utf8(metaHeader));
    } catch {
      meta = null;
    }
  }
  const buf = await res.arrayBuffer();
  const jsonText = await maybeGzipDecompress(buf, encoding);
  const summary = summarizeSaves(jsonText, fallbackGameName);
  const saveData = JSON.parse(jsonText) as IExportGameData;
  return { saveData, summary, meta };
}

export async function listCloudGames(endpoint: string, token: string): Promise<ICloudSaveMeta[]> {
  assertCloudCfg(endpoint.trim(), token.trim());
  const res = await fetch(`${endpoint.trim().replace(/\/+$/, '')}/api/games`, {
    headers: { Authorization: `Bearer ${token.trim()}` },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  const games: ICloudSaveMeta[] = Array.isArray(data.games) ? data.games : [];
  games.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return games;
}
