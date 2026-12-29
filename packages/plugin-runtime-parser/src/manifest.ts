/**
 * Pure build-time metadata entry for `@webgal/plugin-runtime-parser/manifest`.
 * Zero browser, DOM, Pixi, or `webgal-parser` dependencies.
 */
import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

export const runtimeParserManifest: WebGALPluginManifest = {
  name: '@webgal/plugin-runtime-parser',
  version: '0.1.0',
};
