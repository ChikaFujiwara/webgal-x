import cloneDeep from 'lodash/cloneDeep';
import { WebGAL } from '@/Core/WebGAL';
import { isUndefined, omitBy } from 'lodash';
import { commandType } from '@/Core/controller/scene/sceneInterface';
import { STAGE_KEYS } from '@/Core/constants';
import { baseBlinkParam, baseFocusParam } from '@/Core/live2DCore';
import {
  baseTransform,
  FIGURE_KEYS,
  FIGURE_POSITIONS,
  figureStateKeyByPosition,
  ICharacterFigure,
  IEffect,
  IFigureMetadata,
  IFreeFigure,
  ILive2DBlink,
  ILive2DExpression,
  ILive2DFocus,
  ILive2DMotion,
  IRunPerform,
  ISetGameVar,
  IStageState,
  IUpdateAnimationSettingPayload,
} from '@/Core/Modules/stage/stageInterface';

type StageStateListener = (stageState: IStageState) => void;
export interface IStageCommitOptions {
  syncPixiStage?: boolean;
  applyPixiEffects?: boolean;
  notifyReact?: boolean;
  skipAnimation?: boolean;
}

export interface IResolvedStageCommitOptions {
  syncPixiStage: boolean;
  applyPixiEffects: boolean;
  notifyReact: boolean;
  skipAnimation: boolean;
}

type StageCommitHandler = (stageState: IStageState, options: IResolvedStageCommitOptions) => void;

export const initState: IStageState = {
  oldBgName: '',
  bgName: '',
  figName: '',
  figNameLeft: '',
  figNameRight: '',
  figNameLeft13: '',
  figNameRight13: '',
  figNameLeft14: '',
  figNameRight14: '',
  freeFigure: [],
  characterFigures: [],
  figureAssociatedAnimation: [],
  isRead: false,
  showText: '',
  showTextSize: -1,
  showName: '',
  command: '',
  choose: [],
  vocal: '',
  playVocal: '',
  vocalVolume: 100,
  bgm: {
    src: '',
    enter: 0,
    volume: 100,
  },
  uiSe: '',
  miniAvatar: '',
  GameVar: {},
  effects: [
    {
      target: 'stage-main',
      transform: baseTransform,
    },
  ],
  animationSettings: [],
  bgFilter: '',
  bgTransform: '',
  PerformList: [],
  currentDialogKey: 'initial',
  live2dMotion: [],
  live2dExpression: [],
  live2dBlink: [],
  live2dFocus: [],
  currentConcatDialogPrev: '',
  currentDialogSegments: [],
  isDialogNotend: false,
  enableFilm: '',
  isDisableTextbox: false,
  replacedUIlable: {},
  figureMetaData: {},
};

/**
 * WebGAL 5 stage state machine.
 *
 * calculationStageState is mutated by script execution during forward.
 * viewStageState is the committed state observed by React/Pixi/audio views.
 */
export class StageStateManager {
  private calculationStageState: IStageState = cloneDeep(initState);
  private viewStageState: IStageState = cloneDeep(initState);
  private listeners = new Set<StageStateListener>();
  private commitHandler: StageCommitHandler | null = null;
  private transTransactionDepth = 0;
  private pendingTransCommit = false;
  private _version = 0;

  public get version(): number {
    return this._version;
  }

  public isInTransTransaction(): boolean {
    return this.transTransactionDepth > 0;
  }

  public beginTransTransaction(): void {
    this.transTransactionDepth++;
  }

  public commitTransTransaction(options: IStageCommitOptions = {}): void {
    if (this.transTransactionDepth > 0) {
      this.transTransactionDepth--;
    }
    if (this.transTransactionDepth === 0 && this.pendingTransCommit) {
      this.pendingTransCommit = false;
      this.commit(options);
    }
  }

  /**
   * Return a structural-sharing immutable logic snapshot for Backlog / SaveData.
   * Reuses unchanged sub-objects via copy-on-write updates instead of full `cloneDeep`.
   */
  public getLogicSnapshot(): IStageState {
    const s = this.calculationStageState;
    return {
      ...s,
      GameVar: { ...s.GameVar },
      freeFigure: s.freeFigure.slice(),
      characterFigures: (s.characterFigures ?? []).slice(),
      effects: s.effects.slice(),
      animationSettings: s.animationSettings.slice(),
      PerformList: s.PerformList.slice(),
      currentDialogSegments: (s.currentDialogSegments ?? []).slice(),
      replacedUIlable: { ...s.replacedUIlable },
      figureMetaData: { ...s.figureMetaData },
    };
  }

  public getCalculationStageState(): IStageState {
    return this.calculationStageState;
  }

  public getViewStageState(): IStageState {
    return this.viewStageState;
  }

