/**
 * Zero-parser built-in command registry.
 * Maps WebGAL script command names & commandType IDs to runtime script handlers.
 */
import { commandType } from '../controller/scene/sceneInterface';
import { bgm } from '@/Core/gameScripts/bgm';
import { callSceneScript } from '@/Core/gameScripts/callSceneScript';
import { changeBg } from '@/Core/gameScripts/changeBg';
import { changeFigure } from '@/Core/gameScripts/changeFigure';
import { changeFigureDiff } from '@/Core/gameScripts/changeFigureDiff';
import { character } from '@/Core/gameScripts/character';
import { changeSceneScript } from '@/Core/gameScripts/changeSceneScript';
import { choose } from '@/Core/gameScripts/choose';
import { comment } from '@/Core/gameScripts/comment';
import { filmMode } from '@/Core/gameScripts/filmMode';
import { getUserInput } from '@/Core/gameScripts/getUserInput';
import { intro } from '@/Core/gameScripts/intro';
import { label } from '@/Core/gameScripts/label';
import { miniAvatar } from '@/Core/gameScripts/miniAvatar';
import { pixi } from '@/Core/gameScripts/pixi';
import { playEffect } from '@/Core/gameScripts/playEffect';
import { setAnimation } from '@/Core/gameScripts/setAnimation';
import { setComplexAnimation } from '@/Core/gameScripts/setComplexAnimation';
import { setFilter } from '@/Core/gameScripts/setFilter';
import { setTempAnimation } from '@/Core/gameScripts/setTempAnimation';
import { setTextbox } from '@/Core/gameScripts/setTextbox';
import { setTransform } from '@/Core/gameScripts/setTransform';
import { setTransition } from '@/Core/gameScripts/setTransition';
import { unlockBgm } from '@/Core/gameScripts/unlockBgm';
import { unlockCg } from '@/Core/gameScripts/unlockCg';
import { returnScript } from '@/Core/gameScripts/returnScript';
import { controlFlowNoop } from '@/Core/gameScripts/controlFlowStubs';
import { moveFigure } from '@/Core/gameScripts/moveFigure';
import { beginTrans, trans } from '@/Core/gameScripts/stageTrans';
import { end } from '../gameScripts/end';
import { jumpLabel } from '../gameScripts/jumpLabel';
import { pixiInit } from '../gameScripts/pixi/pixiInit';
import { say } from '../gameScripts/say';
import { setVar } from '../gameScripts/setVar';
import { showVars } from '../gameScripts/showVars';
import { applyStyle } from '@/Core/gameScripts/applyStyle';
import { wait } from '@/Core/gameScripts/wait';
import { defineScripts, IConfigInterface, ScriptConfig, ScriptFunction, scriptRegistry } from './utils';

export const SCRIPT_TAG_MAP = defineScripts({
  say: ScriptConfig(commandType.say, say),
  changeBg: ScriptConfig(commandType.changeBg, changeBg),
  changeFigure: ScriptConfig(commandType.changeFigure, changeFigure),
  changeFigureDiff: ScriptConfig(commandType.changeFigureDiff, changeFigureDiff),
  character: ScriptConfig(commandType.character, character),
  bgm: ScriptConfig(commandType.bgm, bgm, { next: true }),
  pixiPerform: ScriptConfig(commandType.pixi, pixi, { next: true }),
  pixiInit: ScriptConfig(commandType.pixiInit, pixiInit, { next: true }),
  intro: ScriptConfig(commandType.intro, intro),
  miniAvatar: ScriptConfig(commandType.miniAvatar, miniAvatar, { next: true }),
  changeScene: ScriptConfig(commandType.changeScene, changeSceneScript),
  choose: ScriptConfig(commandType.choose, choose),
  end: ScriptConfig(commandType.end, end),
  setComplexAnimation: ScriptConfig(commandType.setComplexAnimation, setComplexAnimation),
  setFilter: ScriptConfig(commandType.setFilter, setFilter),
  label: ScriptConfig(commandType.label, label, { next: true }),
  jumpLabel: ScriptConfig(commandType.jumpLabel, jumpLabel),
  setVar: ScriptConfig(commandType.setVar, setVar, { next: true }),
  if: ScriptConfig(commandType.if, controlFlowNoop, { next: true }),
  elseif: ScriptConfig(commandType.elseif, controlFlowNoop, { next: true }),
  else: ScriptConfig(commandType.else, controlFlowNoop, { next: true }),
  endif: ScriptConfig(commandType.endif, controlFlowNoop, { next: true }),
  while: ScriptConfig(commandType.while, controlFlowNoop, { next: true }),
  endWhile: ScriptConfig(commandType.endWhile, controlFlowNoop, { next: true }),
  macro: ScriptConfig(commandType.macro, controlFlowNoop, { next: true }),
  endMacro: ScriptConfig(commandType.endMacro, controlFlowNoop, { next: true }),
  callMacro: ScriptConfig(commandType.callMacro, controlFlowNoop),
  moveFigure: ScriptConfig(commandType.moveFigure, moveFigure),
  beginTrans: ScriptConfig(commandType.beginTrans, beginTrans, { next: true }),
  trans: ScriptConfig(commandType.trans, trans),
  callScene: ScriptConfig(commandType.callScene, callSceneScript),
  showVars: ScriptConfig(commandType.showVars, showVars),
  unlockCg: ScriptConfig(commandType.unlockCg, unlockCg, { next: true }),
  unlockBgm: ScriptConfig(commandType.unlockBgm, unlockBgm, { next: true }),
  filmMode: ScriptConfig(commandType.filmMode, filmMode, { next: true }),
  setTextbox: ScriptConfig(commandType.setTextbox, setTextbox),
  setAnimation: ScriptConfig(commandType.setAnimation, setAnimation),
  playEffect: ScriptConfig(commandType.playEffect, playEffect, { next: true }),
  setTempAnimation: ScriptConfig(commandType.setTempAnimation, setTempAnimation),
  __commment: ScriptConfig(commandType.comment, comment, { next: true }),
  setTransform: ScriptConfig(commandType.setTransform, setTransform),
  setTransition: ScriptConfig(commandType.setTransition, setTransition, { next: true }),
  getUserInput: ScriptConfig(commandType.getUserInput, getUserInput),
  applyStyle: ScriptConfig(commandType.applyStyle, applyStyle, { next: true }),
  wait: ScriptConfig(commandType.wait, wait),
  return: ScriptConfig(commandType.return, returnScript),
});

const OPTIONAL_COMMAND_TYPES: Readonly<Record<string, commandType>> = {
  playVideo: commandType.video,
  callSteam: commandType.callSteam,
};

export const SCRIPT_CONFIG: IConfigInterface[] = Object.values(SCRIPT_TAG_MAP);
export const ADD_NEXT_ARG_LIST = SCRIPT_CONFIG.filter((config) => config.next).map((config) => config.scriptType);

export function getCommandHandlerByName(name: string): ScriptFunction | undefined {
  const entry = (SCRIPT_TAG_MAP as Record<string, IConfigInterface | undefined>)[name];
  return entry?.scriptFunction;
}

export function getCommandTypeByName(name: string): commandType | undefined {
  const entry = (SCRIPT_TAG_MAP as Record<string, IConfigInterface | undefined>)[name];
  return entry?.scriptType ?? OPTIONAL_COMMAND_TYPES[name];
}

export { scriptRegistry, type ScriptFunction };
