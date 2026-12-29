import { defineWebGALPreset, type WebGALPlugin, type WebGALPreset } from '@webgal/compiler/plugin';
import type { WebGALCloudSyncDefaults } from '@/Core/plugin/defineWebGALGame';
import { videoPlugin } from '../plugins/video';
import { flowchartPlugin } from '../plugins/flowchart';
import { galleryPlugin } from '../plugins/gallery';
import { tipsPlugin } from '../plugins/tips';
import { titleFxPlugin } from '../plugins/title-fx';
import { cloudSyncPlugin } from '../plugins/cloud-sync';

export interface Classic2DPresetOptions {
  readonly video?: boolean;
  readonly flowchart?: boolean;
  readonly gallery?: boolean;
  readonly tips?: boolean;
  readonly titleFx?: boolean;
  readonly cloudSync?: boolean | WebGALCloudSyncDefaults;
}

/**
 * Classic 2D visual novel preset (video, flowchart, gallery, tips, title-fx, cloud-sync).
 * Excludes Live2D, Spine, and Steam so pure 2D games stay lightweight and tree-shaken.
 */
export function classic2DPreset(options: Classic2DPresetOptions = {}): WebGALPreset {
  const plugins: WebGALPlugin<any>[] = [];
  if (options.video !== false) plugins.push(videoPlugin());
  if (options.flowchart !== false) plugins.push(flowchartPlugin());
  if (options.gallery !== false) plugins.push(galleryPlugin());
  if (options.tips !== false) plugins.push(tipsPlugin());
  if (options.titleFx !== false) plugins.push(titleFxPlugin());
  if (options.cloudSync !== false) {
    const cloudOpts = typeof options.cloudSync === 'object' ? options.cloudSync : undefined;
    plugins.push(cloudSyncPlugin(cloudOpts));
  }
  return defineWebGALPreset({
    name: '@webgal/preset-classic-2d',
    version: '0.1.0',
    plugins,
  });
}

export { classic2DPresetManifest } from './manifests';
