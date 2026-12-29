import { ISentence } from '@/Core/controller/scene/sceneInterface';
import { initPerform, IPerform } from '@/Core/Modules/perform/performInterface';

import { WebGAL } from '@/Core/WebGAL';
import { scriptRegistry, SCRIPT_TAG_MAP, ScriptFunction } from '@/Core/parser/sceneParser';
import { logger } from '@/Core/util/logger';

/**
 * 语句调用器，真正执行语句的调用，并自动将演出在指定时间卸载
 * @param script 调用的语句
 */
export const runScript = (script: ISentence) => {
  let perform: IPerform = initPerform;
  const builtin = scriptRegistry[script.command]?.scriptFunction;
  if (builtin) {
    perform = builtin(script);
    WebGAL.gameplay.performController.arrangeNewPerform(perform, script);
    return;
  }

  const pluginCmd = WebGAL.pluginHost.getCommand(script.commandRaw);
  if (pluginCmd) {
    const argsObj: Record<string, unknown> = { content: script.content, commandRaw: script.commandRaw };
    for (const arg of script.args) {
      argsObj[arg.key] = arg.value;
    }
    const maybePerform = pluginCmd.execute(argsObj, {
      sceneId: WebGAL.sceneManager.sceneData.currentScene.sceneName,
      pc: WebGAL.sceneManager.sceneData.currentSentenceId,
      evalCtx: {
        get: () => undefined,
        str: () => '',
        prop: () => undefined,
        stage: WebGAL.stageQuery,
        fn: WebGAL.pluginHost.getExprFunctions() as Record<string, (...args: any[]) => unknown>,
      },
      stage: WebGAL.stageQuery,
      getVar: () => undefined,
      setVar: () => {},
      getPluginState: (k) => WebGAL.pluginHost.getSliceState(k),
      setPluginState: (k, u) => WebGAL.pluginHost.setSliceState(k, u),
      resume: (payload) => WebGAL.vm.resumeFromInput(payload),
    });
    if (maybePerform) {
      WebGAL.gameplay.performController.arrangeNewPerform(maybePerform as any, script);
    }
    return;
  }

  logger.warn(`Command handler not found for '${script.commandRaw}' (type=${script.command}); falling back to say`);
  const funcToRun: ScriptFunction = SCRIPT_TAG_MAP.say.scriptFunction;
  perform = funcToRun(script);
  WebGAL.gameplay.performController.arrangeNewPerform(perform, script);
};
