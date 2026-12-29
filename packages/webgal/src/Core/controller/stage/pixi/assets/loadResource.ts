import { Texture } from 'pixi.js';
import { WebGAL } from '@/Core/WebGAL';
import { Assets, decodeData } from './assetParsers';
import { LoadDependency, PreparedResource, ResourceRequest } from './resourceTypes';

export async function loadResource(request: ResourceRequest, dependency: LoadDependency): Promise<PreparedResource> {
  if (request.kind === 'live2d') {
    if (WebGAL.live2d.loadResources) {
      return WebGAL.live2d.loadResources(request.url, dependency);
    }
    return { value: undefined };
  }
  if (request.kind === 'spine') {
    if (WebGAL.spine.loadResources) {
      return WebGAL.spine.loadResources(request.url, dependency);
    }
    throw new Error('Spine 未启用，请显式加载 @webgal/plugin-spine 插件并配置运行时');
  }
  if (request.kind === 'character') {
    const { loadCharacterResources } = await import('./characterAssets');
    return loadCharacterResources(request.url, { preset: request.preset, components: request.components }, dependency);
  }
  // 直接使用 loader：AssetManager 已按 kind + URL 管理条目，不需要 Resolver 的别名表。
  const loaded = await Assets.loader.load({ src: request.url, data: { webgalKind: request.kind } });
  const value = loaded instanceof Texture ? loaded : decodeData(loaded, request.kind);
  return {
    value,
    textures: value instanceof Texture ? [value] : [],
    dispose: () => Assets.loader.unload(request.url),
  };
}
