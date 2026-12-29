import { createNonePerform, IPerform } from '@/Core/Modules/perform/performInterface';
import { ISentence } from '@/Core/controller/scene/sceneInterface';

/**
 * Kernel control-flow / macro statements are executed synchronously in `scriptExecutor`.
 * These stubs satisfy `SCRIPT_TAG_MAP` registration and remain safe no-ops if invoked directly.
 */
export const controlFlowNoop = (_sentence: ISentence): IPerform => createNonePerform();
