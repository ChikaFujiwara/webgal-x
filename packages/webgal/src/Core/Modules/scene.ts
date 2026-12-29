import { IScene, ISceneData } from '@/Core/controller/scene/sceneInterface';
import { IGameVar } from '@/Core/Modules/stage/stageInterface';
import cloneDeep from 'lodash/cloneDeep';

/**
 * 场景栈的深度上限，防止 callScene 无限递归
 */
export const MAX_SCENE_STACK_DEPTH = 64;

export interface IReturnDialogSnapshot {
  showText: string;
  showName: string;
  currentDialogSegments: string[];
  showTextSize: number;
  isRead: boolean;
}

export interface ISceneEntry {
  sceneName: string; // 场景名称
  sceneUrl: string; // 场景url
  continueLine: number; // 继续原场景的行号
  locals?: IGameVar; // 该帧的局部变量
  writeReturnTo?: string; // 返回值写回该帧的哪个变量
  returnDialog?: IReturnDialogSnapshot; // 行内超链接跳转前的原句快照
}

/**
 * 初始化场景数据
 */
export const initSceneData = {
  currentSentenceId: 0, // 当前语句ID
  sceneStack: [],
  // 初始场景，没有数据
  currentScene: {
    sceneName: '', // 场景名称
    sceneUrl: '', // 场景url
    sentenceList: [], // 语句列表
    assetsList: [], // 资源列表
    subSceneList: [], // 子场景列表
  },
  currentLocals: {}, // 当前帧的局部变量
};

export class SceneManager {
  public settledScenes: Set<string> = new Set();
  public settledAssets: Set<string> = new Set();
  public sceneData: ISceneData = cloneDeep(initSceneData);
  public lockSceneWrite = false;
  public sceneWritePromise: Promise<void> | null = null;
  public pendingInlineLinkReturn: IReturnDialogSnapshot | null = null;
  public activeReturnDialog: IReturnDialogSnapshot | null = null;
  private sceneCache: Map<string, IScene> = new Map();

  public cacheScene(scene: IScene) {
    if (!scene.sceneUrl || scene.sceneUrl.startsWith('macro://')) {
      return;
    }
    this.sceneCache.set(scene.sceneUrl, scene);
  }

  public getCachedScene(sceneUrl: string): IScene | undefined {
    return this.sceneCache.get(sceneUrl);
  }

  public setPendingInlineLinkReturn(dialog: IReturnDialogSnapshot | null) {
    this.pendingInlineLinkReturn = dialog ? cloneDeep(dialog) : null;
  }

  public clearPendingInlineLinkReturn() {
    this.pendingInlineLinkReturn = null;
  }

  public setActiveReturnDialog(dialog: IReturnDialogSnapshot | null) {
    this.activeReturnDialog = dialog ? cloneDeep(dialog) : null;
  }

  public consumeActiveReturnDialog(): IReturnDialogSnapshot | null {
    const dialog = this.activeReturnDialog;
    this.activeReturnDialog = null;
    return dialog;
  }

  public resetScene() {
    this.sceneData.currentSentenceId = 0;
    this.sceneData.sceneStack = [];
    this.sceneData.currentScene = cloneDeep(initSceneData.currentScene);
    this.sceneData.currentLocals = {};
    this.sceneWritePromise = null;
    this.pendingInlineLinkReturn = null;
    this.activeReturnDialog = null;
    this.settledScenes.clear();
    this.settledAssets.clear();
    this.sceneCache.clear();
  }

  /**
   * 压入一个调用帧。把当前帧（调用方）存进场景栈，并切换到被调用场景的局部变量。
   * 场景栈与 currentLocals 是同一个栈的两截，必须经由本方法与 popFrame 一起变更。
   * @param locals 被调用场景的局部变量
   * @param writeReturnTo 返回值写回当前帧的哪个变量
   */
  public pushFrame(locals: IGameVar, writeReturnTo?: string) {
    const returnDialog = this.pendingInlineLinkReturn;
    this.pendingInlineLinkReturn = null;
    this.sceneData.sceneStack.push({
      sceneName: this.sceneData.currentScene.sceneName,
      sceneUrl: this.sceneData.currentScene.sceneUrl,
      continueLine: this.sceneData.currentSentenceId,
      locals: this.sceneData.currentLocals,
      writeReturnTo,
      ...(returnDialog ? { returnDialog } : {}),
    });
    this.sceneData.currentLocals = locals;
  }

  /**
   * 弹出一个调用帧，并恢复调用方的局部变量。栈为空时返回 undefined。
   */
  public popFrame(): ISceneEntry | undefined {
    const entry = this.sceneData.sceneStack.pop();
    if (entry) {
      this.sceneData.currentLocals = entry.locals ?? {}; // 旧存档的栈条目没有 locals
    }
    return entry;
  }
}
