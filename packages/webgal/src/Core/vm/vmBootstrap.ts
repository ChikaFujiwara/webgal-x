/**
 * Wires `WebGAL.pluginHost`, `WebGAL.vm`, `StageStateManager`, `PerformController`,
 * `BacklogManager`, `ReadHistoryManager`, and built-in script handlers together.
 */
import type { ICompiledInstruction, IPersistAnchor, VarScope } from '@webgal/compiler/ir';
import { flattenRuntimePresets, InstrFlags } from '@webgal/compiler/ir';
import type { IPluginPerformLike } from '@webgal/compiler/plugin';
import { WebGAL } from '@/Core/WebGAL';
import { webgalStore } from '@/store/store';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { getCommandHandlerByName, getCommandTypeByName, SCRIPT_TAG_MAP } from '@/Core/parser/commandRegistry';
import { commandType, ISentence } from '@/Core/controller/scene/sceneInterface';
import { getValueFromState, setGameVar } from '@/Core/gameScripts/setVar';
import { dumpToStorageFast } from '@/Core/controller/storage/storageController';
import { createEvalContext } from '@/Core/vm/scope';
import { continueSentence, commitForward } from '@/Core/controller/gamePlay/nextSentence';
import { changeScene } from '@/Core/controller/scene/changeScene';
import { returnFromScene } from '@/Core/controller/scene/returnFromScene';
import { logger } from '@/Core/util/logger';
import { assetSetter, fileType } from '@/Core/util/gameAssetsAccess/assetSetter';
import { chooseFromCompiledOptions } from '@/Core/gameScripts/choose';
import type { WebGALGameConfig } from '@/Core/plugin/defineWebGALGame';

let bootstrapped = false;
let pluginsRegistered = false;
let activeGameConfig: WebGALGameConfig = {};

export function setActiveGameConfig(config?: WebGALGameConfig): void {
  activeGameConfig = config ?? {};
}

export function getActiveGameConfig(): WebGALGameConfig {
  return activeGameConfig;
}

export function registerGameConfigPlugins(overrideConfig?: WebGALGameConfig): void {
  if (overrideConfig) {
    activeGameConfig = overrideConfig;
  }
  if (pluginsRegistered) return;
  pluginsRegistered = true;

  const cfg = activeGameConfig;
  const resolvedPlugins = flattenRuntimePresets(cfg.presets, cfg.plugins);
  if (resolvedPlugins.length > 0) {
    WebGAL.pluginHost.registerAll(resolvedPlugins);
    void WebGAL.pluginHost.setupAll().catch((err) => {
      logger.error('Failed to setup WebGAL plugins', err);
    });
  }
}

/**
 * Build a minimal `ISentence` for invoking existing built-in handlers from compiled IR.
 * Does NOT call `cloneDeep`.
 */
export function buildSentenceFromIR(
  cmdName: string,
  argsObj: Readonly<Record<string, unknown>>,
  instr: ICompiledInstruction,
): ISentence {
  const cmd = getCommandTypeByName(cmdName) ?? commandType.say;
  const content = typeof argsObj.content === 'string' ? argsObj.content : '';
  const commandRaw = typeof argsObj.commandRaw === 'string' ? argsObj.commandRaw : cmdName;
  const args: Array<{ key: string; value: string | boolean | number }> = [];

  for (const [k, v] of Object.entries(argsObj)) {
    if (k === 'content' || k === 'commandRaw' || k === '__plugin') continue;
    if (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number') {
      args.push({ key: k, value: v });
    }
  }
  if ((instr.flags & InstrFlags.AUTO_NEXT) !== 0 && !args.some((a) => a.key === 'next')) {
    args.push({ key: 'next', value: true });
  }
  if ((instr.flags & InstrFlags.NOT_END) !== 0 && !args.some((a) => a.key === 'notend')) {
    args.push({ key: 'notend', value: true });
  }

  return {
    command: cmd,
    commandRaw,
    content,
    args,
    sentenceAssets: [],
    subScene: [],
    inlineComment: '',
    isLineBreakHolder: false,
  };
}

