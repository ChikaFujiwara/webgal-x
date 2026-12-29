/**
 * @file 引擎初始化时会执行的脚本，包括获取游戏信息，初始化运行时变量，初始化用户数据存储
 */
import { logger } from './util/logger';
import { infoFetcher } from './util/coreInitialFunction/infoFetcher';
import { assetSetter, fileType } from './util/gameAssetsAccess/assetSetter';
import { getCompiledManifest, loadCompiledScene } from './controller/scene/sceneLoader';
import { bootstrapWebGALVM, getActiveGameConfig } from './vm/vmBootstrap';
import { bindExtraFunc } from '@/Core/util/coreInitialFunction/bindExtraFunc';
import { startPreviewSyncRuntime } from '@/Core/util/syncWithEditor/previewSyncRuntime';
import PixiStage from '@/Core/controller/stage/pixi/PixiController';
import { syncPixiStageState } from '@/Core/controller/stage/pixi/syncPixiStageState';
import axios from 'axios';
import { __INFO } from '@/config/info';
import { WebGAL } from '@/Core/WebGAL';
import { loadTemplate } from '@/Core/util/coreInitialFunction/templateLoader';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { autoFastSaveGame } from './controller/storage/fastSaveLoad';

function detectIsMobile(): boolean {
  if (typeof window !== 'undefined' && typeof window.__WEBGAL_DEVICE_INFO__?.isMobile === 'boolean') {
    return window.__WEBGAL_DEVICE_INFO__.isMobile;
  }
  if (typeof navigator === 'undefined') {
    return false;
  }
  const navWithUAData = navigator as Navigator & {
    userAgentData?: { platform?: string; mobile?: boolean };
  };
  const userAgent = navigator.userAgent || '';
  const platform = navWithUAData.userAgentData?.platform || navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;
  const isIOSPhone = /iPhone|iPod/i.test(userAgent);
  const isIPad = /iPad/i.test(userAgent) || (/Mac/i.test(platform) && maxTouchPoints > 1);
  return (
    isIOSPhone ||
    isIPad ||
    /Android|Mobile|Tablet|HarmonyOS|OpenHarmony|Windows Phone|BlackBerry|webOS|Silk/i.test(userAgent) ||
    Boolean(navWithUAData.userAgentData?.mobile)
  );
}

export const isIOS = typeof window !== 'undefined' ? (window.__WEBGAL_DEVICE_INFO__?.isIOS ?? false) : false; // 判断是否是 iOS 终端
export const isMobile = detectIsMobile(); // 判断是否是移动端终端

/**
 * 引擎初始化函数
 */
export const initializeScript = (): void => {
  // 打印初始log信息
  logger.info(`WebGAL v${__INFO.version}`);
  logger.info('Github: https://github.com/OpenWebGAL/WebGAL ');
  logger.info('Made with ❤ by OpenWebGAL');
  loadTemplate();

  // 装配微内核 VM 与静态插件层
  bootstrapWebGALVM();

  // 获得 userAnimation
  loadStyle('./game/userStyleSheet.css');
  // 获得 user Animation
  getUserAnimation();
  // 获取 start 场景（AOT 静态分包懒加载，零 runtime parser）
  const entryScene = getCompiledManifest().entryScene || getActiveGameConfig().entryScene || 'start';
  const sceneUrl: string = assetSetter(entryScene.endsWith('.txt') ? entryScene : `${entryScene}.txt`, fileType.scene);
  void WebGAL.vm
    .transitionToWaitingIO(async (isLatest) => {
      const { compiled, scene } = await loadCompiledScene(sceneUrl, entryScene);
      if (!isLatest()) return;
      WebGAL.sceneManager.sceneData.currentScene = scene;
      if (compiled) {
        WebGAL.vm.loadScene(compiled, 0);
      }
      WebGAL.sceneManager.settledScenes.add(scene.sceneUrl);
      WebGAL.flowchartManager.waitForCurrentSceneDialog();
    })
    .catch((err) => {
      logger.error('初始场景加载失败', err);
    });
  // 获取游戏信息
  infoFetcher('./game/config.txt');
  /**
   * 启动Pixi
   */
  WebGAL.gameplay.pixiStage = new PixiStage();
  stageStateManager.setCommitHandler((stageState, options) => {
    syncPixiStageState(stageState, options);
    if (options.notifyReact) autoFastSaveGame();
  });

  /**
   * iOS 设备 卸载所有 Service Worker
   */
  // if ('serviceWorker' in navigator && isIOS) {
  //   navigator.serviceWorker.getRegistrations().then((registrations) => {
  //     for (const registration of registrations) {
  //       registration.unregister().then(() => {
  //         logger.info('已卸载 Service Worker');
  //       });
  //     }
  //   });
  // }

  /**
   * 绑定工具函数
   */
  bindExtraFunc();
  startPreviewSyncRuntime();
};

function loadStyle(url: string) {
  const link = document.createElement('link');
  link.type = 'text/css';
  link.rel = 'stylesheet';
  link.href = url;
  const head = document.getElementsByTagName('head')[0];
  head.appendChild(link);
}

function getUserAnimation() {
  axios.get('./game/animation/animationTable.json').then((res) => {
    const animations: Array<string> = res.data;
    for (const animationName of animations) {
      axios.get(`./game/animation/${animationName}.json`).then((res) => {
        if (res.data) {
          WebGAL.animationManager.addAnimation(animationName, res.data);
        }
      });
    }
  });
}
