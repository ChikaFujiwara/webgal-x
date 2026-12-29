import {
  getFigureBaseX,
  IFigureAssociatedAnimation,
  IFigureLayoutOptions,
  IFigureMetadata,
  IFigurePosition,
  ITransform,
} from '@/Core/Modules/stage/stageInterface';
import { baseBlinkParam, baseFocusParam, BlinkParam, FocusParam } from '@/Core/plugin/optionalServices';
import { isIOS } from '@/Core/initializeScript';
import { WebGALPixiContainer } from '@/Core/controller/stage/pixi/WebGALPixiContainer';
import { addCharacterFigureImpl, updateCharacterFigureImpl } from '@/Core/controller/stage/pixi/characterFigure';
import { SCREEN_CONSTANTS } from '@/Core/util/constants';
import { logger } from '@/Core/util/logger';
import { v4 as uuid } from 'uuid';
import { cloneDeep, isEqual } from 'lodash';
import * as PIXI from 'pixi.js';
import { INSTALLED } from 'pixi.js';
import { GifResource } from './GifResource';
import { figureCash } from '@/Core/gameScripts/vocal/conentsCash';
import { AssetManager } from './assets/AssetManager';
import { acquireVideoTexture } from './assets/videoTexture';
import { ResourceRequest } from './assets/resourceTypes';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { queryStageObjectReferenceBox, type QueryTargetReferenceBoxResult } from './referenceBox';
import { assignPixiTransform } from './stageEffectTransform';
import { applyFigureLayout } from './figureLayout';
import { clearStageBackdrop, setStageBackdropMode, updateStageBackdropFromSource } from './stageBackdrop';
import { getStageLayoutConfig, type StagePillarboxMode } from '@/Core/util/stageLayout';
import * as popmotion from 'popmotion';
import { MaskTransitionFilter } from './shaders/MaskTransitionFilter';
import { resolveMaskEasing, resolveMaskUrl } from './animations/maskTransition';
import { WebGAL } from '@/Core/WebGAL';

export interface IAnimationObject {
  setStartState: Function;
  setEndState: Function;
  tickerFunc: PIXI.TickerCallback<number>;
  getEndStateEffect?: Function;
  forceStopWithoutSetEndState?: Function;
}

interface IStageAnimationObject {
  // 一般与作用目标有关
  key: string;
  targetKey?: string;
  animationObject: IAnimationObject;
}

export interface IStageObject {
  // 唯一标识
  uuid: string;
  // 一般与作用目标有关
  key: string;
  pixiContainer: WebGALPixiContainer | null;
  // 相关的源 url
  sourceUrl: string;
  sourceExt: string;
  sourceType: 'img' | 'live2d' | 'spine' | 'character' | 'gif' | 'video' | 'stage';
  spineAnimation?: string;
  /** 创建这个立绘时用的身份，见 syncPixiStageState 的 getFigureIdentity */
  figureIdentity?: string;
  /** 创建组合角色时用的身份，见 characterFigure 的 getCharacterIdentity */
  characterIdentity?: string;
  /** 组合角色当前选用的资源键，见 resourceTypes 的 resourceKey */
  characterResourceKey?: string;
  /** 组合角色最新换装请求标识，异步完成后据此丢弃过期请求 */
  characterRequestId?: string;
  isExiting?: boolean;
  releaseInstance?: () => void;
  /** 口型、眨眼各自最新的换图请求，旧请求完成时据此丢弃 */
  textureRequests?: Partial<Record<'mouth' | 'blink', string>>;
  /** Sprite 当前显示的口型眨眼图地址；未设置时显示的是 sourceUrl */
  textureUrl?: string;
  /** 差分混合进行中，口型眨眼暂不换图 */
  isDiffBlending?: boolean;
}

export interface ILive2DRecord {
  target: string;
  motion: string;
  expression: string;
  blink: BlinkParam;
  focus: FocusParam;
}

// export interface IRegisterTickerOpr {
//   tickerGeneratorFn: (targetKey: string, duration: number) => PIXI.TickerCallback<number>;
//   key: string;
//   target: string;
//   duration: number;
// }

// @ts-ignore
window.PIXI = PIXI;

INSTALLED.push(GifResource);

export default class PixiStage {
  public static assignTransform<T extends ITransform>(target: T, source?: ITransform, convertAlpha = true) {
    assignPixiTransform(target, source, convertAlpha);
  }

  /**
   * 当前的 PIXI App
   */
  public currentApp: PIXI.Application | null = null;
  public readonly mainStageContainer: WebGALPixiContainer;
  public readonly foregroundEffectsContainer: PIXI.Container;
  public readonly backgroundEffectsContainer: PIXI.Container;
  public readonly figureContainer: PIXI.Container;
  public figureObjects = this.createReactiveList<IStageObject>([]);
  public stageWidth = SCREEN_CONSTANTS.width;
  public stageHeight = SCREEN_CONSTANTS.height;
  public pillarboxMode: StagePillarboxMode = 'blur';
  public readonly assets = new AssetManager();
  public readonly backgroundContainer: PIXI.Container;
  public backgroundObjects = this.createReactiveList<IStageObject>([]);
  public mainStageObject: IStageObject;
  private rendererResolution = 1;
  private lastBgSource: CanvasImageSource | null = null;
  private lastBgDurationMs = 0;
  private readonly viewportChangeListener: (ev: Event) => void;
  /**
   * 添加 Spine 立绘
   * @param key 立绘的标识，一般和立绘位置有关
   * @param url 立绘图片url
   * @param presetPosition
   */
  public addSpineFigure(key: string, url: string, presetPosition: IFigurePosition = 'center') {
    if (!WebGAL.spine.addSpineFigure) {
      logger.warn(`Spine plugin not enabled; skipping Spine figure: ${key}`);
      return Promise.resolve();
    }
    return WebGAL.spine.addSpineFigure(this, key, url, presetPosition);
  }
  public addSpineBg(key: string, url: string) {
    if (!WebGAL.spine.addSpineBg) {
      logger.warn(`Spine plugin not enabled; skipping Spine background: ${key}`);
      return Promise.resolve();
    }
    return WebGAL.spine.addSpineBg(this, key, url);
  }
  public addCharacterFigure = addCharacterFigureImpl.bind(this);
  public updateCharacterFigure = updateCharacterFigureImpl.bind(this);
  // 注册到 Ticker 上的函数
  private stageAnimations = this.createReactiveList<IStageAnimationObject>([]);

