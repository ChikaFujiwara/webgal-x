import { ISentence } from '@/Core/controller/scene/sceneInterface';
import { createNonePerform, IPerform } from '@/Core/Modules/perform/performInterface';
import { webgalStore } from '@/store/store';
import { logger } from '@/Core/util/logger';
import { evaluateExpression } from '@/Core/util/expressionEvaluator';
import { setScriptManagedGlobalVar } from '@/store/userDataReducer';
import { ISetGameVar } from '@/Core/Modules/stage/stageInterface';
import { dumpToStorageFast } from '@/Core/controller/storage/storageController';
import get from 'lodash/get';
import { getBooleanArgByKey } from '../util/getSentenceArg';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { WebGAL } from '@/Core/WebGAL';

/**
 * 变量的作用域，与 5 层查找链一一对应。
 * `const` 在构建期折叠；`local` 是当前调用帧局部变量；`temp` 跨语句可见但不进入存档/Backlog。
 */
export type VarScope = 'local' | 'temp' | 'stage' | 'global';

interface ISetGameVarFromExpressionPayload {
  key: string;
  value: string;
  scope?: VarScope;
  persistGlobal?: boolean;
}

/**
 * 写入游戏变量。setVar 与场景返回值共用这一条写入路径。
 */
export const setGameVar = (payload: ISetGameVar, scope: VarScope = 'stage') => {
  if (scope === 'global') {
    webgalStore.dispatch(setScriptManagedGlobalVar(payload));
  } else if (scope === 'local') {
    WebGAL.sceneManager.sceneData.currentLocals[payload.key] = payload.value;
  } else if (scope === 'temp') {
    WebGAL.vm.setTempVar(payload.key, payload.value);
  } else {
    stageStateManager.setStageVar(payload);
  }
};

/**
 * 从参数解析写入作用域。优先级：-global > -temp > -local > stage。
 */
const resolveVarScope = (sentence: ISentence): VarScope => {
  const isGlobal = getBooleanArgByKey(sentence, 'global') ?? false;
  const isTemp = getBooleanArgByKey(sentence, 'temp') ?? false;
  const isLocal = getBooleanArgByKey(sentence, 'local') ?? false;
  if (isGlobal) {
    if (isLocal) {
      logger.warn('setVar 同时使用了 -global 和 -local，按 -global 处理', sentence.content);
    }
    return 'global';
  }
  if (isTemp) return 'temp';
  return isLocal ? 'local' : 'stage';
};

/**
 * 设置变量表达式。
 */
export const setGameVarFromExpression = ({
  key,
  value,
  scope = 'stage',
  persistGlobal = true,
}: ISetGameVarFromExpressionPayload) => {
  const normalizedKey = key.trim();
  if (!normalizedKey) {
    return;
  }
  setGameVar({ key: normalizedKey, value: resolveSetVarValue(value) }, scope);
  if (scope === 'global') {
    logger.debug('设置全局变量：', {
      key: normalizedKey,
      value: webgalStore.getState().userData.globalGameVar[normalizedKey],
    });
    if (persistGlobal) {
      dumpToStorageFast();
    }
  } else if (scope === 'local') {
    logger.debug('设置局部变量：', {
      key: normalizedKey,
      value: WebGAL.sceneManager.sceneData.currentLocals[normalizedKey],
    });
  } else {
    logger.debug('设置变量：', {
      key: normalizedKey,
      value: stageStateManager.getCalculationStageState().GameVar[normalizedKey],
    });
  }
};

/**
 * 设置变量
 * @param sentence
 */
export const setVar = (sentence: ISentence): IPerform => {
  const scope = resolveVarScope(sentence);
  const eqIdx = sentence.content.indexOf('=');
  if (eqIdx > 0) {
    const key = sentence.content.slice(0, eqIdx).trim();
    const valExp = sentence.content.slice(eqIdx + 1).trim();
    setGameVarFromExpression({ key, value: valExp, scope });
  }
  return createNonePerform();
};

type BaseVal = string | number | boolean | undefined;

const hasOwn = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

export function resolveSetVarValue(valExp: string): any {
  const trimmed = valExp.trim();
  if (trimmed.length === 0) {
    return '';
  }
  if (/^(true|false)$/.test(trimmed)) {
    return trimmed === 'true';
  }
  if (!isNaN(Number(trimmed))) {
    return Number(trimmed);
  }
  // Single bare identifier (keeps `setVar:name=Alice;` working)
  if (/^[a-zA-Z_$][a-zA-Z0-9_$.]*$/.test(trimmed)) {
    const val = getValueFromState(trimmed);
    return val !== undefined ? val : trimmed;
  }
  // Bare string without quotes or expression operators (e.g. bg01.webp or 中文文本)
  if (
    !trimmed.startsWith("'") &&
    !trimmed.startsWith('"') &&
    !trimmed.startsWith('[') &&
    !/[+\-*\/%?:<>=!&|()]/.test(trimmed)
  ) {
    const val = getValueFromState(trimmed);
    return val !== undefined ? val : trimmed;
  }
  try {
    const result = evaluateExpression(trimmed, getValueFromState, { missingIdentifierAsString: true });
    return result === undefined ? '' : result;
  } catch (e) {
    logger.warn('expression evaluate fallback to literal', { valExp: trimmed, error: e });
    return trimmed;
  }
}

/**
 * 取不到时返回 undefined
 */
export function getValueFromState(key: string) {
  let ret: any;
  const locals = WebGAL.sceneManager.sceneData.currentLocals;
  const stage = stageStateManager.getCalculationStageState();
  const userData = webgalStore.getState().userData;
  const _Merge = { stage, userData }; // 不要直接合并到一起，防止可能的键冲突
  // 5 层查找链：local -> temp -> stage -> global -> pluginSlice（const 已编译期折叠）
  const tempVars = WebGAL.vm.tempVars;
  if (hasOwn(locals, key)) {
    ret = locals[key];
  } else if (hasOwn(tempVars, key)) {
    ret = tempVars[key];
  } else if (hasOwn(stage.GameVar, key)) {
    ret = stage.GameVar[key];
  } else if (hasOwn(userData.globalGameVar, key)) {
    ret = userData.globalGameVar[key];
  } else if (key.startsWith('$')) {
    const propertyKey = key.replace('$', '');
    ret = get(_Merge, propertyKey, undefined) as BaseVal;
  } else {
    const dotIdx = key.indexOf('.');
    if (dotIdx > 0) {
      const slice = WebGAL.pluginHost.getSliceState(key.slice(0, dotIdx));
      if (slice !== undefined) {
        ret = get(slice as object, key.slice(dotIdx + 1), undefined);
      }
    } else {
      const slice = WebGAL.pluginHost.getSliceState(key);
      if (slice !== undefined) {
        ret = slice;
      }
    }
  }
  return ret;
}

/**
 * 取不到时返回 {key}
 */
export function getValueFromStateElseKey(key: string, useKeyNameAsReturn = false, quoteString = false) {
  const valueFromState = getValueFromState(key);
  if (valueFromState === null || valueFromState === undefined) {
    logger.warn('valueFromState result null, key = ' + key);
    if (useKeyNameAsReturn) {
      return key;
    }
    return `{${key}}`;
  }
  // 用 "" 包裹字符串，用于使用 compile 条件判断，处理字符串类型的变量
  if (quoteString && typeof valueFromState === 'string') {
    return `"${valueFromState.replaceAll('"', '\\"')}"`;
  }
  return valueFromState;
}