  public setStage<K extends keyof IStageState>(key: K, value: IStageState[K]) {
    this.calculationStageState[key] = value;
    this._version++;
  }

  public setStageAndCommit<K extends keyof IStageState>(key: K, value: IStageState[K]) {
    this.setStage(key, value);
    this.commit();
  }

  public setStageVar(payload: ISetGameVar) {
    // Structural sharing: shallow-copy GameVar on write so prior Backlog snapshots stay immutable
    this.calculationStageState.GameVar = {
      ...this.calculationStageState.GameVar,
      [payload.key]: payload.value,
    };
    this._version++;
  }

  public setStageVarAndCommit(payload: ISetGameVar) {
    this.setStageVar(payload);
    this.commit();
  }

  public replaceCalculationStageState(stageState: IStageState) {
    // 读档、回溯与场景重建只恢复普通状态，不能携带上一次演算的换图/位移意图。
    WebGAL.figureDiffManager.clear();
    WebGAL.figureMoveManager.clear();
    this.calculationStageState = cloneDeep(stageState);
    this.calculationStageState.characterFigures ??= [];
  }

  public replaceAllStageState(stageState: IStageState, options?: IStageCommitOptions) {
    this.replaceCalculationStageState(stageState);
    this.commit(options);
  }

  public resetCalculationStageState(stageState: IStageState) {
    this.replaceCalculationStageState(stageState);
  }

  public resetAllStageState(stageState: IStageState, options?: IStageCommitOptions) {
    this.replaceAllStageState(stageState, options);
  }

  public updateEffect(payload: IEffect) {
    const { target, transform } = payload;
    WebGAL.figureDiffManager.clear(target);
    const state = this.calculationStageState;
    const activeTargets = [
      STAGE_KEYS.STAGE_MAIN,
      STAGE_KEYS.BGMAIN,
      ...FIGURE_KEYS,
      ...state.freeFigure.map((figure) => figure.key),
      ...(state.characterFigures ?? []).map((character) => character.key),
    ];
    if (!activeTargets.includes(target)) return;

    const effectIndex = state.effects.findIndex((e) => e.target === target);
    const nextEffects = state.effects.slice();
    if (effectIndex >= 0) {
      const prevEntry = nextEffects[effectIndex];
      if (!prevEntry.transform) {
        nextEffects[effectIndex] = {
          ...prevEntry,
          transform: transform
            ? {
                ...cloneDeep(baseTransform),
                ...omitBy(transform, isUndefined),
                scale: {
                  ...(baseTransform.scale ?? {}),
                  ...omitBy(transform.scale ?? {}, isUndefined),
                },
                position: {
                  ...(baseTransform.position ?? {}),
                  ...omitBy(transform.position ?? {}, isUndefined),
                },
              }
            : cloneDeep(baseTransform),
        };
      } else if (transform) {
        const prev = prevEntry.transform;
        const nextScale = {
          ...(prev.scale ?? {}),
          ...omitBy(transform.scale ?? {}, isUndefined),
        };
        const nextPosition = {
          ...(prev.position ?? {}),
          ...omitBy(transform.position ?? {}, isUndefined),
        };
        nextEffects[effectIndex] = {
          ...prevEntry,
          transform: {
            ...prev,
            ...omitBy(transform, isUndefined),
            scale: nextScale,
            position: nextPosition,
          },
        };
      }
    } else {
      const base = cloneDeep(baseTransform);
      nextEffects.push({
        target,
        transform: transform
          ? {
              ...base,
              ...omitBy(transform, isUndefined),
              scale: {
                ...(base.scale ?? {}),
                ...omitBy(transform.scale ?? {}, isUndefined),
              },
              position: {
                ...(base.position ?? {}),
                ...omitBy(transform.position ?? {}, isUndefined),
              },
            }
          : base,
      });
    }
    state.effects = nextEffects;
    this._version++;
  }

  public updateEffectAndCommit(payload: IEffect) {
    this.updateEffect(payload);
    this.commit();
  }

  public removeEffectByTargetId(target: string) {
    const state = this.calculationStageState;
    if (state.effects.some((e) => e.target === target)) {
      state.effects = state.effects.filter((e) => e.target !== target);
      this._version++;
    }
  }

  public updateAnimationSettings(payload: IUpdateAnimationSettingPayload) {
    const { target, key, value } = payload;
    // 后续普通换图或自定义过渡覆盖了目标；差分指令会在自身状态更新完毕后重新打标。
    WebGAL.figureDiffManager.clear(target);
    const state = this.calculationStageState;
    const animationIndex = state.animationSettings.findIndex((a) => a.target === target);
    const nextSettings = state.animationSettings.slice();
    if (animationIndex >= 0) {
      nextSettings[animationIndex] = {
        ...nextSettings[animationIndex],
        [key]: value,
      };
    } else {
      nextSettings.push({
        target,
        [key]: value,
      });
    }
    state.animationSettings = nextSettings;
    this._version++;
  }

