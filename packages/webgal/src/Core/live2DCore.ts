import { Texture } from 'pixi.js';
import { installLive2dAssetCache } from './controller/stage/pixi/assets/live2dAssetCache';
export { baseBlinkParam, baseFocusParam, type BlinkParam, type FocusParam } from '@/Core/plugin/optionalServices';

export class Live2DCore {
  public isAvailable = false;
  public readonly ready: Promise<void>;

  public Live2DModel: any;
  public SoundManager: any;
  public Config: any;

  public createCubism2Texture?: (texture: Texture) => Texture;
  public reserveCoreMemory?: (size: number) => void;

  // 临时记录未初始化前的数据
  // 旧版表情混合模式
  private _legacyExpressionBlendMode = false;
  public get legacyExpressionBlendMode() {
    return this._legacyExpressionBlendMode;
  }
  public set legacyExpressionBlendMode(value: boolean) {
    this._legacyExpressionBlendMode = value;
    if (this.isAvailable) {
      this.Config.legacyExpressionBlendMode = value;
    }
  }

  // CubismCore预留堆内存容量，单位MB；PLDW的对应API的单位是byte
  private _cubismMemoryReservedSize = 32
  public get CubismMemoryReservedSize() {
    return this._cubismMemoryReservedSize;
  }
  public set CubismMemoryReservedSize(size: number) {
    this._cubismMemoryReservedSize = size;
    if (this.isAvailable && this.reserveCoreMemory) {
      this.reserveCoreMemory(this.CubismMemoryReservedSize * 1024 * 1024);
    }
  }

  public constructor() {
    this.ready = this.initLive2D();
  }

  public initLive2D() {
    const live2dPromise = (window as unknown as { live2dPromise?: Promise<[boolean, boolean]> }).live2dPromise;
    if (!live2dPromise) {
      this.isAvailable = false;
      return Promise.resolve();
    }
    return live2dPromise
      .then(async ([live2d2dAvailable, live2d4Available]) => {
        const _isAvailable = live2d2dAvailable && live2d4Available;
        if (!_isAvailable) {
          console.warn('live2d plugin load failed');
          return;
        }
        const {
          Live2DModel,
          SoundManager,
          config,
          Live2DLoader,
          ModelSettings,
          createCubism2Texture,
          reserveCoreMemory,
        } = await import('pixi-live2d-display-webgal');
        installLive2dAssetCache({ Live2DLoader, ModelSettings });
        this.Live2DModel = Live2DModel;
        this.SoundManager = SoundManager;
        this.Config = config;
        this.isAvailable = true;
        this.createCubism2Texture = createCubism2Texture;
        this.reserveCoreMemory = reserveCoreMemory;
        console.log('Live2D plugin load success');
        this.initConfig();
        if (this.reserveCoreMemory) {
          this.reserveCoreMemory(this.CubismMemoryReservedSize * 1024 * 1024);
        }
      })
      .catch((error) => {
        this.isAvailable = false;
        console.warn('Live2D plugin load failed', error);
      })
      .finally(() => {
        // @ts-expect-error live2dPromise is a global variable
        delete window.live2dPromise;
      });
  }

  /** 初始化配置 */
  private initConfig() {
    this.Config.legacyExpressionBlendMode = this._legacyExpressionBlendMode;
  }
}
