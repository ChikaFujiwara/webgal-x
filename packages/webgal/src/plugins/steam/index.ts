import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { commandType, type ISentence } from '@/Core/controller/scene/sceneInterface';
import { callSteam } from '@/Core/gameScripts/callSteam';
import { SteamIntegration } from '@/Core/integration/steamIntegration';
import { WebGAL } from '@/Core/WebGAL';

export function steamPlugin(): WebGALPlugin {
  return {
    name: '@webgal/plugin-steam',
    version: '0.1.0',
    commands: {
      callSteam: {
        autoNext: true,
        execute(args) {
          const sentenceArgs: Array<{ key: string; value: string | boolean | number }> = [];
          for (const [k, v] of Object.entries(args)) {
            if (k === 'content' || k === 'commandRaw' || k === '__plugin') continue;
            if (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number') {
              sentenceArgs.push({ key: k, value: v });
            }
          }
          const sentence: ISentence = {
            command: commandType.callSteam,
            commandRaw: typeof args.commandRaw === 'string' ? args.commandRaw : 'callSteam',
            content: typeof args.content === 'string' ? args.content : '',
            args: sentenceArgs,
            sentenceAssets: [],
            subScene: [],
            inlineComment: '',
            isLineBreakHolder: false,
          };
          return callSteam(sentence) as any;
        },
      },
    },
    setup() {
      WebGAL.steam = new SteamIntegration();
    },
    onGameInfoLoaded(gameConfig) {
      if (gameConfig.Steam_AppID !== undefined && gameConfig.Steam_AppID !== '') {
        void WebGAL.steam.initialize(String(gameConfig.Steam_AppID));
      }
    },
  };
}

export { steamManifest } from './manifest';