  private live2dFigureRecorder: Array<ILive2DRecord> = [];
  // 锁定变换对象（对象可能正在执行动画，不能应用变换）
  private lockTransformTarget: Array<string> = [];
  // 手动请求渲染防抖标记
  private isRenderPending = false;
  // 更新 ticker 状态的防抖标记
  private isTickerUpdatePending = false;
  private referenceBoxWaiters = new Map<string, Set<() => void>>();
  private stageTransSprite: PIXI.Sprite | null = null;
  private stageTransRenderTexture: PIXI.RenderTexture | null = null;
  private stageTransTween: { stop: () => void } | null = null;
  private stageTransFilter: MaskTransitionFilter | null = null;

  /**
   * 暂时没用上，以后可能用
   * @private
   */
  private MAX_TEX_COUNT = 10;

  public constructor() {
    const initialCfg = getStageLayoutConfig();
    this.stageWidth = initialCfg.stageWidth;
    this.stageHeight = initialCfg.stageHeight;
    this.pillarboxMode = initialCfg.pillarbox;

    const app = new PIXI.Application({
      backgroundColor: 0x000000,
      backgroundAlpha: this.pillarboxMode === 'none' ? 0 : 1,
      preserveDrawingBuffer: true,
      autoStart: false,
    });
    // @ts-ignore

    window.PIXIapp = this; // @ts-ignore
    window.__PIXI_APP__ = app;
    // 清空原节点
    const pixiContainer = document.getElementById('pixiContianer');
    if (pixiContainer) {
      pixiContainer.innerHTML = '';
      pixiContainer.appendChild(app.view);
    }

    // 设置样式
    app.renderer.view.style.position = 'absolute';
    app.renderer.view.style.display = 'block';
    app.renderer.view.style.width = '100%';
    app.renderer.view.style.height = '100%';
    app.renderer.view.id = 'pixiCanvas';
    // @ts-ignore
    app.renderer.autoResize = true;
    app.renderer.resize(this.stageWidth, this.stageHeight);
    if (isIOS) {
      app.renderer.view.style.zIndex = '-5';
    }

    // 添加主舞台容器
    this.mainStageContainer = new WebGALPixiContainer();
    // 设置可排序
    this.mainStageContainer.sortableChildren = true;
    this.mainStageContainer.setBaseX(this.stageWidth / 2);
    this.mainStageContainer.setBaseY(this.stageHeight / 2);
    this.mainStageContainer.pivot.set(this.stageWidth / 2, this.stageHeight / 2);
    app.stage.addChild(this.mainStageContainer);

    this.mainStageObject = {
      uuid: uuid(),
      key: 'stage-main',
      pixiContainer: this.mainStageContainer,
      sourceUrl: '',
      sourceType: 'stage',
      sourceExt: '',
    };

    // 添加 4 个 Container 用于做渲染
    this.foregroundEffectsContainer = new PIXI.Container(); // 前景特效
    this.foregroundEffectsContainer.zIndex = 3;
    this.figureContainer = new PIXI.Container();
    this.figureContainer.sortableChildren = true; // 允许立绘启用 z-index
    this.figureContainer.zIndex = 2;
    this.backgroundEffectsContainer = new PIXI.Container(); // 背景特效
    this.backgroundEffectsContainer.zIndex = 1;
    this.backgroundContainer = new PIXI.Container();
    this.backgroundContainer.zIndex = 0;
    this.mainStageContainer.addChild(
      this.foregroundEffectsContainer,
      this.figureContainer,
      this.backgroundEffectsContainer,
      this.backgroundContainer,
    );
    this.currentApp = app;
    if (app.renderer instanceof PIXI.Renderer) this.assets.attach(app.renderer);
    setStageBackdropMode(this.pillarboxMode);

    this.viewportChangeListener = (ev: Event) => {
      const detail = (ev as CustomEvent<{ stageDisplayCssW?: number; stageDisplayCssH?: number }>).detail;
      this.updateRendererResolution(detail?.stageDisplayCssW, detail?.stageDisplayCssH);
    };
    window.addEventListener('webgal-viewport-change', this.viewportChangeListener);
    if (window.__WEBGAL_VIEWPORT__) {
      this.updateRendererResolution(
        window.__WEBGAL_VIEWPORT__.stageDisplayCssW,
        window.__WEBGAL_VIEWPORT__.stageDisplayCssH,
        true,
      );
    }
    this.requestRender();
  }

  public configureStage(options: { width: number; height: number; pillarbox?: StagePillarboxMode }) {
    this.stageWidth = options.width;
    this.stageHeight = options.height;
    if (options.pillarbox) {
      this.pillarboxMode = options.pillarbox;
    }
    if (this.currentApp) {
      this.currentApp.renderer.backgroundColor = 0x000000;
      this.currentApp.renderer.backgroundAlpha = this.pillarboxMode === 'none' ? 0 : 1;
    }
    this.mainStageContainer.setBaseX(this.stageWidth / 2);
    this.mainStageContainer.setBaseY(this.stageHeight / 2);
    this.mainStageContainer.pivot.set(this.stageWidth / 2, this.stageHeight / 2);
    setStageBackdropMode(this.pillarboxMode);
    if (this.pillarboxMode === 'blur' && this.lastBgSource) {
      updateStageBackdropFromSource(this.lastBgSource, {
        mode: this.pillarboxMode,
        durationMs: 0,
      });
    }
    this.updateRendererResolution(
      window.__WEBGAL_VIEWPORT__?.stageDisplayCssW,
      window.__WEBGAL_VIEWPORT__?.stageDisplayCssH,
      true,
    );
  }

