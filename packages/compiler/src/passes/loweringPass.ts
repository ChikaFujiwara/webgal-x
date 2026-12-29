/**
 * Lowering + peephole optimization pass: H-IR -> flat IR + sparse JS expression array + SourceMap.
 */
import {
  ICompiledChoiceOption,
  ICompiledInstruction,
  ICompiledSceneJSON,
  IExternalTextEntry,
  ISceneSourceMap,
  ISceneTextTable,
  ISourceMapFrame,
  IStaticAssetRef,
  InstrFlags,
  OpCode,
} from '../ir/types.js';
import type { WebGALPluginManifest } from '../ir/plugin.js';
import { ConstPoolBuilder, encodeInstructionTuple } from '../ir/codec.js';
import type { HIRArgValue, HIRMacroDefNode, HIRNode, HIRScene } from '../hir/types.js';
import {
  compileExpression,
  compileInterpolatedString,
  compileSetVarValue,
  isDynamicExpressionSyntax,
} from '../codegen/exprCompiler.js';

export interface IExternalTextOptions {
  enabled: boolean;
  defaultLocale?: string;
  stripInlineText?: boolean;
}

export interface ILoweringOptions {
  manifests?: readonly WebGALPluginManifest[];
  globalConsts?: Readonly<Record<string, unknown>>;
  propagatedAssets?: readonly IStaticAssetRef[];
  dev?: boolean;
  externalText?: IExternalTextOptions;
}

export interface ILoweringResult {
  sceneJson: ICompiledSceneJSON;
  exprCodes: string[];
  sourceMap?: ISceneSourceMap;
  textTable?: ISceneTextTable;
  /** Raw lowered instructions before tuple encoding (useful for validator). */
  instructions: ICompiledInstruction[];
  /** Parallel source span stack per lowered instruction index. */
  spanStacks: Array<readonly ISourceMapFrame[]>;
  /** Unresolved static jumpLabel references for validator diagnostics. */
  unresolvedJumps: Array<{ target: string; spanStack: readonly ISourceMapFrame[] }>;
  /** Dynamic expression references (assets/jumps/scenes) for warning diagnostics. */
  dynamicRefs: Array<{
    kind: 'asset' | 'jump' | 'scene';
    value: string;
    spanStack: readonly ISourceMapFrame[];
  }>;
  /** Scene expression compilation errors. */
  exprErrors: Array<{ message: string; spanStack: readonly ISourceMapFrame[] }>;
}

type Mutable<T> = { -readonly [P in keyof T]: T[P] };

interface TempInstr extends Mutable<ICompiledInstruction> {
  spanStack: readonly ISourceMapFrame[];
  /** Internal marker for resolving label names -> PC during peephole. */
  _labelName?: string;
  _hygienicLabel?: boolean;
  _staticJumpLabel?: string;
  _isSay?: boolean;
}

const BUILTIN_AUTO_NEXT_CMDS = new Set([
  'bgm',
  'pixiPerform',
  'pixiInit',
  'miniAvatar',
  'label',
  'setVar',
  'beginTrans',
  'unlockCg',
  'unlockBgm',
  'filmMode',
  'playEffect',
  'setTransition',
  'applyStyle',
  'callSteam',
]);

function collectPureFunctions(manifests: readonly WebGALPluginManifest[] = []): Record<string, (...args: any[]) => unknown> {
  const out: Record<string, (...args: any[]) => unknown> = {};
  for (const m of manifests) {
    if (m.pureExprFunctions) {
      Object.assign(out, m.pureExprFunctions);
    }
  }
  return out;
}

function collectContentAssetTypes(
  manifests: readonly WebGALPluginManifest[] = [],
): Map<string, 'background' | 'bgm' | 'figure' | 'vocal' | 'se' | 'video' | 'scene'> {
  const out = new Map<string, 'background' | 'bgm' | 'figure' | 'vocal' | 'se' | 'video' | 'scene'>();
  for (const m of manifests) {
    if (!m.commands) continue;
    for (const [cmdName, schema] of Object.entries(m.commands)) {
      if (schema.contentAssetType) {
        out.set(cmdName, schema.contentAssetType);
      }
    }
  }
  return out;
}

/**
 * Replaces `{KEY}` tokens only when `KEY` is a compile-time constant in `constEnv`,
 * leaving runtime `{var}` placeholders untouched for external text tables.
 */
function foldConstsInTemplate(text: string, constEnv: Readonly<Record<string, unknown>>): string {
  if (!text.includes('{')) return text;
  return text.replace(/(?<!\\)\{([A-Za-z_$][\w$.]*)\}/g, (match, key: string) => {
    if (Object.prototype.hasOwnProperty.call(constEnv, key)) {
      return String(constEnv[key]);
    }
    return match;
  });
}

