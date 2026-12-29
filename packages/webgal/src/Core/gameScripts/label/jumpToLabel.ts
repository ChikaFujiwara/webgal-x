import { commandType } from '@/Core/controller/scene/sceneInterface';
import { WebGAL } from '@/Core/WebGAL';

/**
 * Jump to a label:
 * - O(1) `labelMap` lookup when an AOT compiled scene is loaded in `WebGAL.vm`.
 * - Linear scan fallback only for uncompiled runtime `IScene` objects.
 */
export const jumpToLabel = (labelName: string) => {
  const trimmed = labelName.trim();

  // O(1) AOT compiled labelMap fast path
  const compiled = WebGAL.vm.currentScene;
  if (compiled) {
    const targetPc = compiled.labelMap[trimmed];
    if (targetPc === undefined) {
      return false;
    }
    WebGAL.vm.pc = targetPc;
    WebGAL.sceneManager.sceneData.currentSentenceId = targetPc;
    return true;
  }

  const currentLine = WebGAL.sceneManager.sceneData.currentSentenceId;
  const currentSentence = WebGAL.sceneManager.sceneData.currentScene.sentenceList[currentLine];
  if (currentSentence?.command === commandType.label && currentSentence.content.trim() === trimmed) {
    return true;
  }

  let targetLine = -1;
  WebGAL.sceneManager.sceneData.currentScene.sentenceList.forEach((sentence, index) => {
    if (sentence.command === commandType.label && sentence.content.trim() === trimmed && index !== currentLine) {
      targetLine = index;
    }
  });
  if (targetLine < 0) {
    return false;
  }
  WebGAL.sceneManager.sceneData.currentSentenceId = targetLine;
  return true;
};
