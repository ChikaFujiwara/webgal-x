import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { configureDefaultCloudSync } from '@/Core/controller/storage/cloudSync';
import { getPendingCloudSyncDefaults } from '@/Core/plugin/optionalServices';
import type { WebGALCloudSyncDefaults } from '@/Core/plugin/defineWebGALGame';
import { WebGAL } from '@/Core/WebGAL';
import { CloudSyncPanel } from '@/UI/Menu/Options/System/CloudSyncPanel';

export function cloudSyncPlugin(options?: WebGALCloudSyncDefaults): WebGALPlugin {
  return {
    name: '@webgal/plugin-cloud-sync',
    version: '0.1.0',
    uiSlots: {
      'system-cloud-sync': CloudSyncPanel,
    },
    setup() {
      const pending = getPendingCloudSyncDefaults();
      if (pending) {
        configureDefaultCloudSync(pending);
      }
      if (options) {
        configureDefaultCloudSync(options);
      }
      WebGAL.cloudSync = {
        isEnabled: () => true,
        configureDefaults: (cfg) => configureDefaultCloudSync(cfg),
      };
    },
    dispose() {
      WebGAL.cloudSync = null;
    },
  };
}

export { cloudSyncManifest } from './manifest';