  public updateRendererResolution(displayCssW?: number, displayCssH?: number, force = false) {
    if (!this.currentApp) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const cssW = displayCssW && displayCssW > 0 ? displayCssW : this.stageWidth;
    const cssH = displayCssH && displayCssH > 0 ? displayCssH : this.stageHeight;
    const rawRes = Math.max((cssW * dpr) / this.stageWidth, (cssH * dpr) / this.stageHeight);
    const capRes = Math.min(
      Math.max(SCREEN_CONSTANTS.width, this.stageWidth) / this.stageWidth,
      Math.max(SCREEN_CONSTANTS.height, this.stageHeight) / this.stageHeight,
    );
    const nextRes = Math.max(0.5, Math.min(rawRes, capRes));
    const expectedBackingW = Math.round(this.stageWidth * this.rendererResolution);
    if (!force && Math.abs(nextRes - this.rendererResolution) < 0.05 && this.currentApp.renderer.width === expectedBackingW) {
      return;
    }
    this.rendererResolution = nextRes;
    this.currentApp.renderer.resolution = nextRes;
    this.currentApp.renderer.resize(this.stageWidth, this.stageHeight);
    this.currentApp.renderer.view.style.width = '100%';
    this.currentApp.renderer.view.style.height = '100%';
    this.requestRender();
  }

  public setNextBgBackdropDuration(durationMs: number) {
    this.lastBgDurationMs = Math.max(0, durationMs);
  }

  public clearBgBackdrop(durationMs = 0) {
    this.lastBgSource = null;
    clearStageBackdrop(durationMs);
  }

  public requestRender() {
    if (this.isRenderPending) return;
    this.isRenderPending = true;

    requestAnimationFrame(() => {
      this.isRenderPending = false;
      if (!this.currentApp?.ticker.started) {
        this.currentApp?.render();
      }
    });
  }

  public getFigureObjects() {
    return this.figureObjects;
  }

  public getAllLockedObject() {
    return this.lockTransformTarget;
  }

  /**
   * 注册动画
   * @param animationObject
   * @param key
   * @param target
   */
  public registerAnimation(animationObject: IAnimationObject | null, key: string, target = 'default') {
    if (!animationObject) return;
    this.stageAnimations.push({ animationObject, key: key, targetKey: target });
    // 上锁
    this.lockStageObject(target);
    animationObject.setStartState();
    this.currentApp?.ticker.add(animationObject.tickerFunc);
  }

  /**
   * 移除动画
   * @param key
   */
  public removeAnimationByIndex(index: number) {
    if (index >= 0) {
      const thisTickerFunc = this.stageAnimations[index];
      this.currentApp?.ticker.remove(thisTickerFunc.animationObject.tickerFunc);
      thisTickerFunc.animationObject.setEndState();
      this.unlockStageObject(thisTickerFunc.targetKey ?? 'default');
      this.stageAnimations.splice(index, 1);
    }
  }

  public removeAnimationWithoutSetEndState(key: string) {
    const index = this.stageAnimations.findIndex((e) => e.key === key);
    if (index >= 0) {
      const thisTickerFunc = this.stageAnimations[index];
      this.currentApp?.ticker.remove(thisTickerFunc.animationObject.tickerFunc);
      if (thisTickerFunc.animationObject.forceStopWithoutSetEndState) {
        thisTickerFunc.animationObject.forceStopWithoutSetEndState();
      }
      this.unlockStageObject(thisTickerFunc.targetKey ?? 'default');
      this.stageAnimations.splice(index, 1);
    }
  }

  public removeAllAnimations() {
    while (this.stageAnimations.length > 0) {
      this.removeAnimationByIndex(0);
    }
  }

  public removeAnimation(key: string) {
    const index = this.stageAnimations.findIndex((e) => e.key === key);
    this.removeAnimationByIndex(index);
  }

  public hasAnimation(key: string): boolean {
    return this.stageAnimations.some((animation) => animation.key === key);
  }

  public removeAnimationByTargetKey(targetKey: string) {
    let index = this.stageAnimations.findIndex((e) => e.targetKey === targetKey);
    while (index !== -1) {
      this.removeAnimationByIndex(index);
      index = this.stageAnimations.findIndex((e) => e.targetKey === targetKey);
    }
  }

  // eslint-disable-next-line max-params
  public performMouthSyncAnimation(
    key: string,
    targetAnimation: IFigureAssociatedAnimation,
    mouthState: string,
    presetPosition: string,
  ) {
    const currentFigure = this.getStageObjByKey(key)?.pixiContainer as WebGALPixiContainer;

    if (!currentFigure) {
      return;
    }

    const mouthTextureUrls: any = {
      open: targetAnimation.mouthAnimation.open,
      half_open: targetAnimation.mouthAnimation.halfOpen,
      closed: targetAnimation.mouthAnimation.close,
    };

    this.swapFigureTexture(key, 'mouth', mouthTextureUrls[mouthState]);
  }

  // eslint-disable-next-line max-params
  public performBlinkAnimation(
    key: string,
    targetAnimation: IFigureAssociatedAnimation,
    blinkState: string,
    presetPosition: string,
  ) {
    const currentFigure = this.getStageObjByKey(key)?.pixiContainer as WebGALPixiContainer;

    if (!currentFigure) {
      return;
    }
    const blinkTextureUrls: any = {
      open: targetAnimation.blinkAnimation.open,
      closed: targetAnimation.blinkAnimation.close,
    };

    this.swapFigureTexture(key, 'blink', blinkTextureUrls[blinkState]);
  }

