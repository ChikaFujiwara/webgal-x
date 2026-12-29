import { StrictMode } from 'react';
import ReactDOM from 'react-dom';
import i18n from 'i18next';
import { initReactI18next, Trans } from 'react-i18next';
import { Provider } from 'react-redux';
import App from './App';
import './index.scss';
import './assets/style/portrait.scss';
import './assets/style/animation.scss';
import 'modern-css-reset/dist/reset.min.css';
import { defaultLanguage, i18nTranslationResources, language } from './config/language';
import { webgalStore } from './store/store';
import {
  getCompiledManifest,
  setCompiledManifest,
  type IWebGALCompiledManifest,
} from './Core/controller/scene/sceneLoader';
import {
  defineWebGALGame,
  type WebGALCloudSyncDefaults,
  type WebGALGameConfig,
} from './Core/plugin/defineWebGALGame';
import { PluginSlot } from './Core/plugin/PluginSlot';
import { registerGameConfigPlugins, setActiveGameConfig } from './Core/vm/vmBootstrap';
import { setPendingCloudSyncDefaults } from './Core/plugin/optionalServices';
import { WebGAL } from './Core/WebGAL';
import { __INFO } from './config/info';
import {
  defineWebGALPreset,
  flattenRuntimePresets,
  type WebGALPlugin,
  type WebGALPreset,
} from '@webgal/compiler/plugin';

export interface IMountWebGALOptions {
  readonly target?: string | Element | null;
  readonly manifest: IWebGALCompiledManifest;
  readonly gameConfig?: WebGALGameConfig;
  readonly presets?: readonly WebGALPreset[];
  readonly plugins?: readonly WebGALPlugin<any>[];
  readonly textLocale?: string;
}

export async function setTextLocale(locale: string): Promise<void> {
  await WebGAL.textTableManager.setLocale(locale);
}

export function configureDefaultCloudSync(cfg?: WebGALCloudSyncDefaults): void {
  if (!cfg) return;
  setPendingCloudSyncDefaults(cfg);
  WebGAL.cloudSync?.configureDefaults(cfg);
}

export function mountWebGAL(options: IMountWebGALOptions): void {
  setCompiledManifest(options.manifest);

  const mergedPresets = [
    ...(options.gameConfig?.presets ?? []),
    ...(options.presets ?? []),
  ];
  const mergedPlugins = [
    ...(options.gameConfig?.plugins ?? []),
    ...(options.plugins ?? []),
  ];
  const mergedConfig: WebGALGameConfig = {
    ...(options.gameConfig ?? {}),
    presets: mergedPresets,
    plugins: mergedPlugins,
    ...(options.textLocale ? { textLocale: options.textLocale } : {}),
  };

  setActiveGameConfig(mergedConfig);
  if (mergedConfig.cloudSync) {
    configureDefaultCloudSync(mergedConfig.cloudSync);
  }
  if (mergedConfig.textLocale) {
    WebGAL.textTableManager.configure({
      locales: options.manifest.textLocales,
      defaultLocale: options.manifest.defaultTextLocale,
      baseUrl: options.manifest.textTableBaseUrl,
      initialLocale: mergedConfig.textLocale,
    });
  }

  // Register plugins & UI slots synchronously before first React render
  registerGameConfigPlugins(mergedConfig);

  if (!i18n.isInitialized) {
    i18n
      .use(initReactI18next)
      .init({
        resources: i18nTranslationResources || {},
        lng: language[defaultLanguage] || 'zhCn',
        fallbackLng: 'zhCn',
        interpolation: {
          escapeValue: false,
        },
      })
      .then(() => console.log('WebGAL i18n Ready!'));
  }

  const container =
    typeof options.target === 'string'
      ? document.querySelector(options.target)
      : (options.target ?? document.querySelector('#root'));

  if (!container) {
    throw new Error('[webgal-engine] Mount target element not found');
  }

  // eslint-disable-next-line react/no-deprecated
  ReactDOM.render(
    <StrictMode>
      <Trans>
        <Provider store={webgalStore}>
          <App />
        </Provider>
      </Trans>
    </StrictMode>,
    container,
  );
}

export {
  defineWebGALGame,
  defineWebGALPreset,
  flattenRuntimePresets,
  PluginSlot,
  setCompiledManifest,
  getCompiledManifest,
  WebGAL,
  __INFO,
};
export type {
  WebGALGameConfig,
  WebGALCloudSyncDefaults,
  IWebGALCompiledManifest,
};
export type {
  WebGALPlugin,
  WebGALPluginManifest,
  WebGALPreset,
  WebGALBuildPreset,
  WebGALBuildPresetShellDefaults,
  ICommandExecContext,
  IPluginCommandRuntime,
  IPluginRuntimeContext,
  IVMResumePayload,
  IPluginPerformLike,
} from '@webgal/compiler/plugin';
export type {
  ICompiledScene,
  IPersistAnchor,
  ISceneTextTable,
  IExternalTextEntry,
  VarScope,
} from '@webgal/compiler/ir';