export function bootstrapWebGALVM(overrideConfig?: WebGALGameConfig): void {
  if (overrideConfig) {
    activeGameConfig = overrideConfig;
  }
  if (bootstrapped) return;
  bootstrapped = true;

  const evalCtx = createEvalContext({
    getLocals: () => WebGAL.sceneManager.sceneData.currentLocals,
    getTempVars: () => WebGAL.vm.tempVars,
    getStageVars: () => stageStateManager.getCalculationStageState().GameVar,
    getGlobalVars: () => webgalStore.getState().userData.globalGameVar,
    getFullStage: () => stageStateManager.getCalculationStageState(),
    getUserData: () => webgalStore.getState().userData,
    getStageQuery: () => WebGAL.stageQuery,
    getPluginHost: () => WebGAL.pluginHost,
  });

  WebGAL.pluginHost.bindVarAccessors(
    (name) => getValueFromState(name),
    (name, value, scope: VarScope = 'stage') => {
      setGameVar({ key: name, value: value as any }, scope);
      if (scope === 'global') {
        dumpToStorageFast();
      }
    },
  );

  WebGAL.vm.bindHost({
    getPluginHost: () => WebGAL.pluginHost,
    getEvalContext: () => evalCtx,
    getStageQuery: () => WebGAL.stageQuery,
    getVar: (name) => getValueFromState(name),
    setVar: (name, value, scope: VarScope = 'stage') => {
      setGameVar({ key: name, value: value as any }, scope);
      if (scope === 'global') {
        dumpToStorageFast();
      }
    },
    getLocals: () => WebGAL.sceneManager.sceneData.currentLocals,
    setLocals: (locals) => {
      WebGAL.sceneManager.sceneData.currentLocals = locals as any;
    },
    onSyncPc: (pc) => {
      WebGAL.sceneManager.sceneData.currentSentenceId = pc;
    },
    onLockSceneWriteSync: (locked) => {
      WebGAL.sceneManager.lockSceneWrite = locked;
    },
    executeBuiltinCommand: (cmdName, args, instr) => {
      const currentScene = WebGAL.vm.currentScene;

      // Resolve external text table for `say`
      let effectiveArgs = args;
      if (cmdName === 'say' && instr.textId && currentScene && WebGAL.textTableManager.isEnabled()) {
        const fallbackContent = typeof args.content === 'string' ? args.content : '';
        const fallbackSpeaker = typeof args.speaker === 'string' ? args.speaker : undefined;
        const resolved = WebGAL.textTableManager.resolveSayText(
          currentScene.sceneId,
          instr.textId,
          evalCtx,
          fallbackContent,
          fallbackSpeaker,
        );
        WebGAL.textTableManager.recordActiveSayContext({
          sceneId: currentScene.sceneId,
          textId: instr.textId,
          evalCtx,
          fallbackContent,
          fallbackSpeaker,
        });
        effectiveArgs = {
          ...args,
          content: resolved.content,
          ...(resolved.speaker !== undefined ? { speaker: resolved.speaker } : {}),
        };
      } else if (cmdName === 'say') {
        WebGAL.textTableManager.clearActiveSayContext();
      }

      // Resolve compiled `choose` options (with optional external text table & expr predicates)
      if (cmdName === 'choose' && instr.choices && currentScene) {
        const resolvedOptions = instr.choices.map((c) => {
          const fallbackLabel = c.label ?? '';
          const fallbackLocked = c.lockedText;
          const texts =
            c.textId && WebGAL.textTableManager.isEnabled()
              ? WebGAL.textTableManager.resolveChoiceText(
                  currentScene.sceneId,
                  c.textId,
                  evalCtx,
                  fallbackLabel,
                  fallbackLocked,
                )
              : { label: fallbackLabel, lockedText: fallbackLocked };
          const visible =
            c.visibleWhenIdx !== undefined ? Boolean(currentScene.exprs[c.visibleWhenIdx]?.(evalCtx)) : true;
          const enabled =
            c.enabledWhenIdx !== undefined ? Boolean(currentScene.exprs[c.enabledWhenIdx]?.(evalCtx)) : true;
          return {
            text: texts.label,
            lockedText: texts.lockedText,
            jump: String(c.target ?? ''),
            jumpToScene: Boolean(c.jumpToScene),
            visible,
            enabled,
          };
        });
        const defaultChoose = typeof effectiveArgs.defaultChoose === 'number' ? effectiveArgs.defaultChoose : null;
        const sentence = buildSentenceFromIR(cmdName, effectiveArgs, instr);
        const perform = chooseFromCompiledOptions(resolvedOptions, defaultChoose);
        WebGAL.gameplay.performController.arrangeNewPerform(perform, sentence);
        const pause =
          WebGAL.gameplay.performController.hasPendingBlockingStateCalculationPerform() ||
          WebGAL.sceneManager.lockSceneWrite;
        return { perform: perform as unknown as IPluginPerformLike, pause };
      }

      const sentence = buildSentenceFromIR(cmdName, effectiveArgs, instr);
      const handler = getCommandHandlerByName(cmdName) ?? SCRIPT_TAG_MAP.say.scriptFunction;
      const perform = handler(sentence);
      if (perform) {
        WebGAL.gameplay.performController.arrangeNewPerform(perform, sentence);
      }
      const pause =
        WebGAL.gameplay.performController.hasPendingBlockingStateCalculationPerform() ||
        WebGAL.sceneManager.lockSceneWrite;
      return { perform: perform as unknown as IPluginPerformLike, pause };
    },
    onWaitPerform: (target, canSkip, onDone) => {
      return WebGAL.gameplay.performController.waitForPerform(target, { canSkip, onDone });
    },
    onSkipWaitPerform: (target) => {
      WebGAL.gameplay.performController.settleMatchingPerforms(target);
    },
    onSceneChange: (sceneRef) => {
      const url = sceneRef.startsWith('./game/') || /^https?:\/\//.test(sceneRef)
        ? sceneRef
        : assetSetter(sceneRef, fileType.scene);
      changeScene(url, sceneRef);
    },
    onSaveBacklog: () => {
      WebGAL.backlogManager.saveCurrentStateToBacklog();
    },
    onCheckRead: (anchor: IPersistAnchor) => {
      WebGAL.readHistoryManager.checkIsRead(anchor);
    },
    onSceneEnded: () => {
      WebGAL.sceneManager.setActiveReturnDialog(null);
      if (webgalStore.getState().GUI.isInReplayMode && WebGAL.sceneManager.sceneData.sceneStack.length === 0) {
        WebGAL.galleryManager.exitSceneReplay();
        return;
      }
      if (WebGAL.sceneManager.sceneData.sceneStack.length > 0) {
        returnFromScene();
      }
    },
    onAfterResume: () => {
      commitForward();
      continueSentence();
    },
    onArrangePluginPerform: (perform: IPluginPerformLike, cmdName: string) => {
      const synthetic: ISentence = {
        command: commandType.comment,
        commandRaw: cmdName,
        content: '',
        args: [],
        sentenceAssets: [],
        subScene: [],
        inlineComment: '',
        isLineBreakHolder: false,
      };
      WebGAL.gameplay.performController.arrangeNewPerform(perform as any, synthetic);
    },
  });

  // Ensure game plugins from active game config (presets + explicit plugins) are registered
  registerGameConfigPlugins();
}