  /**
   * 口型与眨眼各自只采用本通道最新一次请求；空路径表示未配置该差分，不发起加载。
   * 差分优先：混合进行中不换图；语音等演出捕获的旧表情配置已被差分替换，同样丢弃。
   */
  private swapFigureTexture(key: string, channel: 'mouth' | 'blink', url: string) {
    const object = this.getStageObjByKey(key);
    if (!object || object.isExiting || object.sourceType !== 'img') return;
    if (object.isDiffBlending || !url || url.endsWith('/')) return;
    if (!this.isCurrentAssociatedTexture(key, url)) return;
    const request = uuid();
    object.textureRequests = { ...object.textureRequests, [channel]: request };
    this.loadStageAsset(
      object.uuid,
      () => {
        if (object.textureRequests?.[channel] !== request || object.isDiffBlending) return;
        // 加载期间可能已换了差分，完成时再确认一次。
        if (!this.isCurrentAssociatedTexture(key, url)) return;
        const texture = this.assets.getReady<PIXI.Texture>({ url, kind: 'texture' });
        const sprite = object.pixiContainer?.children?.[0] as PIXI.Sprite | undefined;
        if (!texture || !sprite) return;
        sprite.texture = texture;
        object.textureUrl = url;
        this.requestRender();
      },
      { url, kind: 'texture' },
    );
  }

  /** 只接受已提交状态中该立绘当前的口型眨眼图 */
  private isCurrentAssociatedTexture(key: string, url: string) {
    const current = stageStateManager.getViewStageState().figureAssociatedAnimation.find((e) => e.targetId === key);
    return (
      !!current && [...Object.values(current.mouthAnimation), ...Object.values(current.blinkAnimation)].includes(url)
    );
  }

  /**
   * 添加背景
   * @param key 背景的标识，一般和背景类型有关
   * @param url 背景图片url
   */
  public addBg(key: string, url: string) {
    // 准备用于存放这个背景的 Container
    const thisBgContainer = new WebGALPixiContainer();

    // 是否有相同 key 的背景
    const setBgIndex = this.backgroundObjects.findIndex((e) => e.key === key);
    const isBgSet = setBgIndex >= 0;

    // 已经有一个这个 key 的背景存在了
    if (isBgSet) {
      // 挤占
      this.removeStageObjectByKey(key);
    }

    // 挂载
    this.backgroundContainer.addChild(thisBgContainer);
    const bgUuid = uuid();
    const sourceExt = this.getExtName(url);
    this.backgroundObjects.push({
      uuid: bgUuid,
      key: key,
      pixiContainer: thisBgContainer,
      sourceUrl: url,
      sourceType: sourceExt === 'gif' ? 'gif' : 'img',
      sourceExt,
    });

    // 完成图片加载后执行的函数
    const setup = () => {
      // 对象已同步入表，资源就绪后直接挂载；动画由 commit 后的演出启动。
      const texture = this.assets.getReady<PIXI.Texture>({ url, kind: 'texture' });
      if (texture && this.getStageObjByUuid(bgUuid)) {
        /**
         * 重设大小
         */
        const originalWidth = texture.width;
        const originalHeight = texture.height;
        const scaleX = this.stageWidth / originalWidth;
        const scaleY = this.stageHeight / originalHeight;
        const targetScale = Math.max(scaleX, scaleY);
        const bgSprite = new PIXI.Sprite(texture);
        bgSprite.scale.x = targetScale;
        bgSprite.scale.y = targetScale;
        bgSprite.anchor.set(0.5);
        bgSprite.position.y = this.stageHeight / 2;
        thisBgContainer.setBaseX(this.stageWidth / 2);
        thisBgContainer.setBaseY(this.stageHeight / 2);
        thisBgContainer.pivot.set(0, this.stageHeight / 2);

        // 挂载
        thisBgContainer.addChild(bgSprite);
        if (texture.baseTexture.resource instanceof GifResource) texture.baseTexture.resource.play();
        if (key === 'bg-main') {
          const source = (texture.baseTexture.resource as { source?: CanvasImageSource } | null)?.source;
          if (source) {
            this.lastBgSource = source;
            updateStageBackdropFromSource(source, {
              mode: this.pillarboxMode,
              durationMs: this.lastBgDurationMs,
            });
          }
        }
        this.notifyTargetReferenceBoxChanged(key);
        this.requestRender();
      }
    };

    /**
     * 加载器部分
     */
    this.loadStageAsset(bgUuid, setup);
  }

  /**
   * 添加视频背景
   * @param key 背景的标识，一般和背景类型有关
   * @param url 背景图片url
   */
  public addVideoBg(key: string, url: string) {
    // 准备用于存放这个背景的 Container
    const thisBgContainer = new WebGALPixiContainer();

    // 是否有相同 key 的背景
    const setBgIndex = this.backgroundObjects.findIndex((e) => e.key === key);
    const isBgSet = setBgIndex >= 0;

    // 已经有一个这个 key 的背景存在了
    if (isBgSet) {
      // 挤占
      this.removeStageObjectByKey(key);
    }

    // 挂载
    this.backgroundContainer.addChild(thisBgContainer);
    const bgUuid = uuid();
    this.backgroundObjects.push({
      uuid: bgUuid,
      key: key,
      pixiContainer: thisBgContainer,
      sourceUrl: url,
      sourceType: 'video',
      sourceExt: this.getExtName(url),
    });

    const setup = () => {
      const prepared = this.assets.getReady<PIXI.Texture>({ url, kind: 'texture' });
      if (!prepared) return;
      return acquireVideoTexture(prepared, url)
        .then(async ({ texture, video, release }) => {
          const object = this.getStageObjByUuid(bgUuid);
          if (!object) {
            release();
            return;
          }
          object.releaseInstance = release;
          await this.assets.prepare([texture]);
          if (!this.getStageObjByUuid(bgUuid)) return;
          const originalWidth = video.videoWidth;
          const originalHeight = video.videoHeight;
          const scaleX = this.stageWidth / originalWidth;
          const scaleY = this.stageHeight / originalHeight;
          const targetScale = Math.max(scaleX, scaleY);
          const bgSprite = new PIXI.Sprite(texture);
          bgSprite.scale.x = targetScale;
          bgSprite.scale.y = targetScale;
          bgSprite.anchor.set(0.5);
          bgSprite.position.y = this.stageHeight / 2;
          thisBgContainer.setBaseX(this.stageWidth / 2);
          thisBgContainer.setBaseY(this.stageHeight / 2);
          thisBgContainer.pivot.set(0, this.stageHeight / 2);
          thisBgContainer.addChild(bgSprite);
          if (key === 'bg-main') {
            const syncVideoBackdrop = () => {
              if (!this.getStageObjByUuid(bgUuid)) return;
              this.lastBgSource = video;
              updateStageBackdropFromSource(video, {
                mode: this.pillarboxMode,
                durationMs: this.lastBgDurationMs,
              });
            };
            if (video.readyState >= 2) {
              syncVideoBackdrop();
            } else {
              video.addEventListener('loadeddata', syncVideoBackdrop, { once: true });
            }
          }
          void video.play().catch((error) => logger.warn('视频背景播放失败', error));
          this.notifyTargetReferenceBoxChanged(key);
          this.requestRender();
        })
        .catch((error) => logger.warn(`视频背景加载失败：${url}`, error));
    };

    /**
     * 加载器部分
     */
    this.loadStageAsset(bgUuid, setup);
  }

