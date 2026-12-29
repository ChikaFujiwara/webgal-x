import { restoreScene } from './restoreScene';
import { setGameVar } from '@/Core/gameScripts/setVar';
import { isMacroSceneUrl } from '@/Core/Modules/macro';
import { IScene } from './sceneInterface';
import cloneDeep from 'lodash/cloneDeep';

import { WebGAL } from '@/Core/WebGAL';

/**
 * Attempt to return synchronously when the caller frame is in-memory (a macro or cached scene).
 * Returns `true` if returned synchronously without needing an async fetch.
 */
export const trySyncReturnFromScene = (returnValue: string | boolean | number = ''): boolean => {
  if (WebGAL.sceneManager.lockSceneWrite) {
    return false;
  }
  const stack = WebGAL.sceneManager.sceneData.sceneStack;
  if (stack.length === 0) {
    return false;
  }
  const top = stack[stack.length - 1];
  let cachedScene: IScene | undefined;
  if (isMacroSceneUrl(top.sceneUrl)) {
    cachedScene = WebGAL.macroManager.getMacroSceneByUrl(top.sceneUrl);
  } else {
    cachedScene = WebGAL.sceneManager.getCachedScene(top.sceneUrl);
  }
  if (!cachedScene) {
    return false;
  }

  const entry = WebGAL.sceneManager.popFrame();
  if (!entry) {
    return false;
  }
  if (entry.writeReturnTo) {
    setGameVar({ key: entry.writeReturnTo, value: returnValue });
  }
  WebGAL.sceneManager.sceneData.currentScene = cachedScene;
  WebGAL.sceneManager.sceneData.currentSentenceId = entry.continueLine + 1;
  WebGAL.sceneManager.setActiveReturnDialog(entry.returnDialog ? cloneDeep(entry.returnDialog) : null);
  return true;
};

/**
 * 从被调用的场景返回：弹出调用帧，把返回值写回调用方，再恢复调用方场景。
 * 场景栈为空（顶层场景）或场景正在写入时不做任何事。
 * @param returnValue 返回值，没有 return 语句而自然结束时为空值
 */
export const returnFromScene = (returnValue: string | boolean | number = '') => {
  // 必须在弹栈之前判定，否则 restoreScene 提前返回会丢掉这一帧
  if (WebGAL.sceneManager.lockSceneWrite) {
    return;
  }
  const entry = WebGAL.sceneManager.popFrame();
  if (!entry) {
    return;
  }
  if (entry.writeReturnTo) {
    setGameVar({ key: entry.writeReturnTo, value: returnValue });
  }
  restoreScene(entry);
};
