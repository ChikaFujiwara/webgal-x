import { commandType, IAsset, IScene, ISentence } from '@/Core/controller/scene/sceneInterface';
import { IGameVar } from '@/Core/Modules/stage/stageInterface';
import { logger } from '@/Core/util/logger';
import { WebGAL } from '@/Core/WebGAL';
import cloneDeep from 'lodash/cloneDeep';
import axios from 'axios';

export interface IMacroDefinition {
  name: string;
  sceneUrl: string;
  ownerSceneUrl: string;
  isGlobal: boolean;
  defaultArgs: IGameVar;
  scene: IScene;
}

const MACRO_GLOBAL_PREFIX = 'macro://global/';
const MACRO_SCENE_PREFIX = 'macro://scene/';
const META_MACRO_ARGS = new Set(['next', 'when', 'continue', 'writeReturnTo', '*', 'inheritArgs']);

export function isMacroSceneUrl(url: string): boolean {
  return url.startsWith(MACRO_GLOBAL_PREFIX) || url.startsWith(MACRO_SCENE_PREFIX);
}

export function getMacroOwnerSceneUrl(macroUrl: string): string | null {
  if (!macroUrl.startsWith(MACRO_SCENE_PREFIX)) {
    return null;
  }
  const rest = macroUrl.slice(MACRO_SCENE_PREFIX.length);
  const slashIdx = rest.indexOf('/');
  if (slashIdx < 0) return null;
  try {
    return decodeURIComponent(rest.slice(0, slashIdx));
  } catch {
    return null;
  }
}

export class MacroManager {
  private globalMacros = new Map<string, IMacroDefinition>();
  private sceneMacros = new Map<string, Map<string, IMacroDefinition>>();
  private macroByUrl = new Map<string, IMacroDefinition>();

  public clearSceneMacros(sceneUrl: string) {
    const existing = this.sceneMacros.get(sceneUrl);
    if (existing) {
      for (const def of existing.values()) {
        this.macroByUrl.delete(def.sceneUrl);
      }
      this.sceneMacros.delete(sceneUrl);
    }
  }

  public clearAll() {
    this.globalMacros.clear();
    this.sceneMacros.clear();
    this.macroByUrl.clear();
  }

  /**
   * Extract and register `macro:<name>; ... endMacro;` blocks from a parsed scene.
   */
  public registerFromScene(scene: IScene, isGlobal = false): number {
    if (!isGlobal && scene.sceneUrl) {
      this.clearSceneMacros(scene.sceneUrl);
    }
    let registered = 0;
    const list = scene.sentenceList;
    for (let i = 0; i < list.length; i++) {
      const sentence = list[i];
      if (sentence.command !== commandType.macro) continue;
      const name = sentence.content.trim();
      if (!name) continue;
      const endIdx = sentence.blockEnd;
      if (endIdx === undefined || endIdx <= i) {
        logger.warn(`Macro '${name}' in '${scene.sceneUrl}' is missing matching endMacro`);
        continue;
      }

      const bodyStart = i + 1;
      const bodySentences = this.rebaseSentences(list.slice(bodyStart, endIdx), bodyStart);
      const assetsList: IAsset[] = [];
      const subSceneList: string[] = [];
      for (const s of bodySentences) {
        for (const a of s.sentenceAssets) assetsList.push(a);
        for (const sub of s.subScene) subSceneList.push(sub);
      }

      const macroUrl = isGlobal
        ? `${MACRO_GLOBAL_PREFIX}${encodeURIComponent(name)}`
        : `${MACRO_SCENE_PREFIX}${encodeURIComponent(scene.sceneUrl)}/${encodeURIComponent(name)}`;

      const defaultArgs: IGameVar = {};
      for (const arg of sentence.args) {
        if (!META_MACRO_ARGS.has(arg.key)) {
          defaultArgs[arg.key] = arg.value;
        }
      }

      const macroScene: IScene = {
        sceneName: `@${name}`,
        sceneUrl: macroUrl,
        sentenceList: bodySentences,
        assetsList,
        subSceneList,
      };

      const def: IMacroDefinition = {
        name,
        sceneUrl: macroUrl,
        ownerSceneUrl: scene.sceneUrl,
        isGlobal,
        defaultArgs,
        scene: macroScene,
      };

      if (isGlobal) {
        this.globalMacros.set(name, def);
      } else {
        let map = this.sceneMacros.get(scene.sceneUrl);
        if (!map) {
          map = new Map();
          this.sceneMacros.set(scene.sceneUrl, map);
        }
        map.set(name, def);
      }
      this.macroByUrl.set(macroUrl, def);
      registered++;
    }
    return registered;
  }

