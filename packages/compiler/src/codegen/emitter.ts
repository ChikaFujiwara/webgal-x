/**
 * Separate artifact emitter:
 * - `scene.ir.json`: compact JSON with string constPool and tuple instructions
 * - `scene.expr.js`: sparse native JS expression closure array
 * - `scene.ir.map`: dev-only macro expansion SourceMap
 */
import type { ICompiledMacroJSON, ICompiledSceneJSON, ISceneSourceMap } from '../ir/types.js';

export interface IEmittedSceneArtifacts {
  sceneId: string;
  irJson: string;
  exprCode: string;
  sourceMapJson?: string;
}

export function emitExprModule(exprCodes: readonly string[]): string {
  if (exprCodes.length === 0) {
    return 'export const exprs = [];\n';
  }
  const lines = exprCodes.map((code, idx) => `  /* ${idx} */ ${code},`);
  return `export const exprs = [\n${lines.join('\n')}\n];\n`;
}

export function emitSceneArtifacts(
  sceneJson: ICompiledSceneJSON,
  exprCodes: readonly string[],
  sourceMap?: ISceneSourceMap,
): IEmittedSceneArtifacts {
  return {
    sceneId: sceneJson.sceneId,
    irJson: JSON.stringify(sceneJson),
    exprCode: emitExprModule(exprCodes),
    ...(sourceMap ? { sourceMapJson: JSON.stringify(sourceMap) } : {}),
  };
}

export function emitMacroTableModule(
  macros: ReadonlyArray<{ json: ICompiledMacroJSON; exprCodes: readonly string[] }>,
): { jsonStr: string; exprModuleCode: string } {
  const jsonPayload = {
    macros: macros.map((m) => m.json),
  };
  const exprArrays = macros.map((m) => {
    if (m.exprCodes.length === 0) {
      return `  ${JSON.stringify(m.json.macroId)}: [],`;
    }
    const items = m.exprCodes.map((c) => `    ${c},`).join('\n');
    return `  ${JSON.stringify(m.json.macroId)}: [\n${items}\n  ],`;
  });
  const exprModuleCode = `export const macroExprs = {\n${exprArrays.join('\n')}\n};\n`;
  return {
    jsonStr: JSON.stringify(jsonPayload),
    exprModuleCode,
  };
}
