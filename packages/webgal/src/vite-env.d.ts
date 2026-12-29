/// <reference types="vite/client" />
/// <reference types="unplugin-info/client" />
/// <reference path="../../vite-plugin-webgal/client.d.ts" />

interface ImportMetaEnv {
  readonly VITE_CLOUD_SYNC_ENDPOINT?: string;
  readonly VITE_CLOUD_SYNC_TOKEN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
