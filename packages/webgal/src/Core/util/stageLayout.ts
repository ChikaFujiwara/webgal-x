import { SCREEN_CONSTANTS } from '@/Core/util/constants';

export type StagePillarboxMode = 'blur' | 'black' | 'none';
export type PortraitLayoutMode = 'auto' | 'off';

export interface IStageLayoutConfig {
  stageWidth: number;
  stageHeight: number;
  pillarbox: StagePillarboxMode;
  portraitLayout: PortraitLayoutMode;
}

export const DEFAULT_STAGE_LAYOUT_CONFIG: IStageLayoutConfig = {
  stageWidth: SCREEN_CONSTANTS.width,
  stageHeight: SCREEN_CONSTANTS.height,
  pillarbox: 'blur',
  portraitLayout: 'auto',
};

const MIN_STAGE_EDGE = 64;
const MAX_STAGE_EDGE = 8192;

/**
 * 解析 `Stage_resolution` 配置字符串（例如 `"800x600"`、`"1280*720"`、`"1920 x 1080"`）。
 */
export function parseStageResolution(raw: unknown): { width: number; height: number } | null {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d+)\s*[xX×*]\s*(\d+)$/);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width < MIN_STAGE_EDGE || width > MAX_STAGE_EDGE || height < MIN_STAGE_EDGE || height > MAX_STAGE_EDGE) {
    return null;
  }
  return { width: Math.round(width), height: Math.round(height) };
}

export function parsePillarboxMode(raw: unknown): StagePillarboxMode {
  if (typeof raw === 'string') {
    const val = raw.trim().toLowerCase();
    if (val === 'blur' || val === 'black' || val === 'none') {
      return val;
    }
  }
  return DEFAULT_STAGE_LAYOUT_CONFIG.pillarbox;
}

export function parsePortraitLayoutMode(raw: unknown): PortraitLayoutMode {
  if (typeof raw === 'string') {
    const val = raw.trim().toLowerCase();
    if (val === 'auto' || val === 'off') {
      return val;
    }
  }
  return DEFAULT_STAGE_LAYOUT_CONFIG.portraitLayout;
}

export function getStageLayoutConfig(): IStageLayoutConfig {
  const existing = window.__WEBGAL_STAGE_CONFIG__;
  if (!existing) {
    return { ...DEFAULT_STAGE_LAYOUT_CONFIG };
  }
  return {
    stageWidth: existing.stageWidth || DEFAULT_STAGE_LAYOUT_CONFIG.stageWidth,
    stageHeight: existing.stageHeight || DEFAULT_STAGE_LAYOUT_CONFIG.stageHeight,
    pillarbox: parsePillarboxMode(existing.pillarbox),
    portraitLayout: parsePortraitLayoutMode(existing.portraitLayout),
  };
}

export function setStageLayoutConfig(patch: Partial<IStageLayoutConfig>): IStageLayoutConfig {
  const prev = getStageLayoutConfig();
  const next: IStageLayoutConfig = {
    stageWidth: patch.stageWidth ?? prev.stageWidth,
    stageHeight: patch.stageHeight ?? prev.stageHeight,
    pillarbox: patch.pillarbox ?? prev.pillarbox,
    portraitLayout: patch.portraitLayout ?? prev.portraitLayout,
  };
  window.__WEBGAL_STAGE_CONFIG__ = next;
  document.dispatchEvent(new Event('webgal-layout-change'));
  return next;
}
