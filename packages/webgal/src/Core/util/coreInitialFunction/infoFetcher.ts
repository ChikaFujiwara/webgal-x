import { webgalStore } from '@/store/store';
import { setGlobalVar, setUserData } from '@/store/userDataReducer';
import { setEnableAppreciationMode } from '@/store/GUIReducer';
import { WebGAL } from '@/Core/WebGAL';
import { getCompiledManifest } from '@/Core/controller/scene/sceneLoader';
import { parseConfigLightweight, sceneParser } from '@/Core/parser/sceneParser';
import { getStorageAsync, setStorage } from '@/Core/controller/storage/storageController';
import { initKey } from '@/Core/controller/storage/fastSaveLoad';
import { getFastSaveFromStorage, getSavesFromStorage } from '@/Core/controller/storage/savesController';
import { logger } from '@/Core/util/logger';
import {
  DEFAULT_STAGE_LAYOUT_CONFIG,
  parsePillarboxMode,
  parsePortraitLayoutMode,
  parseStageResolution,
  setStageLayoutConfig,
} from '@/Core/util/stageLayout';
import axios from 'axios';
import { IGameVar } from '@/Core/Modules/stage/stageInterface';

/**
 * 获取游戏信息
 * @param url 游戏信息路径
 */
export const infoFetcher = async (url: string): Promise<IGameVar> => {
  const dispatch = webgalStore.dispatch;
  const manifestConfig = getCompiledManifest().gameConfig;
  let gameConfig: Array<{ command: string; args: readonly string[]; options: ReadonlyArray<{ key: string; value: string | number | boolean }> }>;
  if (manifestConfig && manifestConfig.items.length > 0) {
    gameConfig = manifestConfig.items.slice();
  } else {
    const r = await axios.get(url);
    gameConfig = parseConfigLightweight(String(r.data ?? ''));
  }
  logger.info('获取到游戏信息', gameConfig);
  {
    // 先把 key 找到并设置了
    const keyItem = gameConfig.find((e) => e.command === 'Game_key');
    WebGAL.gameKey = (keyItem?.args?.[0] as string) ?? '';
    initKey();
    await getStorageAsync();
    getFastSaveFromStorage();
    getSavesFromStorage(0, 0);
    // 存储 config.txt 中的配置，用于清除所有数据时还原配置
    const gameConfigInit: IGameVar = {};
    // 按照游戏的配置开始设置对应的状态
    gameConfig.forEach((e) => {
      const { command, args } = e;
      if (args.length > 0) {
        if (args.length > 1) {
          gameConfigInit[command] = args.join('|');
          dispatch(
            setGlobalVar({
              key: command,
              value: args.join('|'),
            }),
          );
        } else {
          let res: any = args[0].trim();
          if (/^(true|false)$/g.test(args[0])) {
            res = res === 'true';
          } else if (/^[0-9]+\.?[0-9]+$/g.test(args[0])) {
            res = Number(res);
          }

          gameConfigInit[command] = res;
          dispatch(
            setGlobalVar({
              key: command,
              value: res,
            }),
          );

          if (command === 'Enable_Appreciation') {
            dispatch(setEnableAppreciationMode(res));
          }
        }
      }
    });

    WebGAL.gameConfig = gameConfigInit;
    dispatch(setUserData({ key: 'gameConfigInit', value: gameConfigInit }));

    const parsedResolution = parseStageResolution(gameConfigInit.Stage_resolution);
    const stageCfg = setStageLayoutConfig({
      stageWidth: parsedResolution?.width ?? DEFAULT_STAGE_LAYOUT_CONFIG.stageWidth,
      stageHeight: parsedResolution?.height ?? DEFAULT_STAGE_LAYOUT_CONFIG.stageHeight,
      pillarbox: parsePillarboxMode(gameConfigInit.Stage_pillarbox),
      portraitLayout: parsePortraitLayoutMode(gameConfigInit.Portrait_layout),
    });
    WebGAL.gameplay.pixiStage?.configureStage({
      width: stageCfg.stageWidth,
      height: stageCfg.stageHeight,
      pillarbox: stageCfg.pillarbox,
    });

    WebGAL.events.gameInfoLoaded.emit(gameConfigInit);
    const macroFilesRaw = gameConfigInit.Macro_files;
    const extraMacroFiles =
      typeof macroFilesRaw === 'string'
        ? macroFilesRaw.split('|').map((s) => s.trim()).filter(Boolean)
        : [];
    const macroInitTasks: Promise<unknown>[] = [
      WebGAL.pluginHost.emitGameInfoLoaded(gameConfigInit),
      WebGAL.sceneMetaManager.init(),
    ];
    // Only fetch raw macros.txt at runtime if the optional runtime-parser plugin is installed
    if (WebGAL.pluginHost.getRuntimeParser()) {
      macroInitTasks.push(WebGAL.macroManager.loadGlobalMacroFiles(sceneParser, extraMacroFiles));
    }
    try {
      await Promise.all(macroInitTasks);
    } finally {
      (window as unknown as { renderPromiseResolve?: () => void }).renderPromiseResolve?.();
    }
    setStorage();

    return gameConfigInit;
  }
};