  public removeAnimationSettingsByTarget(target: string) {
    const state = this.calculationStageState;
    const index = state.animationSettings.findIndex((a) => a.target === target);
    if (index >= 0) {
      const prev = state.animationSettings[index];
      const nextSettings = state.animationSettings.slice();
      nextSettings.splice(index, 1);

      if (prev.exitAnimationName || prev.exitDuration !== undefined) {
        const prevTarget = `${target}-off`;
        const prevSetting = {
          ...prev,
          target: prevTarget,
        };
        const prevIndex = nextSettings.findIndex((a) => a.target === prevTarget);
        if (prevIndex >= 0) {
          nextSettings.splice(prevIndex, 1, prevSetting);
        } else {
          nextSettings.push(prevSetting);
        }
      }
      state.animationSettings = nextSettings;
      this._version++;
    }
  }

  public removeAnimationSettingsByTargetOff(target: string) {
    const state = this.calculationStageState;
    if (state.animationSettings.some((a) => a.target === target)) {
      state.animationSettings = state.animationSettings.filter((a) => a.target !== target);
      this._version++;
    }
  }

  public addPerform(performToAdd: IRunPerform) {
    const dupId = performToAdd.id;
    this.calculationStageState.PerformList = this.calculationStageState.PerformList.filter((p) => p.id !== dupId);
    this.calculationStageState.PerformList.push(performToAdd);
  }

  public removePerformByName(name: string) {
    this.calculationStageState.PerformList = this.calculationStageState.PerformList.filter(
      (performItem) => performItem.id !== name && !performItem.id.startsWith(name + '#'),
    );
  }

  public removePerformByPrefix(prefix: string) {
    this.calculationStageState.PerformList = this.calculationStageState.PerformList.filter(
      (performItem) => !performItem.id.startsWith(prefix),
    );
  }

  public removeAllPerform() {
    this.calculationStageState.PerformList = [];
    this._version++;
  }

  public removeAllPixiPerforms() {
    this.calculationStageState.PerformList = this.calculationStageState.PerformList.filter(
      (performItem) => performItem.script.command !== commandType.pixi,
    );
  }

  public setFreeFigureByKey(newFigure: IFreeFigure) {
    const state = this.calculationStageState;
    const currentFreeFigures = state.freeFigure;
    const index = currentFreeFigures.findIndex((figure) => figure.key === newFigure.key);
    const normalized: IFreeFigure = {
      key: newFigure.key,
      name: newFigure.name,
      basePosition: newFigure.basePosition,
      ...(newFigure.left !== undefined ? { left: newFigure.left } : {}),
      ...(newFigure.top !== undefined ? { top: newFigure.top } : {}),
      ...(newFigure.fitMode !== undefined ? { fitMode: newFigure.fitMode } : {}),
    };
    const nextFreeFigures = currentFreeFigures.slice();
    if (index >= 0) {
      if (normalized.name === '') {
        nextFreeFigures.splice(index, 1);
        state.freeFigure = nextFreeFigures;
        state.figureAssociatedAnimation = state.figureAssociatedAnimation.filter((a) => a.targetId !== normalized.key);
      } else {
        nextFreeFigures[index] = normalized;
        state.freeFigure = nextFreeFigures;
      }
    } else if (normalized.name !== '') {
      nextFreeFigures.push(normalized);
      state.freeFigure = nextFreeFigures;
    }
    this._version++;
  }

  public setCharacterFigureByKey(character: ICharacterFigure): void {
    const current = this.calculationStageState.characterFigures ?? [];
    const next: ICharacterFigure = {
      key: character.key,
      name: character.name,
      basePosition: character.basePosition,
      ...(character.preset !== undefined ? { preset: character.preset } : {}),
      ...(character.components !== undefined ? { components: [...character.components] } : {}),
    };
    const nextList = current.slice();
    const index = nextList.findIndex((entry) => entry.key === character.key);
    if (index >= 0) nextList[index] = next;
    else nextList.push(next);
    this.calculationStageState.characterFigures = nextList;
    this._version++;
  }

  public removeCharacterFigureByKey(key: string): void {
    const current = this.calculationStageState.characterFigures ?? [];
    if (current.some((entry) => entry.key === key)) {
      this.calculationStageState.characterFigures = current.filter((entry) => entry.key !== key);
      this._version++;
    }
  }

  public clearStandardFigureSlotByKey(key: string): void {
    const state = this.calculationStageState;
    const pos = FIGURE_POSITIONS.find((p) => `fig-${p}` === key);
    if (pos) state[figureStateKeyByPosition[pos]] = '';
    this.setFreeFigureByKey({ key, name: '', basePosition: 'center' });
    state.figureAssociatedAnimation = state.figureAssociatedAnimation.filter((item) => item.targetId !== key);
  }