function isExternalUrl(value: string): boolean {
  return /^https?:\/\//.test(value);
}

function toAssetUrl(fileName: string, type: string): string {
  if (!fileName || fileName === 'none') return '';
  if (isExternalUrl(fileName) || fileName.startsWith('./game/')) return fileName;
  return `./game/${type}/${fileName}`;
}

export function lowerHIRScene(scene: HIRScene, options: ILoweringOptions = {}): ILoweringResult {
  const pureFunctions = collectPureFunctions(options.manifests);
  const contentAssetTypes = collectContentAssetTypes(options.manifests);
  const externalTextEnabled = Boolean(options.externalText?.enabled);
  const stripInlineText = externalTextEnabled && options.externalText?.stripInlineText !== false;
  const textEntries: Record<string, IExternalTextEntry> = {};
  let sayTextIdx = 0;
  let chooseTextIdx = 0;
  const constEnv: Record<string, unknown> = {
    ...(options.globalConsts ?? {}),
    ...scene.consts,
  };

  const exprCodes: string[] = [];
  const exprErrors: Array<{ message: string; spanStack: readonly ISourceMapFrame[] }> = [];
  const dynamicRefs: Array<{ kind: 'asset' | 'jump' | 'scene'; value: string; spanStack: readonly ISourceMapFrame[] }> = [];
  const assets: IStaticAssetRef[] = [...(options.propagatedAssets ?? [])];
  const subScenesSet = new Set<string>();

  const registerExpr = (code: string): number => {
    const idx = exprCodes.length;
    exprCodes.push(code);
    return idx;
  };

  const safeCompileExpr = (source: string, spanStack: readonly ISourceMapFrame[]) => {
    try {
      return compileExpression(source, { constEnv, pureFunctions });
    } catch (e) {
      exprErrors.push({ message: (e as Error).message, spanStack });
      return { isConst: true as const, value: false };
    }
  };

  const safeCompileSetVar = (source: string, spanStack: readonly ISourceMapFrame[]) => {
    try {
      return compileSetVarValue(source, { constEnv, pureFunctions });
    } catch (e) {
      exprErrors.push({ message: (e as Error).message, spanStack });
      return { isConst: true as const, value: source };
    }
  };

  const instrs: TempInstr[] = [];
  let pendingCheckpoint: string | undefined;

  const push = (t: TempInstr) => {
    if (pendingCheckpoint !== undefined && t.checkpointId === undefined) {
      t.checkpointId = pendingCheckpoint;
      pendingCheckpoint = undefined;
    }
    instrs.push(t);
  };

  const compileWhen = (whenExpr: string | undefined, spanStack: readonly ISourceMapFrame[]): { skip: boolean; whenIdx?: number } => {
    if (!whenExpr) return { skip: false };
    const compiled = safeCompileExpr(whenExpr, spanStack);
    if (compiled.isConst) {
      return compiled.value ? { skip: false } : { skip: true };
    }
    return { skip: false, whenIdx: registerExpr(compiled.code) };
  };

  const compileArgs = (
    rawContent: string,
    rawArgs: Record<string, HIRArgValue>,
    spanStack: readonly ISourceMapFrame[],
    skipKeys?: ReadonlySet<string>,
  ): {
    staticArgs: Record<string, unknown>;
    evalIdx?: number;
    hasDynamic: boolean;
  } => {
    const staticArgs: Record<string, unknown> = {};
    const dynamicFields: Array<{ key: string; exprBody: string }> = [];

    if (!skipKeys?.has('content')) {
      const contentRes = compileInterpolatedString(rawContent, constEnv);
      if (contentRes.isConst) {
        staticArgs.content = contentRes.value;
      } else {
        dynamicFields.push({ key: 'content', exprBody: contentRes.code.replace(/^\(ctx\)\s*=>\s*/, '') });
      }
    }

    for (const [k, v] of Object.entries(rawArgs)) {
      if (k === 'when' || skipKeys?.has(k)) continue;
      if (typeof v === 'string') {
        const res = compileInterpolatedString(v, constEnv);
        if (res.isConst) {
          staticArgs[k] = res.value;
        } else {
          dynamicFields.push({ key: k, exprBody: res.code.replace(/^\(ctx\)\s*=>\s*/, '') });
        }
      } else {
        staticArgs[k] = v;
      }
    }

    if (dynamicFields.length === 0) {
      return { staticArgs, hasDynamic: false };
    }

    const bodyProps = dynamicFields.map((f) => `${JSON.stringify(f.key)}: ${f.exprBody}`).join(', ');
    const evalIdx = registerExpr(`(ctx) => ({ ${bodyProps} })`);
    return { staticArgs, evalIdx, hasDynamic: true };
  };

  const recordAssetsAndScenes = (
    cmdName: string,
    staticArgs: Record<string, unknown>,
    hasDynamicContent: boolean,
    rawContent: string,
    rawArgs: Record<string, HIRArgValue>,
    spanStack: readonly ISourceMapFrame[],
  ) => {
    const contentStr = typeof staticArgs.content === 'string' ? staticArgs.content : '';
    const lineNumber = spanStack[0]?.line ? spanStack[0].line - 1 : 0;

    if (cmdName === 'changeBg' || cmdName === 'unlockCg') {
      if (hasDynamicContent) {
        dynamicRefs.push({ kind: 'asset', value: rawContent, spanStack });
      } else if (contentStr && contentStr !== 'none' && !isExternalUrl(contentStr)) {
        assets.push({ name: contentStr, type: 'background', url: toAssetUrl(contentStr, 'background'), lineNumber });
      }
    } else if (cmdName === 'changeFigure' || cmdName === 'changeFigureDiff' || cmdName === 'miniAvatar') {
      if (hasDynamicContent) {
        dynamicRefs.push({ kind: 'asset', value: rawContent, spanStack });
      } else if (contentStr && contentStr !== 'none' && !isExternalUrl(contentStr)) {
        assets.push({ name: contentStr, type: 'figure', url: toAssetUrl(contentStr, 'figure'), lineNumber });
      }
    } else if (cmdName === 'bgm' || cmdName === 'unlockBgm') {
      if (hasDynamicContent) {
        dynamicRefs.push({ kind: 'asset', value: rawContent, spanStack });
      } else if (contentStr && contentStr !== 'none' && !isExternalUrl(contentStr)) {
        assets.push({ name: contentStr, type: 'bgm', url: toAssetUrl(contentStr, 'bgm'), lineNumber });
      }
    } else if (cmdName === 'playVideo') {
      if (hasDynamicContent) {
        dynamicRefs.push({ kind: 'asset', value: rawContent, spanStack });
      } else if (contentStr && contentStr !== 'none' && !isExternalUrl(contentStr)) {
        assets.push({ name: contentStr, type: 'video', url: toAssetUrl(contentStr, 'video'), lineNumber });
      }
    } else if (cmdName === 'playEffect') {
      if (hasDynamicContent) {
        dynamicRefs.push({ kind: 'asset', value: rawContent, spanStack });
      } else if (contentStr && contentStr !== 'none' && !isExternalUrl(contentStr)) {
        const assetType = contentStr.startsWith('./game/se/') || contentStr.startsWith('se/') ? 'se' : 'vocal';
        assets.push({ name: contentStr, type: assetType, url: toAssetUrl(contentStr, assetType), lineNumber });
      }
    } else if (cmdName === 'changeScene' || cmdName === 'callScene') {
      if (hasDynamicContent) {
        dynamicRefs.push({ kind: 'scene', value: rawContent, spanStack });
      } else if (contentStr && contentStr !== 'none') {
        subScenesSet.add(contentStr);
      }
    } else {
      const declaredType = contentAssetTypes.get(cmdName);
      if (declaredType) {
        if (hasDynamicContent) {
          dynamicRefs.push({ kind: declaredType === 'scene' ? 'scene' : 'asset', value: rawContent, spanStack });
        } else if (contentStr && contentStr !== 'none') {
          if (declaredType === 'scene') {
            subScenesSet.add(contentStr);
          } else if (!isExternalUrl(contentStr)) {
            const effectiveType =
              declaredType === 'vocal' && (contentStr.startsWith('./game/se/') || contentStr.startsWith('se/'))
                ? 'se'
                : declaredType;
            assets.push({ name: contentStr, type: effectiveType, url: toAssetUrl(contentStr, effectiveType), lineNumber });
          }
        }
      }
    }

    // Vocal arg on say
    const rawVocal = rawArgs.vocal;
    if (typeof rawVocal === 'string' && rawVocal && rawVocal !== 'none') {
      if (isDynamicExpressionSyntax(rawVocal)) {
        dynamicRefs.push({ kind: 'asset', value: rawVocal, spanStack });
      } else if (!isExternalUrl(rawVocal)) {
        const staticVocal = typeof staticArgs.vocal === 'string' ? staticArgs.vocal : rawVocal;
        assets.push({ name: staticVocal, type: 'vocal', url: toAssetUrl(staticVocal, 'vocal'), lineNumber });
      }
    }
  };

  const lowerNodes = (nodes: readonly HIRNode[]) => {
    for (const node of nodes) {
      if (node.kind === 'constDef' || node.kind === 'nop') {
        continue;
      }

      if (node.kind === 'checkpoint') {
        pendingCheckpoint = node.id;
        continue;
      }

      if (node.kind === 'label') {
        push({
          op: OpCode.NOP,
          flags: InstrFlags.NONE,
          _labelName: node.name,
          _hygienicLabel: node.hygienic,
          checkpointId: node.checkpointId,
          sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
          spanStack: node.spanStack,
        });
        continue;
      }

      if (node.kind === 'jumpLabel') {
        const { skip, whenIdx } = compileWhen(node.when, node.spanStack);
        if (skip) continue;

        const targetRes = compileInterpolatedString(node.target, constEnv);
        if (targetRes.isConst) {
          push({
            op: OpCode.JUMP_STATIC,
            flags: whenIdx !== undefined ? InstrFlags.HAS_DYNAMIC : InstrFlags.NONE,
            _staticJumpLabel: String(targetRes.value).trim(),
            whenIdx,
            checkpointId: node.checkpointId,
            sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
            spanStack: node.spanStack,
          });
        } else {
          dynamicRefs.push({ kind: 'jump', value: node.target, spanStack: node.spanStack });
          push({
            op: OpCode.JUMP_DYNAMIC,
            flags: InstrFlags.HAS_DYNAMIC,
            targetExprIdx: registerExpr(targetRes.code),
            whenIdx,
            checkpointId: node.checkpointId,
            sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
            spanStack: node.spanStack,
          });
        }
        continue;
      }

      if (node.kind === 'waitPerform') {
        const { skip, whenIdx } = compileWhen(node.when, node.spanStack);
        if (skip) continue;
        const targetRes = compileInterpolatedString(node.target, constEnv);
        const flags =
          (node.canSkip ? InstrFlags.CAN_SKIP : InstrFlags.NONE) |
          (targetRes.isConst && whenIdx === undefined ? InstrFlags.NONE : InstrFlags.HAS_DYNAMIC);
        push({
          op: OpCode.WAIT_PERFORM,
          flags,
          ...(targetRes.isConst ? { waitTarget: String(targetRes.value) } : { targetExprIdx: registerExpr(targetRes.code) }),
          canSkip: node.canSkip ?? false,
          whenIdx,
          checkpointId: node.checkpointId,
          sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
          spanStack: node.spanStack,
        });
        continue;
      }

      if (node.kind === 'setVar') {
        const { skip, whenIdx } = compileWhen(node.when, node.spanStack);
        if (skip) continue;
        const valRes = safeCompileSetVar(node.valueExpr, node.spanStack);
        if (valRes.isConst) {
          push({
            op: OpCode.SET_VAR,
            flags: InstrFlags.AUTO_NEXT | (whenIdx !== undefined ? InstrFlags.HAS_DYNAMIC : InstrFlags.NONE),
            varKey: node.key,
            varScope: node.scope,
            staticArgs: { value: valRes.value },
            whenIdx,
            checkpointId: node.checkpointId,
            sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
            spanStack: node.spanStack,
          });
        } else {
          push({
            op: OpCode.SET_VAR,
            flags: InstrFlags.AUTO_NEXT | InstrFlags.HAS_DYNAMIC,
            varKey: node.key,
            varScope: node.scope,
            evalIdx: registerExpr(valRes.code),
            whenIdx,
            checkpointId: node.checkpointId,
            sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
            spanStack: node.spanStack,
          });
        }
        continue;
      }

      if (node.kind === 'if') {
        const ifCond = safeCompileExpr(node.cond, node.spanStack);
        // Constant folding when there are no elseif branches or single constant condition
        if (ifCond.isConst && node.elseIfBranches.length === 0) {
          lowerNodes(ifCond.value ? node.thenBody : node.elseBody);
          continue;
        }

        const ifIdx = instrs.length;
        const ifTemp: TempInstr = {
          op: OpCode.IF,
          flags: ifCond.isConst ? InstrFlags.NONE : InstrFlags.HAS_DYNAMIC,
          ...(ifCond.isConst ? { staticArgs: { cond: Boolean(ifCond.value) } } : { condIdx: registerExpr(ifCond.code) }),
          checkpointId: node.checkpointId,
          sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
          spanStack: node.spanStack,
        };
        push(ifTemp);
        const branchChain: TempInstr[] = [ifTemp];

        lowerNodes(node.thenBody);

        for (const br of node.elseIfBranches) {
          const brCond = safeCompileExpr(br.cond, br.spanStack);
          const brIdx = instrs.length;
          const prev = branchChain[branchChain.length - 1];
          prev.branchNext = brIdx;
          const brTemp: TempInstr = {
            op: OpCode.ELSEIF,
            flags: brCond.isConst ? InstrFlags.NONE : InstrFlags.HAS_DYNAMIC,
            ...(brCond.isConst ? { staticArgs: { cond: Boolean(brCond.value) } } : { condIdx: registerExpr(brCond.code) }),
            sourceLine: br.spanStack[0]?.line ? br.spanStack[0].line - 1 : undefined,
            spanStack: br.spanStack,
          };
          push(brTemp);
          branchChain.push(brTemp);
          lowerNodes(br.body);
        }

        if (node.elseBody.length > 0) {
          const elseIdx = instrs.length;
          branchChain[branchChain.length - 1].branchNext = elseIdx;
          const elseTemp: TempInstr = {
            op: OpCode.ELSE,
            flags: InstrFlags.NONE,
            spanStack: node.spanStack,
          };
          push(elseTemp);
          branchChain.push(elseTemp);
          lowerNodes(node.elseBody);
        }

        const endIdx = instrs.length;
        branchChain[branchChain.length - 1].branchNext = endIdx;
        for (const item of branchChain) {
          item.blockEnd = endIdx;
        }
        push({
          op: OpCode.ENDIF,
          flags: InstrFlags.NONE,
          spanStack: node.endSpanStack ?? node.spanStack,
        });
        continue;
      }

      if (node.kind === 'while') {
        const wCond = safeCompileExpr(node.cond, node.spanStack);
        if (wCond.isConst && !wCond.value) {
          // Dead loop elimination
          continue;
        }
        const whileIdx = instrs.length;
        const whileTemp: TempInstr = {
          op: OpCode.WHILE,
          flags: wCond.isConst ? InstrFlags.NONE : InstrFlags.HAS_DYNAMIC,
          ...(wCond.isConst ? { staticArgs: { cond: Boolean(wCond.value) } } : { condIdx: registerExpr(wCond.code) }),
          checkpointId: node.checkpointId,
          sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
          spanStack: node.spanStack,
        };
        push(whileTemp);
        lowerNodes(node.body);
        const endWhileIdx = instrs.length;
        whileTemp.blockEnd = endWhileIdx;
        push({
          op: OpCode.END_WHILE,
          flags: InstrFlags.NONE,
          jumpTarget: whileIdx,
          spanStack: node.endSpanStack ?? node.spanStack,
        });
        continue;
      }

      if (node.kind === 'callMacro') {
        const { skip, whenIdx } = compileWhen(node.when, node.spanStack);
        if (skip) continue;
        const { staticArgs, evalIdx, hasDynamic } = compileArgs('', node.args, node.spanStack);
        delete staticArgs.content;
        if (node.inheritArgs) staticArgs.inheritArgs = true;
        if (node.writeReturnTo) staticArgs.writeReturnTo = node.writeReturnTo;
        push({
          op: OpCode.CALL_MACRO,
          flags:
            (hasDynamic || whenIdx !== undefined ? InstrFlags.HAS_DYNAMIC : InstrFlags.NONE) |
            (node.next ? InstrFlags.AUTO_NEXT : InstrFlags.NONE),
          macroId: node.name,
          staticArgs,
          evalIdx,
          whenIdx,
          checkpointId: node.checkpointId,
          sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
          spanStack: node.spanStack,
        });
        continue;
      }

      if (node.kind === 'return') {
        const { skip, whenIdx } = compileWhen(node.when, node.spanStack);
        if (skip) continue;
        if (node.valueExpr) {
          const valRes = safeCompileSetVar(node.valueExpr, node.spanStack);
          push({
            op: OpCode.RETURN,
            flags: !valRes.isConst || whenIdx !== undefined ? InstrFlags.HAS_DYNAMIC : InstrFlags.NONE,
            ...(valRes.isConst ? { staticArgs: { value: valRes.value } } : { evalIdx: registerExpr(valRes.code) }),
            whenIdx,
            checkpointId: node.checkpointId,
            sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
            spanStack: node.spanStack,
          });
        } else {
          push({
            op: OpCode.RETURN,
            flags: whenIdx !== undefined ? InstrFlags.HAS_DYNAMIC : InstrFlags.NONE,
            whenIdx,
            checkpointId: node.checkpointId,
            sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
            spanStack: node.spanStack,
          });
        }
        continue;
      }

      if (node.kind === 'cmd') {
        const { skip, whenIdx } = compileWhen(node.when, node.spanStack);
        if (skip) continue;

        let instrTextId: string | undefined = node.textId;
        let skipArgKeys: Set<string> | undefined;

        if (externalTextEnabled && node.cmdName === 'say') {
          instrTextId = node.textId ?? `${scene.sceneId}_s${sayTextIdx++}`;
          const extractedText = foldConstsInTemplate(node.content, constEnv);
          const rawSpeaker = node.args.speaker;
          const extractedSpeaker =
            typeof rawSpeaker === 'string' ? foldConstsInTemplate(rawSpeaker, constEnv) : undefined;
          textEntries[instrTextId] = {
            text: extractedText,
            ...(extractedSpeaker !== undefined ? { speaker: extractedSpeaker } : {}),
          };
          if (stripInlineText) {
            skipArgKeys = new Set(['content', 'speaker']);
          }
        } else if (externalTextEnabled && node.cmdName === 'choose' && node.choices && stripInlineText) {
          skipArgKeys = new Set(['content']);
        }

        const { staticArgs, evalIdx, hasDynamic } = compileArgs(node.content, node.args, node.spanStack, skipArgKeys);
        const hasDynamicContent = isDynamicExpressionSyntax(node.content);
        if (node.commandRaw) {
          staticArgs.commandRaw = node.commandRaw;
        }
        if (node.isPluginCommand) {
          staticArgs.__plugin = true;
        }

        // Peephole: skip consecutive identical beginTrans
        if (node.cmdName === 'beginTrans' && instrs.length > 0 && instrs[instrs.length - 1].cmdName === 'beginTrans') {
          continue;
        }

        recordAssetsAndScenes(node.cmdName, staticArgs, hasDynamicContent, node.content, node.args, node.spanStack);

        let choices: ICompiledChoiceOption[] | undefined;
        let choicesDynamic = false;
        if (node.choices) {
          const cIdx = externalTextEnabled ? chooseTextIdx++ : 0;
          choices = node.choices.map((c, optIdx) => {
            let optTextId: string | undefined = c.textId;
            if (externalTextEnabled) {
              optTextId = c.textId ?? `${scene.sceneId}_c${cIdx}_${optIdx}`;
              const extractedLabel = foldConstsInTemplate(c.label, constEnv);
              const extractedLocked =
                c.lockedText !== undefined ? foldConstsInTemplate(c.lockedText, constEnv) : undefined;
              textEntries[optTextId] = {
                text: extractedLabel,
                ...(extractedLocked !== undefined ? { lockedText: extractedLocked } : {}),
              };
            }

            const opt: {
              textId?: string;
              label?: string;
              lockedText?: string;
              target: string;
              jumpToScene: boolean;
              visibleWhenIdx?: number;
              enabledWhenIdx?: number;
            } = {
              ...(optTextId !== undefined ? { textId: optTextId } : {}),
              ...(!stripInlineText
                ? {
                    label: c.label,
                    ...(c.lockedText !== undefined ? { lockedText: c.lockedText } : {}),
                  }
                : {}),
              target: c.target,
              jumpToScene: c.jumpToScene,
            };
            if (c.jumpToScene && c.target) {
              if (isDynamicExpressionSyntax(c.target)) {
                dynamicRefs.push({ kind: 'scene', value: c.target, spanStack: node.spanStack });
              } else {
                subScenesSet.add(c.target);
              }
            }
            if (c.visibleWhen) {
              const res = safeCompileExpr(c.visibleWhen, node.spanStack);
              if (!res.isConst) {
                opt.visibleWhenIdx = registerExpr(res.code);
                choicesDynamic = true;
              } else if (!res.value) {
                // Static false visibility still compiled cleanly
                opt.visibleWhenIdx = registerExpr('() => false');
                choicesDynamic = true;
              }
            }
            if (c.enabledWhen) {
              const res = safeCompileExpr(c.enabledWhen, node.spanStack);
              if (!res.isConst) {
                opt.enabledWhenIdx = registerExpr(res.code);
                choicesDynamic = true;
              } else if (!res.value) {
                opt.enabledWhenIdx = registerExpr('() => false');
                choicesDynamic = true;
              }
            }
            return opt;
          });
        }

        const isBuiltinAutoNext = BUILTIN_AUTO_NEXT_CMDS.has(node.cmdName) && node.next !== false;
        const flags =
          (hasDynamic || whenIdx !== undefined || choicesDynamic ? InstrFlags.HAS_DYNAMIC : InstrFlags.NONE) |
          (node.next || node.autoNext || isBuiltinAutoNext ? InstrFlags.AUTO_NEXT : InstrFlags.NONE) |
          (node.notend ? InstrFlags.NOT_END : InstrFlags.NONE) |
          (node.blockingInput ? InstrFlags.BLOCKING_INPUT : InstrFlags.NONE);

        push({
          op: OpCode.CALL_CMD,
          flags,
          cmdName: node.cmdName,
          cmdId: node.cmdId,
          ...(instrTextId !== undefined ? { textId: instrTextId } : {}),
          staticArgs,
          evalIdx,
          whenIdx,
          ...(choices ? { choices } : {}),
          _isSay: node.cmdName === 'say',
          checkpointId: node.checkpointId,
          sourceLine: node.spanStack[0]?.line ? node.spanStack[0].line - 1 : undefined,
          spanStack: node.spanStack,
        });
      }
    }
  };

  lowerNodes(scene.body);

  // If a trailing checkpoint had no following instruction, emit a NOP anchor
  if (pendingCheckpoint !== undefined) {
    instrs.push({
      op: OpCode.NOP,
      flags: InstrFlags.NONE,
      checkpointId: pendingCheckpoint,
      spanStack: [{ file: scene.filePath, line: 1 }],
    });
  }

  // --- Peephole Pass: resolve labels, eliminate dead hygienic labels & jump-to-next ---
  const referencedLabels = new Set<string>();
  for (const ins of instrs) {
    if (ins._staticJumpLabel) {
      referencedLabels.add(ins._staticJumpLabel);
    }
    if (ins.choices) {
      for (const c of ins.choices) {
        if (!c.jumpToScene && typeof c.target === 'string') {
          referencedLabels.add(c.target.trim());
        }
      }
    }
  }

  // Build label position map before removing dead hygienic labels
  const rawLabelPos = new Map<string, number>();
  for (let i = 0; i < instrs.length; i++) {
    const lbl = instrs[i]._labelName;
    if (lbl !== undefined) {
      rawLabelPos.set(lbl, i);
    }
  }

  // Mark dead hygienic labels & redundant jump-to-next for removal
  const keptIndices: number[] = [];
  const oldToNew = new Map<number, number>();
  const unresolvedJumps: Array<{ target: string; spanStack: readonly ISourceMapFrame[] }> = [];

  for (let i = 0; i < instrs.length; i++) {
    const ins = instrs[i];
    // Remove unreferenced hygienic labels generated by macro expansion
    if (ins._labelName !== undefined && ins._hygienicLabel && !referencedLabels.has(ins._labelName) && !ins.checkpointId) {
      oldToNew.set(i, keptIndices.length);
      continue;
    }
    // Remove unconditional JUMP_STATIC targeting the very next instruction (i + 1)
    if (
      ins.op === OpCode.JUMP_STATIC &&
      ins.whenIdx === undefined &&
      !ins.checkpointId &&
      ins._staticJumpLabel !== undefined
    ) {
      const targetOld = rawLabelPos.get(ins._staticJumpLabel);
      if (targetOld === i + 1) {
        oldToNew.set(i, keptIndices.length);
        continue;
      }
    }
    oldToNew.set(i, keptIndices.length);
    keptIndices.push(i);
  }

  const remapIdx = (oldIdx: number | undefined): number | undefined => {
    if (oldIdx === undefined) return undefined;
    const mapped = oldToNew.get(oldIdx);
    if (mapped !== undefined) return mapped;
    return keptIndices.length;
  };

  // Emit final flat instructions with labelMap, checkpointMap, nearestLabel, and sayOrdinal
  const labelMap: Record<string, number> = {};
  const checkpointMap: Record<string, number> = {};
  const finalInstructions: ICompiledInstruction[] = [];
  const spanStacks: Array<readonly ISourceMapFrame[]> = [];
  const sourceMapMappings: Record<number, readonly ISourceMapFrame[]> = {};

  let currentLabel: string | undefined;
  let sayOrdinal = 0;

  // First pass: build labelMap
  for (let newIdx = 0; newIdx < keptIndices.length; newIdx++) {
    const ins = instrs[keptIndices[newIdx]];
    if (ins._labelName !== undefined) {
      labelMap[ins._labelName] = newIdx;
    }
    if (ins.checkpointId !== undefined) {
      checkpointMap[ins.checkpointId] = newIdx;
    }
  }

  for (let newIdx = 0; newIdx < keptIndices.length; newIdx++) {
    const ins = instrs[keptIndices[newIdx]];
    if (ins._labelName !== undefined) {
      currentLabel = ins._labelName;
    }

    let jumpTarget = remapIdx(ins.jumpTarget);
    if (ins.op === OpCode.JUMP_STATIC && ins._staticJumpLabel !== undefined) {
      const resolved = labelMap[ins._staticJumpLabel];
      if (resolved === undefined) {
        unresolvedJumps.push({ target: ins._staticJumpLabel, spanStack: ins.spanStack });
      } else {
        jumpTarget = resolved;
      }
    }

    const outInstr: ICompiledInstruction = {
      op: ins.op,
      flags: ins.flags,
      ...(ins._isSay ? { sayOrdinal: sayOrdinal++ } : {}),
      ...(ins.checkpointId !== undefined ? { checkpointId: ins.checkpointId } : {}),
      ...(currentLabel !== undefined ? { nearestLabel: currentLabel } : {}),
      ...(ins.textId !== undefined ? { textId: ins.textId } : {}),
      ...(ins.choices !== undefined ? { choices: ins.choices } : {}),
      ...(ins.whenIdx !== undefined ? { whenIdx: ins.whenIdx } : {}),
      ...(ins.condIdx !== undefined ? { condIdx: ins.condIdx } : {}),
      ...(ins.blockEnd !== undefined ? { blockEnd: remapIdx(ins.blockEnd) } : {}),
      ...(ins.branchNext !== undefined ? { branchNext: remapIdx(ins.branchNext) } : {}),
      ...(jumpTarget !== undefined ? { jumpTarget } : {}),
      ...(ins.targetExprIdx !== undefined ? { targetExprIdx: ins.targetExprIdx } : {}),
      ...(ins.waitTarget !== undefined ? { waitTarget: ins.waitTarget } : {}),
      ...(ins.canSkip !== undefined ? { canSkip: ins.canSkip } : {}),
      ...(ins.macroId !== undefined ? { macroId: ins.macroId } : {}),
      ...(ins.cmdId !== undefined ? { cmdId: ins.cmdId } : {}),
      ...(ins.cmdName !== undefined ? { cmdName: ins.cmdName } : {}),
      ...(ins.varKey !== undefined ? { varKey: ins.varKey } : {}),
      ...(ins.varScope !== undefined ? { varScope: ins.varScope } : {}),
      ...(ins.staticArgs !== undefined ? { staticArgs: ins.staticArgs } : {}),
      ...(ins.evalIdx !== undefined ? { evalIdx: ins.evalIdx } : {}),
      ...(ins.sourceLine !== undefined ? { sourceLine: ins.sourceLine } : {}),
    };

    finalInstructions.push(outInstr);
    spanStacks.push(ins.spanStack);
    if (options.dev) {
      sourceMapMappings[newIdx] = ins.spanStack;
    }
  }

  // Deduplicate assets
  const seenAssets = new Set<string>();
  const dedupedAssets: IStaticAssetRef[] = [];
  for (const a of assets) {
    if (!a.url) continue;
    const key = `${a.type}:${a.url}`;
    if (!seenAssets.has(key)) {
      seenAssets.add(key);
      dedupedAssets.push(a);
    }
  }

  // Encode compact tuples with string constant pool
  const pool = new ConstPoolBuilder();
  const tuples = finalInstructions.map((i) => encodeInstructionTuple(i, pool));

  const dynamicContracts =
    scene.contracts.subScenes.length > 0 || scene.contracts.assets.length > 0
      ? {
          ...(scene.contracts.subScenes.length > 0 ? { subScenes: scene.contracts.subScenes } : {}),
          ...(scene.contracts.assets.length > 0 ? { assets: scene.contracts.assets } : {}),
        }
      : undefined;

  const sceneJson: ICompiledSceneJSON = {
    sceneId: scene.sceneId,
    sceneName: scene.sceneName,
    sceneUrl: scene.sceneUrl,
    labelMap,
    ...(Object.keys(checkpointMap).length > 0 ? { checkpointMap } : {}),
    constPool: pool.toArray(),
    instructions: tuples,
    assets: dedupedAssets,
    subScenes: [...subScenesSet],
    ...(dynamicContracts ? { dynamicContracts } : {}),
  };

  const sourceMap: ISceneSourceMap | undefined = options.dev
    ? { sceneId: scene.sceneId, mappings: sourceMapMappings }
    : undefined;

  const textTable: ISceneTextTable | undefined = externalTextEnabled
    ? {
        sceneId: scene.sceneId,
        locale: options.externalText?.defaultLocale ?? 'default',
        entries: textEntries,
      }
    : undefined;

  return {
    sceneJson,
    exprCodes,
    sourceMap,
    textTable,
    instructions: finalInstructions,
    spanStacks,
    unresolvedJumps,
    dynamicRefs,
    exprErrors,
  };
}

export function lowerMacroToJSON(
  macroKey: string,
  def: HIRMacroDefNode,
  options: ILoweringOptions = {},
): { json: ICompiledSceneJSON & { macroId: string; defaultArgs: Record<string, unknown> }; exprCodes: string[] } {
  const pseudoScene: HIRScene = {
    sceneId: `macro:${macroKey}`,
    sceneName: `@${def.name}`,
    sceneUrl: `macro://aot/${encodeURIComponent(macroKey)}`,
    filePath: def.spanStack[0]?.file ?? macroKey,
    body: def.body,
    macros: [],
    consts: {},
    contracts: { subScenes: [], assets: [] },
  };
  const lowered = lowerHIRScene(pseudoScene, options);
  return {
    json: {
      ...lowered.sceneJson,
      macroId: macroKey,
      defaultArgs: { ...def.defaultArgs },
    },
    exprCodes: lowered.exprCodes,
  };
}