  private rebaseSentences(rawSlice: ISentence[], offset: number): ISentence[] {
    return rawSlice.map((s) => {
      const cloned = cloneDeep(s);
      if (cloned.blockEnd !== undefined) cloned.blockEnd -= offset;
      if (cloned.branchNext !== undefined) cloned.branchNext -= offset;
      if (cloned.jumpTarget !== undefined) cloned.jumpTarget -= offset;
      return cloned;
    });
  }

  public getMacro(name: string, currentSceneUrl?: string): IMacroDefinition | undefined {
    const trimmed = name.trim();
    if (!trimmed) return undefined;

    // 1. If running inside a scene-local macro, check its owner scene first
    if (currentSceneUrl) {
      const ownerUrl = getMacroOwnerSceneUrl(currentSceneUrl);
      if (ownerUrl) {
        const found = this.sceneMacros.get(ownerUrl)?.get(trimmed);
        if (found) return found;
      }
      // 2. Check current scene's local macros
      const foundInCurrent = this.sceneMacros.get(currentSceneUrl)?.get(trimmed);
      if (foundInCurrent) return foundInCurrent;
    }

    // 3. Walk call stack top-down so nested macros see caller scene's local macros
    const stack = WebGAL.sceneManager.sceneData.sceneStack;
    for (let i = stack.length - 1; i >= 0; i--) {
      const entryUrl = stack[i].sceneUrl;
      const ownerUrl = getMacroOwnerSceneUrl(entryUrl) ?? entryUrl;
      const found = this.sceneMacros.get(ownerUrl)?.get(trimmed);
      if (found) return found;
    }

    // 4. Fall back to global macros
    return this.globalMacros.get(trimmed);
  }

  public getMacroSceneByUrl(macroUrl: string): IScene | undefined {
    return this.macroByUrl.get(macroUrl)?.scene;
  }

  /**
   * Ensure a macro scene URL is available (fetching its owner scene if needed after save load).
   */
  public async resolveMacroScene(
    macroUrl: string,
    fetchScene: (url: string) => Promise<string>,
    parseScene: (raw: string, name: string, url: string) => IScene,
  ): Promise<IScene | null> {
    const cached = this.macroByUrl.get(macroUrl);
    if (cached) return cached.scene;

    const ownerUrl = getMacroOwnerSceneUrl(macroUrl);
    if (!ownerUrl) return null;
    try {
      const raw = await fetchScene(ownerUrl);
      const ownerName = ownerUrl.split('/').pop() ?? ownerUrl;
      parseScene(raw, ownerName, ownerUrl);
      return this.macroByUrl.get(macroUrl)?.scene ?? null;
    } catch (e) {
      logger.warn('Failed to resolve scene-local macro owner', { macroUrl, ownerUrl, error: e });
      return null;
    }
  }

  /**
   * Load `./game/macros.txt` (if present) and any extra macro files from `config.txt`.
   */
  public async loadGlobalMacroFiles(
    parseScene: (raw: string, name: string, url: string) => IScene,
    extraFiles: string[] = [],
  ): Promise<void> {
    const candidates = ['./game/macros.txt'];
    for (const f of extraFiles) {
      const trimmed = f.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith('./') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        candidates.push(trimmed);
      } else if (trimmed.includes('/')) {
        candidates.push(`./game/${trimmed}`);
      } else {
        candidates.push(`./game/scene/${trimmed}`);
      }
    }

    for (const url of candidates) {
      try {
        const res = await axios.get(url, { responseType: 'text' });
        if (typeof res.data !== 'string' || res.data.trim() === '') continue;
        const name = url.split('/').pop() ?? url;
        const parsed = parseScene(res.data, name, url);
        const count = this.registerFromScene(parsed, true);
        if (count > 0) {
          logger.info(`Loaded ${count} global macro(s) from ${url}`);
        }
      } catch {
        // Silent ignore when optional macro file does not exist (404)
      }
    }
  }
}
