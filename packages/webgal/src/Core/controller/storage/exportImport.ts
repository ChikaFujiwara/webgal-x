/**
 * Local save export / import helpers (core storage utility, decoupled from optional cloudSync plugin).
 */
import localforage from 'localforage';
import { WebGAL } from '@/Core/WebGAL';
import { webgalStore } from '@/store/store';
import type { IUserData, ISaveData } from '@/store/userDataInterface';
import { type ISavesData, saveActions } from '@/store/savesReducer';
import { getStorageAsync } from '@/Core/controller/storage/storageController';
import {
  dumpFastSaveToStorage,
  dumpSavesToStorage,
  getFastSaveFromStorage,
  getSavesFromStorage,
} from '@/Core/controller/storage/savesController';

export interface IExportGameData {
  userData: IUserData;
  saves: ISavesData;
  flowchart?: {
    unlocked: string[];
    snapshots: Record<string, ISaveData>;
  };
}

export async function collectGameExportData(): Promise<IExportGameData> {
  await Promise.all([getSavesFromStorage(0, 200), getFastSaveFromStorage()]);
  const flowchart = await WebGAL.flowchartManager.exportProgress();
  const state = webgalStore.getState();
  return {
    userData: state.userData,
    saves: state.saveData,
    flowchart,
  };
}

export async function applyGameImportData(saveAsObj: IExportGameData): Promise<void> {
  if (!saveAsObj || typeof saveAsObj !== 'object' || !saveAsObj.userData || !saveAsObj.saves) {
    throw new Error('存档数据格式无效');
  }
  await localforage.setItem(WebGAL.gameKey, saveAsObj.userData);
  await getStorageAsync();

  const saveList = Array.isArray(saveAsObj.saves.saveData) ? saveAsObj.saves.saveData : [];
  webgalStore.dispatch(saveActions.replaceSaveGame(saveList));
  webgalStore.dispatch(saveActions.setFastSave(saveAsObj.saves.quickSaveData ?? null));

  await dumpFastSaveToStorage();
  dumpSavesToStorage(0, 200);

  if (saveAsObj.flowchart) {
    await WebGAL.flowchartManager.importProgress(saveAsObj.flowchart);
  }
  WebGAL.readHistoryManager.reload();
  await WebGAL.galleryManager.syncFromProgress();
}
