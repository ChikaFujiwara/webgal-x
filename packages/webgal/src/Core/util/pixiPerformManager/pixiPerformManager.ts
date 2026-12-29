import type { Container } from 'pixi.js';
import { logger } from '../logger';

export interface ILayerResult {
  container: Container;
  tickerKey: string;
}

export type ILayerGenerator = () => ILayerResult;

/**
 * 特效执行返回的结果
 */
export interface IResult {
  fg?: ILayerResult;
  bg?: ILayerResult;
  cleanup?: () => void;
}

/**
 * 特效定义对象
 */
export interface IPerformDefinition {
  fg?: ILayerGenerator;
  bg?: ILayerGenerator;
  custom?: () => IResult;
}

type IName = string | (() => string);

type IPerformCallback = () => IResult;
type IPrefixPerformCallback = (name: string) => IResult;

const performs = new Map<string, IPerformCallback>();
const prefixPerforms = new Map<string, IPrefixPerformCallback>();

/**
 * 获取名称, 可能报空
 * @param name 名称或者返回名称的函数
 * @returns {string}
 */
function getName(name: IName): string | null {
  if (!name) return null;
  if (typeof name === 'string') return name;
  return name();
}

/**
 * 获取名称, 不会报空
 * @param name 名称或者返回名称的函数
 * @returns {string}
 */
function getKey(name: IName): string {
  const key = getName(name);
  if (!key) {
    logger.error('Get name of perform failed. There no name of the perform.');
    return '';
  }
  return key;
}

/**
 * 注册特效, 注意, 同名会注销旧特效
 * @param name 特效名
 * @param callback 调用特效的函数
 */
export function registerPerform(name: IName, definition: IPerformDefinition): void {
  const effectKey = getKey(name);
  if (!effectKey) {
    throw new Error('Cannot register a perform without a valid name.');
  }

  const { fg: fgGenerator, bg: bgGenerator, custom: customGenerator } = definition;

  if (typeof fgGenerator !== 'undefined' && typeof fgGenerator !== 'function') {
    throw new Error(`"fg" property for perform "${effectKey}" must be a function or undefined.`);
  }
  if (typeof bgGenerator !== 'undefined' && typeof bgGenerator !== 'function') {
    throw new Error(`"bg" property for perform "${effectKey}" must be a function or undefined.`);
  }
  if (typeof customGenerator !== 'undefined' && typeof customGenerator !== 'function') {
    throw new Error(`"custom" property for perform "${effectKey}" must be a function or undefined.`);
  }

  if (!fgGenerator && !bgGenerator && !customGenerator) {
    throw new Error(
      `Perform definition for "${effectKey}" must have at least an 'fg', 'bg', or 'custom' generator function.`,
    );
  }

  const internalCallback: IPerformCallback = (): IResult => {
    if (customGenerator) {
      return customGenerator();
    }
    let fgResult: ILayerResult | undefined;
    let bgResult: ILayerResult | undefined;

    if (fgGenerator) {
      fgResult = fgGenerator();
      if (!fgResult || typeof fgResult.container === 'undefined' || typeof fgResult.tickerKey === 'undefined') {
        logger.error(`The 'fg' generator for perform "${effectKey}" did not return a valid ILayerResult.`);
        throw new Error(`Invalid result from 'fg' generator for perform "${effectKey}".`);
      }
    }

    if (bgGenerator) {
      bgResult = bgGenerator();
      if (!bgResult || typeof bgResult.container === 'undefined' || typeof bgResult.tickerKey === 'undefined') {
        logger.error(`The 'bg' generator for perform "${effectKey}" did not return a valid ILayerResult.`);
        throw new Error(`Invalid result from 'bg' generator for perform "${effectKey}".`);
      }
    }

    const resultPayload: IResult = {};
    if (fgResult) {
      resultPayload.fg = fgResult;
    }
    if (bgResult) {
      resultPayload.bg = bgResult;
    }

    return resultPayload;
  };

  performs.set(effectKey, internalCallback);
}

/**
 * 注册前缀匹配特效（如 fx:<name>）
 */
export function registerPrefixPerform(prefix: string, callback: IPrefixPerformCallback): void {
  if (!prefix) {
    throw new Error('Cannot register a prefix perform without a valid prefix.');
  }
  prefixPerforms.set(prefix, callback);
}

/**
 * 调用特效
 * @param name 特效名
 * @returns {IResult}
 */
export function call(name: IName): IResult {
  const key = getKey(name);
  const callback = performs.get(key);
  if (callback && typeof callback === 'function') {
    return callback();
  }

  for (const [prefix, prefixCallback] of prefixPerforms.entries()) {
    if (key.startsWith(prefix)) {
      return prefixCallback(key);
    }
  }

  const nameStr = typeof name === 'function' ? key : name;
  const errorMsg = `Can't call the perform named "${nameStr}". It might not be registered or was unregistered.`;
  logger.error(errorMsg);
  throw new Error(
    `Perform "${nameStr}" does not have a valid callback. Available performs: ${getPerforms().join(', ')}`,
  );
}

/**
 * 注销特效
 * @param name 特效名
 */
export function unregisterPerform(name: IName) {
  performs.delete(getKey(name));
}

/**
 * 获取全部可调用的特效特效名
 */
export function getPerforms(): string[] {
  return [...performs.keys()];
}

import('./initRegister');