  public setLive2dMotion(payload: ILive2DMotion) {
    const { target, motion, skin, overrideBounds } = payload;
    const index = this.calculationStageState.live2dMotion.findIndex((e) => e.target === target);
    if (index < 0) {
      this.calculationStageState.live2dMotion.push({ target, motion, skin, overrideBounds });
    } else {
      this.calculationStageState.live2dMotion[index].motion = motion;
      this.calculationStageState.live2dMotion[index].skin = skin;
      // 绘制范围参与立绘身份判定，没指定就沿用旧值，否则只改动作也会被当成换了一张立绘
      if (overrideBounds !== undefined) {
        this.calculationStageState.live2dMotion[index].overrideBounds = overrideBounds;
      }
    }
  }

  public setLive2dExpression(payload: ILive2DExpression) {
    const { target, expression } = payload;
    const index = this.calculationStageState.live2dExpression.findIndex((e) => e.target === target);
    if (index < 0) {
      this.calculationStageState.live2dExpression.push({ target, expression });
    } else {
      this.calculationStageState.live2dExpression[index].expression = expression;
    }
  }

  public setLive2dBlink(payload: ILive2DBlink) {
    const { target, blink } = payload;
    const index = this.calculationStageState.live2dBlink.findIndex((e) => e.target === target);
    if (index < 0) {
      this.calculationStageState.live2dBlink.push({ target, blink: { ...baseBlinkParam, ...blink } });
    } else {
      this.calculationStageState.live2dBlink[index].blink = {
        ...this.calculationStageState.live2dBlink[index].blink,
        ...blink,
      };
    }
  }

  public setLive2dFocus(payload: ILive2DFocus) {
    const { target, focus } = payload;
    const index = this.calculationStageState.live2dFocus.findIndex((e) => e.target === target);
    if (index < 0) {
      this.calculationStageState.live2dFocus.push({ target, focus: { ...baseFocusParam, ...focus } });
    } else {
      this.calculationStageState.live2dFocus[index].focus = {
        ...this.calculationStageState.live2dFocus[index].focus,
        ...focus,
      };
    }
  }

  public replaceUIlable(payload: [string, string]) {
    this.calculationStageState.replacedUIlable = {
      ...this.calculationStageState.replacedUIlable,
      [payload[0]]: payload[1],
    };
    this._version++;
  }

  public setFigureMetaData(payload: [string, keyof IFigureMetadata, any, undefined | boolean]) {
    const prevAll = this.calculationStageState.figureMetaData;
    if (payload[3]) {
      if (prevAll[payload[0]]) {
        const nextAll = { ...prevAll };
        delete nextAll[payload[0]];
        this.calculationStageState.figureMetaData = nextAll;
        this._version++;
      }
    } else {
      this.calculationStageState.figureMetaData = {
        ...prevAll,
        [payload[0]]: {
          ...(prevAll[payload[0]] ?? {}),
          [payload[1]]: payload[2],
        },
      };
      this._version++;
    }
  }

  public clearUncommittedNonHoldPerforms() {
    // 快速预览丢弃演出时，一并丢弃其尚未上屏的差分标记。
    WebGAL.figureDiffManager.clear();
    this.calculationStageState.PerformList = this.calculationStageState.PerformList.filter(
      (perform) => perform.isHoldOn,
    );
  }

  public removeNonHoldPerformsAndCommit() {
    this.clearUncommittedNonHoldPerforms();
    this.commit();
  }

  public commit(options: IStageCommitOptions = {}) {
    if (this.transTransactionDepth > 0) {
      this.pendingTransCommit = true;
      return;
    }
    const resolvedOptions: IResolvedStageCommitOptions = {
      syncPixiStage: options.syncPixiStage ?? true,
      applyPixiEffects: options.applyPixiEffects ?? true,
      notifyReact: options.notifyReact ?? true,
      skipAnimation: options.skipAnimation ?? false,
    };
    this.viewStageState = this.getLogicSnapshot();
    this.commitHandler?.(this.viewStageState, resolvedOptions);
    WebGAL.pluginHost.emitStageCommit(this.viewStageState);
    if (resolvedOptions.notifyReact) {
      this.notify();
    }
  }

  public applyCommittedPixiEffects() {
    this.commitHandler?.(this.viewStageState, {
      syncPixiStage: false,
      applyPixiEffects: true,
      notifyReact: false,
      skipAnimation: false,
    });
  }

  public setCommitHandler(handler: StageCommitHandler | null) {
    this.commitHandler = handler;
  }

  public subscribe(listener: StageStateListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    const stageState = this.viewStageState;
    this.listeners.forEach((listener) => listener(stageState));
  }
}

export const stageStateManager = new StageStateManager();
