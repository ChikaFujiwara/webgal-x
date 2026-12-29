import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { commandType, type ISentence } from '@/Core/controller/scene/sceneInterface';
import { playVideo } from '@/Core/gameScripts/playVideo';
import { assetSetter, fileType } from '@/Core/util/gameAssetsAccess/assetSetter';

function normalizeVideoContent(raw: unknown): string {
  const str = typeof raw === 'string' ? raw : '';
  if (!str || str === 'none' || str.startsWith('./game/') || /^https?:\/\//.test(str)) {
    return str;
  }
  return assetSetter(str, fileType.video);
}

export function videoPlugin(): WebGALPlugin {
  return {
    name: '@webgal/plugin-video',
    version: '0.1.0',
    commands: {
      playVideo: {
        execute(args) {
          const sentenceArgs: Array<{ key: string; value: string | boolean | number }> = [];
          for (const [k, v] of Object.entries(args)) {
            if (k === 'content' || k === 'commandRaw' || k === '__plugin') continue;
            if (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number') {
              sentenceArgs.push({ key: k, value: v });
            }
          }
          const sentence: ISentence = {
            command: commandType.video,
            commandRaw: typeof args.commandRaw === 'string' ? args.commandRaw : 'playVideo',
            content: normalizeVideoContent(args.content),
            args: sentenceArgs,
            sentenceAssets: [],
            subScene: [],
            inlineComment: '',
            isLineBreakHolder: false,
          };
          return playVideo(sentence) as any;
        },
      },
    },
  };
}

export { videoManifest } from './manifest';
