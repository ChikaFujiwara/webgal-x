/**
 * 已读历史记录
 */

import { webgalStore } from '@/store/store';
import { SceneManager } from './scene';
import { setReadHistory } from '@/store/userDataReducer';
import { setStorage } from '../controller/storage/storageController';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import type { ICompiledScene, IPersistAnchor } from '@webgal/compiler/ir';

let debugTextReadMode: boolean | null = null;

export function setDebugTextReadMode(isRead: boolean | null) {
  debugTextReadMode = isRead;
  if (isRead !== null) {
    stageStateManager.setStageAndCommit('isRead', isRead);
  }
}

export class ReadHistoryManager {
  private history: Map<string, Uint8Array> = new Map();

  private load: boolean = false;

  private readonly sceneManager: SceneManager;

  public constructor(sceneManager: SceneManager) {
    this.sceneManager = sceneManager;
  }

  private loadReadHistory() {
    const readHistory = webgalStore.getState().userData.readHistory;

    Object.entries(readHistory).forEach(([key, value]) => {
      try {
        const uint8 = Uint8Array.from(Buffer.from(value, 'base64'));
        this.history.set(key, uint8);
      } catch {
        // 浏览器环境下没有 Buffer 时的兜底逻辑
        const binary = atob(value);
        const uint8 = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          uint8[i] = binary.charCodeAt(i);
        }
        this.history.set(key, uint8);
      }
    });

    this.load = true;
  }

  private checkLoad() {
    if (!this.load) {
      this.loadReadHistory();
    }
  }

  private saveReadHistory(key: string) {
    const bitset = this.history.get(key)!;

    try {
      const base64 = Buffer.from(bitset).toString('base64');
      webgalStore.dispatch(
        setReadHistory({
          key,
          value: base64,
        }),
      );
    } catch {
      // 浏览器环境下没有 Buffer 时的兜底逻辑
      let binary = '';
      const len = bitset.length;
      for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bitset[i]);
      }
      const base64 = btoa(binary);
      webgalStore.dispatch(
        setReadHistory({
          key,
          value: base64,
        }),
      );
    }
    setStorage();
  }

  private getAnchorKeyAndIndex(anchor?: IPersistAnchor): { key: string; index: number } {
    if (anchor?.sayOrdinal !== undefined) {
      return { key: `${anchor.sceneId}::say`, index: anchor.sayOrdinal };
    }
    return {
      key: this.sceneManager.sceneData.currentScene.sceneName,
      index: this.sceneManager.sceneData.currentSentenceId,
    };
  }

  private addReadHistory(anchor?: IPersistAnchor) {
    const { key: scenarioName, index } = this.getAnchorKeyAndIndex(anchor);

    if (!this.history.has(scenarioName)) {
      const length = Math.max(index + 1, this.sceneManager.sceneData.currentScene.sentenceList.length);
      this.history.set(scenarioName, new Uint8Array(Math.ceil(length / 8)));
    }
    let bitset = this.history.get(scenarioName)!;

    // 处理因剧本更新可能导致的 index 溢出问题
    const requiredIndex = index >> 3;
    if (requiredIndex >= bitset.length) {
      const length = Math.max(index + 1, this.sceneManager.sceneData.currentScene.sentenceList.length);
      const newBitset = new Uint8Array(Math.ceil(length / 8));
      newBitset.set(bitset);
      bitset = newBitset;
      this.history.set(scenarioName, bitset);
    }

    bitset[requiredIndex] |= 1 << (index & 7);

    this.saveReadHistory(scenarioName);
  }

  private isBitSet(key: string, index: number): boolean {
    if (index < 0 || !this.history.has(key)) {
      return false;
    }
    const bitset = this.history.get(key)!;
    const byteIndex = index >> 3;
    if (byteIndex >= bitset.length) {
      return false;
    }
    return (bitset[byteIndex] & (1 << (index & 7))) !== 0;
  }

  public isSentenceRead(sceneName: string, sentenceId: number): boolean {
    this.checkLoad();
    return this.isBitSet(sceneName, sentenceId);
  }

  public isSayRead(sceneId: string, sayOrdinal: number): boolean {
    this.checkLoad();
    return this.isBitSet(`${sceneId}::say`, sayOrdinal);
  }

  public isCompiledInstructionRead(scene: ICompiledScene, pc: number): boolean {
    this.checkLoad();
    if (pc < 0 || pc >= scene.instructions.length) {
      return false;
    }
    const instr = scene.instructions[pc];
    if (instr.sayOrdinal !== undefined) {
      return this.isBitSet(`${scene.sceneId}::say`, instr.sayOrdinal);
    }
    return true;
  }

  public reload(): void {
    this.history.clear();
    this.load = false;
    this.checkLoad();
  }

  public checkIsRead(anchor?: IPersistAnchor) {
    this.checkLoad();

    const { key: scenarioName, index } = this.getAnchorKeyAndIndex(anchor);
    const isRead = this.isBitSet(scenarioName, index);

    if (anchor === undefined || anchor.sayOrdinal !== undefined) {
      stageStateManager.setStage('isRead', debugTextReadMode ?? isRead);
    } else if (debugTextReadMode !== null) {
      stageStateManager.setStage('isRead', debugTextReadMode);
    }
    if (!isRead && !webgalStore.getState().GUI.isInReplayMode) {
      this.addReadHistory(anchor);
    }
  }
}