  /**
   * 添加立绘
   * @param key 立绘的标识，一般和立绘位置有关
   * @param url 立绘图片url
   * @param presetPosition
   */
  public addFigure(
    key: string,
    url: string,
    presetPosition: IFigurePosition = 'center',
    layout?: IFigureLayoutOptions,
  ) {
    // 准备用于存放这个立绘的 Container
    const thisFigureContainer = new WebGALPixiContainer();

    // 是否有相同 key 的立绘
    const setFigIndex = this.figureObjects.findIndex((e) => e.key === key);
    const isFigSet = setFigIndex >= 0;

    // 已经有一个这个 key 的立绘存在了
    if (isFigSet) {
      this.removeStageObjectByKey(key);
    }

    const metadata = this.getFigureMetadataByKey(key);
    if (metadata) {
      if (metadata.zIndex) {
        thisFigureContainer.zIndex = metadata.zIndex;
      }
      if (metadata.blendMode) {
        thisFigureContainer.blendMode = metadata.blendMode;
      }
    }
    // 挂载
    this.figureContainer.addChild(thisFigureContainer);
    const figureUuid = uuid();
    const sourceExt = this.getExtName(url);
    this.figureObjects.push({
      uuid: figureUuid,
      key: key,
      pixiContainer: thisFigureContainer,
      sourceUrl: url,
      sourceType: sourceExt === 'gif' ? 'gif' : 'img',
      sourceExt,
    });
    // 完成图片加载后执行的函数
    const setup = () => {
      // 对象已同步入表，资源就绪后直接挂载；动画由 commit 后的演出启动。
      const texture = this.assets.getReady<PIXI.Texture>({ url, kind: 'texture' });
      if (texture && this.getStageObjByUuid(figureUuid)) {
        /**
         * 重设大小
         */
        const figureSprite = new PIXI.Sprite(texture);
        applyFigureLayout(
          thisFigureContainer,
          figureSprite,
          texture,
          presetPosition,
          this.stageWidth,
          this.stageHeight,
          layout,
        );
        thisFigureContainer.addChild(figureSprite);
        if (texture.baseTexture.resource instanceof GifResource) texture.baseTexture.resource.play();
        this.notifyTargetReferenceBoxChanged(key);
        this.requestRender();
      }
    };

    /**
     * 加载器部分
     */
    this.loadStageAsset(figureUuid, setup);
  }

  /**
   * Live2d立绘，如果要使用 Live2D，取消这里的注释
   * @param jsonPath
   */
  // eslint-disable-next-line max-params
  public addLive2dFigure(key: string, jsonPath: string, pos: IFigurePosition) {
    if (!WebGAL.live2d.addLive2dFigure) {
      logger.warn(`Live2D plugin not enabled; skipping Live2D figure: ${key}`);
      return;
    }
    WebGAL.live2d.addLive2dFigure(this, key, jsonPath, pos);
  }

  public changeModelMotionByKey(key: string, motion: string) {
    // logger.debug(`Applying motion ${motion} to ${key}`);
    const target = this.figureObjects.find((e) => e.key === key && !e.isExiting);
    if (target?.sourceType === 'live2d') {
      const figureRecordTarget = this.live2dFigureRecorder.find((e) => e.target === key);
      if (target && figureRecordTarget?.motion !== motion) {
        const container = target.pixiContainer;
        if (!container) return;
        const children = container.children;
        for (const model of children) {
          let category_name = motion;
          let animation_index = 0;
          let priority_number = 3; // @ts-ignore
          const internalModel = model?.internalModel ?? undefined; // 安全访问
          internalModel?.motionManager?.stopAllMotions?.();
          // @ts-ignore
          model.motion(category_name, animation_index, priority_number);
        }
        this.updateL2dMotionByKey(key, motion);
      }
    } else if (target?.sourceType === 'spine') {
      // 处理 Spine 动画切换
      this.changeSpineAnimationByKey(key, motion);
    }
  }

  public changeSpineAnimationByKey(key: string, animation: string) {
    const target = this.figureObjects.find((e) => e.key === key && !e.isExiting);
    if (target?.sourceType !== 'spine') return;

    const container = target.pixiContainer;
    if (!container) return;
    // Spine figure 结构: Container -> Sprite -> Spine
    const sprite = container.children[0] as PIXI.Container;
    if (sprite?.children?.[0]) {
      const spineObject = sprite.children[0];
      // @ts-ignore
      if (spineObject.state && spineObject.spineData) {
        // @ts-ignore
        const animationExists = spineObject.spineData.animations.find((anim: any) => anim.name === animation);
        let targetCurrentAnimation = target?.spineAnimation ?? '';
        if (animationExists && targetCurrentAnimation !== animation) {
          console.log(`setting animation ${animation}`);
          target!.spineAnimation = animation;
          // @ts-ignore
          spineObject.state.setAnimation(0, animation, false);
        }
      }
    }
  }

