/**
 * Optional runtime parser plugin.
 * Only bundled into the browser app when explicitly imported & registered in `game.config.ts`.
 */
import SceneParserPkg, { ADD_NEXT_ARG_LIST, SCRIPT_CONFIG } from 'webgal-parser';
import type { IRuntimeSceneParserProvider, WebGALPlugin } from '@webgal/compiler/plugin';

const SceneParser: typeof SceneParserPkg =
  typeof SceneParserPkg === 'function' ? SceneParserPkg : (SceneParserPkg as unknown as { default: typeof SceneParserPkg }).default;

export interface RuntimeParserPluginOptions {
  assetSetter?: (fileName: string, assetType: number) => string;
  scriptConfig?: Array<{ scriptString: string; scriptType: number }>;
  addNextArgList?: number[];
}

const defaultAssetSetter = (fileName: string, assetType: number): string => {
  if (/^https?:\/\//.test(fileName)) return fileName;
  switch (assetType) {
    case 0:
      return `./game/background/${fileName}`;
    case 1:
      return `./game/bgm/${fileName}`;
    case 2:
      return `./game/figure/${fileName}`;
    case 3:
      return `./game/scene/${fileName}`;
    case 5:
      return `./game/vocal/${fileName}`;
    case 6:
      return `./game/video/${fileName}`;
    default:
      return '';
  }
};

export function createRuntimeSceneParserProvider(
  options: RuntimeParserPluginOptions = {},
): IRuntimeSceneParserProvider {
  const parser = new SceneParser(
    undefined,
    (options.assetSetter ?? defaultAssetSetter) as any,
    options.addNextArgList ?? ADD_NEXT_ARG_LIST,
    options.scriptConfig ?? SCRIPT_CONFIG,
  );

  return {
    parseScene(rawScene: string, sceneName: string, sceneUrl: string) {
      return parser.parse(rawScene, sceneName, sceneUrl);
    },
    parseConfig(rawConfig: string) {
      return parser.parseConfig(rawConfig);
    },
  };
}

export function runtimeParserPlugin(options: RuntimeParserPluginOptions = {}): WebGALPlugin {
  return {
    name: '@webgal/plugin-runtime-parser',
    version: '0.1.0',
    setup(ctx) {
      ctx.registerRuntimeParser(createRuntimeSceneParserProvider(options));
    },
  };
}
