import * as manifest from 'virtual:webgal-manifest';
import './assets/fonts/fonts.css';
import { mountWebGAL } from './lib';
import gameConfig from './game.config';

mountWebGAL({
  target: '#root',
  manifest,
  gameConfig: {
    ...gameConfig,
    cloudSync: {
      endpoint: import.meta.env.VITE_CLOUD_SYNC_ENDPOINT,
      token: import.meta.env.VITE_CLOUD_SYNC_TOKEN,
    },
  },
});