  public changeSpineSkinByKey(key: string, skin: string) {
    if (!skin) return;

    const target = this.figureObjects.find((e) => e.key === key && !e.isExiting);
    if (target?.sourceType !== 'spine') return;

    const container = target.pixiContainer;
    if (!container) return;
    const sprite = container.children[0] as PIXI.Container;
    if (sprite?.children?.[0]) {
      const spineObject = sprite.children[0];
      // @ts-ignore
      const skeleton = spineObject.skeleton;
      // @ts-ignore
      const skeletonData = skeleton?.data ?? spineObject.spineData;
      const skinObject =
        // @ts-ignore
        skeletonData?.findSkin?.(skin) ??
        // @ts-ignore
        skeletonData?.skins?.find((item: any) => item.name === skin);

      if (!skeleton || !skinObject) {
        logger.warn(`Spine skin not found: ${skin} on ${key}`);
        return;
      }

      try {
        // @ts-ignore
        if (typeof skeleton.setSkinByName === 'function') {
          // @ts-ignore
          skeleton.setSkinByName(skin);
        } else {
          // @ts-ignore
          skeleton.setSkin(skinObject);
        }
      } catch (error) {
        // @ts-ignore
        skeleton.setSkin?.(skinObject);
      }

      // @ts-ignore
      if (typeof skeleton.setSlotsToSetupPose === 'function') {
        // @ts-ignore
        skeleton.setSlotsToSetupPose();
      } else {
        // @ts-ignore
        skeleton.setupPoseSlots?.();
      }

      // @ts-ignore
      spineObject.state?.apply?.(skeleton);
      // @ts-ignore
      skeleton.updateWorldTransform?.();
    }
  }

  public changeModelExpressionByKey(key: string, expression: string) {
    // logger.debug(`Applying expression ${expression} to ${key}`);
    const target = this.figureObjects.find((e) => e.key === key && !e.isExiting);
    if (target?.sourceType !== 'live2d') return;
    const figureRecordTarget = this.live2dFigureRecorder.find((e) => e.target === key);
    if (target && figureRecordTarget?.expression !== expression) {
      const container = target.pixiContainer;
      if (!container) return;
      const children = container.children;
      for (const model of children) {
        // @ts-ignore
        model.expression(expression);
      }
      this.updateL2dExpressionByKey(key, expression);
    }
  }

  public changeModelBlinkByKey(key: string, blinkParam: BlinkParam) {
    const target = this.figureObjects.find((e) => e.key === key && !e.isExiting);
    if (target?.sourceType !== 'live2d') return;
    const figureRecordTarget = this.live2dFigureRecorder.find((e) => e.target === key);
    if (target && !isEqual(figureRecordTarget?.blink, blinkParam)) {
      const container = target.pixiContainer;
      if (!container) return;
      const children = container.children;
      let newBlinkParam: BlinkParam = { ...baseBlinkParam, ...blinkParam };
      // 继承现有 BlinkParam
      if (figureRecordTarget?.blink) {
        newBlinkParam = { ...cloneDeep(figureRecordTarget.blink), ...blinkParam };
      }
      for (const model of children) {
        // @ts-ignore
        model?.internalModel?.setBlinkParam?.(newBlinkParam);
      }
      this.updateL2dBlinkByKey(key, newBlinkParam);
    }
  }

  public changeModelFocusByKey(key: string, focusParam: FocusParam) {
    const target = this.figureObjects.find((e) => e.key === key && !e.isExiting);
    if (target?.sourceType !== 'live2d') return;
    const figureRecordTarget = this.live2dFigureRecorder.find((e) => e.target === key);
    if (target && !isEqual(figureRecordTarget?.focus, focusParam)) {
      const container = target.pixiContainer;
      if (!container) return;
      const children = container.children;
      let newFocusParam: FocusParam = { ...baseFocusParam, ...focusParam };
      // 继承现有 FocusParam
      if (figureRecordTarget?.focus) {
        newFocusParam = { ...cloneDeep(figureRecordTarget.focus), ...focusParam };
      }
      for (const model of children) {
        // @ts-ignore
        model?.internalModel?.focusController.focus(newFocusParam.x, newFocusParam.y, newFocusParam.instant);
      }
      this.updateL2dFocusByKey(key, newFocusParam);
    }
  }

  public setModelMouthY(key: string, y: number) {
    function mapToZeroOne(value: number) {
      return value < 50 ? 0 : (value - 50) / 50;
    }

    const paramY = mapToZeroOne(y);
    const target = this.figureObjects.find((e) => e.key === key);
    if (target && target.sourceType === 'live2d') {
      const container = target.pixiContainer;
      if (!container) return;
      const children = container.children;
      for (const model of children) {
        // @ts-ignore
        if (model?.internalModel) {
          // @ts-ignore
          if (model?.internalModel?.coreModel?.setParamFloat)
            // @ts-ignore
            model?.internalModel?.coreModel?.setParamFloat?.('PARAM_MOUTH_OPEN_Y', paramY);
          // @ts-ignore
          if (model?.internalModel?.coreModel?.setParameterValueById)
            // @ts-ignore
            model?.internalModel?.coreModel?.setParameterValueById('ParamMouthOpenY', paramY);
        }
      }
    }
  }

  /**
   * 根据 key 获取舞台上的对象
   * @param key
   */
  public getStageObjByKey(key: string) {
    return [...this.figureObjects, ...this.backgroundObjects, this.mainStageObject].find((e) => e.key === key);
  }

  public queryTargetReferenceBox(target: string): QueryTargetReferenceBoxResult {
    return queryStageObjectReferenceBox(target, this.getStageObjByKey(target), {
      width: this.stageWidth,
      height: this.stageHeight,
    });
  }

