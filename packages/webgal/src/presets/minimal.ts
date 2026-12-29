import { defineWebGALPreset, type WebGALPreset } from '@webgal/compiler/plugin';

/**
 * Minimal pure-2D microkernel preset (zero optional plugins bundled).
 */
export function minimalPreset(): WebGALPreset {
  return defineWebGALPreset({
    name: '@webgal/preset-minimal',
    version: '0.1.0',
    plugins: [],
  });
}

export { minimalPresetManifest } from './manifests';
