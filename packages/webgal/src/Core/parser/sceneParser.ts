/**
 * Compatibility façade preserving `SCRIPT_TAG_MAP` / `scriptRegistry` exports
 * WITHOUT statically importing `webgal-parser`.
 * Runtime raw-text parsing delegates to `@webgal/plugin-runtime-parser` if registered.
 */
import { IScene } from '../controller/scene/sceneInterface';
import { logger } from '../util/logger';
import { WebGAL } from '@/Core/WebGAL';
import {
  ADD_NEXT_ARG_LIST,
  getCommandHandlerByName,
  getCommandTypeByName,
  SCRIPT_CONFIG,
  SCRIPT_TAG_MAP,
  scriptRegistry,
  type ScriptFunction,
} from './commandRegistry';

export const sceneParser = (rawScene: string, sceneName: string, sceneUrl: string): IScene => {
  const provider = WebGAL.pluginHost.getRuntimeParser();
  if (!provider) {
    logger.warn(
      `sceneParser('${sceneName}') called in pure AOT mode without @webgal/plugin-runtime-parser plugin installed`,
    );
    return {
      sceneName,
      sceneUrl,
      sentenceList: [],
      assetsList: [],
      subSceneList: [],
    };
  }
  const parsedScene = provider.parseScene(rawScene, sceneName, sceneUrl) as IScene;
  if (sceneUrl && !sceneUrl.startsWith('macro://')) {
    WebGAL.sceneManager.cacheScene(parsedScene);
    WebGAL.macroManager.registerFromScene(parsedScene, false);
  }
  logger.info(`解析场景：${sceneName}，数据为：`, parsedScene);
  return parsedScene;
};

export const WebgalParser = {
  parse(rawScene: string, sceneName: string, sceneUrl: string): IScene {
    return sceneParser(rawScene, sceneName, sceneUrl);
  },
  parseConfig(rawConfig: string) {
    const provider = WebGAL.pluginHost.getRuntimeParser();
    if (provider?.parseConfig) {
      return provider.parseConfig(rawConfig);
    }
    return parseConfigLightweight(rawConfig);
  },
};

export function parseConfigLightweight(configText: string) {
  return configText
    .replaceAll('\r', '')
    .split('\n')
    .map((line) => {
      const noComment = line.split(';')[0] ?? '';
      const colonMatch = /\s*:\s*/.exec(noComment);
      if (!colonMatch) return { command: '', args: [] as string[], options: [] as Array<{ key: string; value: string | number | boolean }> };
      const command = noComment.slice(0, colonMatch.index).trim();
      const rest = noComment.slice(colonMatch.index + colonMatch[0].length);
      const args = rest
        .split('|')
        .map((e) => e.trim())
        .filter((e) => e !== '');
      return { command, args, options: [] as Array<{ key: string; value: string | number | boolean }> };
    })
    .filter((item) => item.command !== '');
}

export {
  ADD_NEXT_ARG_LIST,
  getCommandHandlerByName,
  getCommandTypeByName,
  SCRIPT_CONFIG,
  SCRIPT_TAG_MAP,
  scriptRegistry,
  type ScriptFunction,
};
