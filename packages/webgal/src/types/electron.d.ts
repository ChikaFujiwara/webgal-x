export {};

declare global {
  interface Window {
    __WEBGAL_DEVICE_INFO__?: {
      isIOS: boolean;
      isIOSPhone: boolean;
      isIPad: boolean;
      isAndroid?: boolean;
      isMobile?: boolean;
    };
    __WEBGAL_STAGE_CONFIG__?: {
      stageWidth: number;
      stageHeight: number;
      pillarbox: 'blur' | 'black' | 'none';
      portraitLayout: 'auto' | 'off';
    };
    __WEBGAL_VIEWPORT__?: {
      mode: 'portrait' | 'landscape' | 'menu';
      stageDisplayCssW: number;
      stageDisplayCssH: number;
      scale: number;
    };
    electronFuncs?: {
      steam?: {
        initialize: (appId: string) => boolean | Promise<boolean>;
        unlockAchievement: (achievementId: string) => boolean | Promise<boolean>;
      };
    };
  }
}