  public waitForTargetReferenceBox(target: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const existingWaiters = this.referenceBoxWaiters.get(target);
      const waiters = existingWaiters ?? new Set<() => void>();
      if (!existingWaiters) {
        this.referenceBoxWaiters.set(target, waiters);
      }

      let timeoutId = 0;
      const resolveAndCleanup = () => {
        window.clearTimeout(timeoutId);
        waiters.delete(resolveAndCleanup);
        if (waiters.size === 0) {
          this.referenceBoxWaiters.delete(target);
        }
        resolve();
      };

      // 资源加载失败或尺寸通知缺失时也要结束等待，避免参考尺寸查询永久挂起。
      timeoutId = window.setTimeout(resolveAndCleanup, timeoutMs);
      waiters.add(resolveAndCleanup);
    });
  }

  public getStageObjByUuid(objUuid: string) {
    return [...this.figureObjects, ...this.backgroundObjects, this.mainStageObject].find((e) => e.uuid === objUuid);
  }

  public getAllStageObj() {
    return [...this.figureObjects, ...this.backgroundObjects, this.mainStageObject];
  }

  /**
   * 根据 key 删除舞台上的对象
   * @param key
   */
  public removeStageObjectByKey(key: string) {
    // 退场动画会先把原立绘改名为 *-off 再调用本方法释放原槽位，因此记录需无条件按原 key 清理。
    const recordIndex = this.live2dFigureRecorder.findIndex((e) => e.target === key);
    if (recordIndex >= 0) {
      this.live2dFigureRecorder.splice(recordIndex, 1);
    }
    const indexFig = this.figureObjects.findIndex((e) => e.key === key);
    const indexBg = this.backgroundObjects.findIndex((e) => e.key === key);
    if (indexFig >= 0) {
      const bgSprite = this.figureObjects[indexFig];
      if (bgSprite.pixiContainer)
        for (const element of bgSprite.pixiContainer.children) {
          element.destroy({ children: true });
        }
      if (bgSprite.pixiContainer) {
        bgSprite.pixiContainer.destroy();
        this.figureContainer.removeChild(bgSprite.pixiContainer);
      }
      bgSprite.releaseInstance?.();
      this.assets.release(bgSprite.uuid);
      bgSprite.pixiContainer = null;
      this.figureObjects.splice(indexFig, 1);
      this.notifyTargetReferenceBoxChanged(key);
    }
    if (indexBg >= 0) {
      const bgSprite = this.backgroundObjects[indexBg];
      if (bgSprite.pixiContainer)
        for (const element of bgSprite.pixiContainer.children) {
          element.destroy({ children: true });
        }
      if (bgSprite.pixiContainer) {
        bgSprite.pixiContainer.destroy();
        this.backgroundContainer.removeChild(bgSprite.pixiContainer);
      }
      bgSprite.releaseInstance?.();
      this.assets.release(bgSprite.uuid);
      bgSprite.pixiContainer = null;
      this.backgroundObjects.splice(indexBg, 1);
      this.notifyTargetReferenceBoxChanged(key);
    }
    // /**
    //  * 删掉相关 Effects，因为已经移除了
    //  */
    // const prevEffects = stageStateManager.getViewStageState().effects;
    // const newEffects = __.cloneDeep(prevEffects);
    // const index = newEffects.findIndex((e) => e.target === key);
    // if (index >= 0) {
    //   newEffects.splice(index, 1);
    // }
    // updateCurrentEffects(newEffects);
  }

  public getExtName(url: string) {
    return (url.split(/[?#]/)[0].split('.').pop() ?? 'png').toLowerCase();
  }

  public getFigureMetadataByKey(key: string): IFigureMetadata | undefined {
    return stageStateManager.getViewStageState().figureMetaData[key];
  }

  public loadStageAsset(stageUuid: string, setup: () => void | Promise<void>, request?: ResourceRequest) {
    const object = this.getStageObjByUuid(stageUuid);
    if (!object) return;
    request ??= {
      url: object.sourceUrl,
      kind: object.sourceType === 'live2d' || object.sourceType === 'spine' ? object.sourceType : 'texture',
    };
    this.assets.retain(stageUuid, request);
    // 模型实例初始化尚未结束时，即使舞台对象退场，也不能销毁 SDK 正在使用的纹理。
    const pendingOwner = `${stageUuid}:pending:${uuid()}`;
    this.assets.retain(pendingOwner, request);
    const mount = () => (this.getStageObjByUuid(stageUuid) ? setup() : undefined);
    try {
      const operation =
        this.assets.getReady(request) !== undefined
          ? Promise.resolve(mount())
          : this.assets
              .ensureReady(request)
              .catch(() => this.assets.ensureReady(request!))
              .then(mount);
      void operation
        .catch((error) => logger.warn(`舞台资源加载失败：${request!.url}`, error))
        .finally(() => this.assets.release(pendingOwner));
    } catch (error) {
      this.assets.release(pendingOwner);
      logger.warn(`舞台资源挂载失败：${request.url}`, error);
    }
  }

  public updateL2dMotionByKey(target: string, motion: string) {
    const figureTargetIndex = this.live2dFigureRecorder.findIndex((e) => e.target === target);
    if (figureTargetIndex >= 0) {
      this.live2dFigureRecorder[figureTargetIndex].motion = motion;
    } else {
      this.live2dFigureRecorder.push({ target, motion, expression: '', blink: baseBlinkParam, focus: baseFocusParam });
    }
  }

  public updateL2dExpressionByKey(target: string, expression: string) {
    const figureTargetIndex = this.live2dFigureRecorder.findIndex((e) => e.target === target);
    if (figureTargetIndex >= 0) {
      this.live2dFigureRecorder[figureTargetIndex].expression = expression;
    } else {
      this.live2dFigureRecorder.push({ target, motion: '', expression, blink: baseBlinkParam, focus: baseFocusParam });
    }
  }

  public updateL2dBlinkByKey(target: string, blink: BlinkParam) {
    const figureTargetIndex = this.live2dFigureRecorder.findIndex((e) => e.target === target);
    if (figureTargetIndex >= 0) {
      this.live2dFigureRecorder[figureTargetIndex].blink = blink;
    } else {
      this.live2dFigureRecorder.push({ target, motion: '', expression: '', blink, focus: baseFocusParam });
    }
  }

  public updateL2dFocusByKey(target: string, focus: FocusParam) {
    const figureTargetIndex = this.live2dFigureRecorder.findIndex((e) => e.target === target);
    if (figureTargetIndex >= 0) {
      this.live2dFigureRecorder[figureTargetIndex].focus = focus;
    } else {
      this.live2dFigureRecorder.push({ target, motion: '', expression: '', blink: baseBlinkParam, focus });
    }
  }

  public notifyTargetReferenceBoxChanged(target: string): void {
    const waiters = this.referenceBoxWaiters.get(target);
    if (!waiters) {
      return;
    }

    for (const resolve of [...waiters]) {
      resolve();
    }
  }

  public hasStageTransitionSnapshot(): boolean {
    return this.stageTransSprite !== null;
  }

  public captureStageTransitionSnapshot(): void {
    this.clearStageTransitionSnapshot();
    const app = this.currentApp;
    if (!app || WebGAL.gameplay.skipAnimation || WebGAL.gameplay.isFastPreview) return;
    try {
      const renderTexture = PIXI.RenderTexture.create({
        width: this.stageWidth,
        height: this.stageHeight,
        resolution: this.rendererResolution,
      });
      app.renderer.render(this.mainStageContainer, { renderTexture, clear: true });
      const sprite = new PIXI.Sprite(renderTexture);
      sprite.width = this.stageWidth;
      sprite.height = this.stageHeight;
      sprite.zIndex = 999999;
      app.stage.sortableChildren = true;
      app.stage.addChild(sprite);
      this.stageTransRenderTexture = renderTexture;
      this.stageTransSprite = sprite;
      this.requestRender();
    } catch (e) {
      logger.warn('Failed to capture stage transition snapshot', e);
      this.clearStageTransitionSnapshot();
    }
  }

  public playStageTransition(options: {
    duration: number;
    maskFile?: string;
    maskInvert?: boolean;
    maskFeather?: number;
    ease?: string;
  }): void {
    const sprite = this.stageTransSprite;
    if (!sprite) return;
    const duration = Math.max(0, options.duration);
    if (duration <= 0 || WebGAL.gameplay.skipAnimation) {
      this.clearStageTransitionSnapshot();
      return;
    }
    if (this.stageTransTween) {
      this.stageTransTween.stop();
      this.stageTransTween = null;
    }
    const easeFn = resolveMaskEasing(options.ease);
    if (options.maskFile) {
      const maskTex = PIXI.Texture.from(resolveMaskUrl(options.maskFile));
      const maskFilter = new MaskTransitionFilter(
        maskTex,
        this.stageWidth,
        this.stageHeight,
        options.maskInvert ?? false,
        options.maskFeather ?? 0.12,
        true,
      );
      this.stageTransFilter = maskFilter;
      sprite.filters = [maskFilter];
      maskFilter.setProgress(0, maskTex);
      this.requestRender();
      this.stageTransTween = popmotion.animate({
        from: 0,
        to: 1,
        duration,
        ease: easeFn,
        onUpdate: (v) => {
          if (this.stageTransFilter !== maskFilter) return;
          maskFilter.setProgress(v, maskTex);
          this.requestRender();
        },
        onComplete: () => {
          this.clearStageTransitionSnapshot();
        },
      });
    } else {
      sprite.alpha = 1;
      this.requestRender();
      this.stageTransTween = popmotion.animate({
        from: 1,
        to: 0,
        duration,
        ease: easeFn,
        onUpdate: (v) => {
          if (this.stageTransSprite !== sprite) return;
          sprite.alpha = v;
          this.requestRender();
        },
        onComplete: () => {
          this.clearStageTransitionSnapshot();
        },
      });
    }
  }

  public clearStageTransitionSnapshot(): void {
    if (this.stageTransTween) {
      this.stageTransTween.stop();
      this.stageTransTween = null;
    }
    if (this.stageTransSprite) {
      this.stageTransSprite.filters = null;
      this.stageTransSprite.parent?.removeChild(this.stageTransSprite);
      this.stageTransSprite.destroy();
      this.stageTransSprite = null;
    }
    if (this.stageTransFilter) {
      this.stageTransFilter.destroy();
      this.stageTransFilter = null;
    }
    if (this.stageTransRenderTexture) {
      this.stageTransRenderTexture.destroy(true);
      this.stageTransRenderTexture = null;
    }
    this.requestRender();
  }

  private lockStageObject(targetName: string) {
    this.lockTransformTarget.push(targetName);
  }

  private unlockStageObject(targetName: string) {
    const index = this.lockTransformTarget.findIndex((name) => name === targetName);
    if (index >= 0) this.lockTransformTarget.splice(index, 1);
  }

  private createReactiveList<T extends object>(array: T[]): T[] {
    return new Proxy(array, {
      // eslint-disable-next-line max-params
      set: (target, property, value, receiver) => {
        const result = Reflect.set(target, property, value, receiver);
        this.updateTickerStatus();
        return result;
      },
      deleteProperty: (target, property) => {
        const result = Reflect.deleteProperty(target, property);
        this.updateTickerStatus();
        return result;
      },
    });
  }

  private updateTickerStatus() {
    if (this.isTickerUpdatePending) return;
    this.isTickerUpdatePending = true;

    Promise.resolve().then(() => {
      this.isTickerUpdatePending = false;
      const app = this.currentApp;
      if (!app) return;

      const hasActiveAnimations = this.stageAnimations.length > 0;
      const allObjects = [...this.figureObjects, ...this.backgroundObjects];
      const hasDynamicObjects = allObjects.some(
        (obj) =>
          obj.sourceType === 'live2d' ||
          obj.sourceType === 'spine' ||
          obj.sourceType === 'video' ||
          obj.sourceType === 'gif',
      );

      const shouldRun = hasActiveAnimations || hasDynamicObjects;

      if (shouldRun) {
        if (!app.ticker.started) {
          app.ticker.start();
          logger.debug('Ticker: STARTED');
        }
      } else {
        if (app.ticker.started) {
          app.ticker.stop();
          this.currentApp?.render();
          logger.debug('Ticker: STOPPED');
        } else {
          this.requestRender();
        }
      }
    });
  }
}
