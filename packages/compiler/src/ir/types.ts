/**
 * Zero-dependency WebGAL IR, VM state, scope, and anchor contracts.
 * Shared between the Node.js AOT compiler and the browser microkernel VM.
 */

export enum OpCode {
  NOP = 0,
  CALL_CMD = 1,
  SET_VAR = 2,
  JUMP_STATIC = 3,
  JUMP_DYNAMIC = 4,
  WAIT_PERFORM = 5,
  IF = 101,
  ELSEIF = 102,
  ELSE = 103,
  ENDIF = 104,
  WHILE = 105,
  END_WHILE = 106,
  CALL_MACRO = 110,
  RETURN = 111,
}

export const InstrFlags = {
  NONE: 0,
  HAS_DYNAMIC: 1 << 0,
  AUTO_NEXT: 1 << 1,
  NOT_END: 1 << 2,
  BLOCKING_INPUT: 1 << 3,
  CAN_SKIP: 1 << 4,
} as const;

export type VarScope = 'local' | 'temp' | 'stage' | 'global';

export type VMState =
  | 'IDLE'
  | 'RUNNING'
  | 'SUSPENDED_INPUT'
  | 'SUSPENDED_PERFORM'
  | 'WAITING_IO';

export interface IStageQueryFigureInfo {
  readonly x: number;
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly opacity: number;
  readonly src: string;
}

export interface IStageQueryBgInfo {
  readonly src: string;
  readonly x: number;
  readonly y: number;
  readonly scaleX: number;
  readonly scaleY: number;
}

export interface IStageQueryContext {
  exists(target: string): boolean;
  figure(id: string): Readonly<IStageQueryFigureInfo> | undefined;
  bg(): Readonly<IStageQueryBgInfo> | undefined;
  layerVisible(id: string): boolean;
}

export interface IEvalContext {
  get(name: string): unknown;
  str(name: string): string;
  prop(obj: unknown, key: unknown): unknown;
  readonly stage: IStageQueryContext;
  readonly fn: Record<string, (...args: any[]) => unknown>;
}

export type ExprFn<T = unknown> = (ctx: IEvalContext) => T;

export interface ICompiledChoiceOption {
  readonly textId?: string;
  readonly label?: string;
  readonly lockedText?: string;
  readonly target?: number | string;
  readonly jumpToScene?: boolean;
  readonly visibleWhenIdx?: number;
  readonly enabledWhenIdx?: number;
}

export interface ICompiledInstruction {
  readonly op: OpCode;
  readonly flags: number;
  readonly sayOrdinal?: number;
  readonly checkpointId?: string;
  readonly nearestLabel?: string;
  readonly textId?: string;
  readonly choices?: readonly ICompiledChoiceOption[];
  readonly whenIdx?: number;
  readonly condIdx?: number;
  readonly blockEnd?: number;
  readonly branchNext?: number;
  readonly jumpTarget?: number;
  readonly targetExprIdx?: number;
  readonly waitTarget?: string;
  readonly canSkip?: boolean;
  readonly macroId?: string;
  readonly cmdId?: number;
  readonly cmdName?: string;
  readonly varKey?: string;
  readonly varScope?: VarScope;
  readonly staticArgs?: Readonly<Record<string, unknown>>;
  readonly evalIdx?: number;
  readonly sourceLine?: number;
}

export type CompactInstructionTuple = [
  op: OpCode,
  flags: number,
  payload: Record<string, unknown> | null,
];

export interface IStaticAssetRef {
  readonly name: string;
  readonly type: string;
  readonly url: string;
  readonly pc?: number;
  readonly lineNumber?: number;
}

export interface IDynamicContracts {
  readonly subScenes?: readonly string[];
  readonly assets?: readonly string[];
}

export interface ISourceMapFrame {
  readonly file: string;
  readonly line: number;
  readonly macro?: string;
}

export interface ISceneSourceMap {
  readonly sceneId: string;
  readonly mappings: Readonly<Record<number, readonly ISourceMapFrame[]>>;
}

export interface ICompiledSceneJSON {
  readonly sceneId: string;
  readonly sceneName: string;
  readonly sceneUrl: string;
  readonly labelMap: Readonly<Record<string, number>>;
  readonly checkpointMap?: Readonly<Record<string, number>>;
  readonly constPool: readonly string[];
  readonly instructions: readonly CompactInstructionTuple[];
  readonly assets: readonly IStaticAssetRef[];
  readonly subScenes: readonly string[];
  readonly dynamicContracts?: IDynamicContracts;
}

export interface ICompiledMacroJSON extends ICompiledSceneJSON {
  readonly macroId: string;
  readonly defaultArgs: Readonly<Record<string, unknown>>;
}

export interface ICompiledScene {
  readonly sceneId: string;
  readonly sceneName: string;
  readonly sceneUrl: string;
  readonly labelMap: Readonly<Record<string, number>>;
  readonly checkpointMap: Readonly<Record<string, number>>;
  readonly instructions: readonly ICompiledInstruction[];
  readonly exprs: readonly ExprFn[];
  readonly assets: readonly IStaticAssetRef[];
  readonly subScenes: readonly string[];
  readonly dynamicContracts?: IDynamicContracts;
  readonly sourceMap?: ISceneSourceMap;
  readonly defaultArgs?: Readonly<Record<string, unknown>>;
}

export interface IPersistAnchor {
  readonly sceneId: string;
  readonly label?: string;
  readonly sayOrdinal?: number;
  readonly checkpointId?: string;
  readonly legacySentenceId?: number;
}

export interface ICompiledGameConfigItem {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: ReadonlyArray<{ key: string; value: string | number | boolean }>;
}

export interface ICompiledGameConfig {
  readonly items: readonly ICompiledGameConfigItem[];
  readonly map: Readonly<Record<string, string | number | boolean>>;
}

export interface IFlowchartGraphEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: 'static' | 'contract' | 'choice';
  readonly label?: string;
}

export interface IFlowchartGraph {
  readonly nodes: readonly string[];
  readonly edges: readonly IFlowchartGraphEdge[];
  readonly unreachable: readonly string[];
}

export interface IAppreciationManifestEntry {
  readonly kind: 'cg' | 'bgm';
  readonly name: string;
  readonly url: string;
  readonly series: string;
  readonly sceneId: string;
}

export interface ICompilerDiagnostic {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly message: string;
  readonly file: string;
  readonly line: number;
  readonly spanStack?: readonly ISourceMapFrame[];
}

export interface ICompiledMacroTableJSON {
  readonly macros: readonly ICompiledMacroJSON[];
}

export interface ICompiledMacroTable {
  readonly macros: Readonly<Record<string, ICompiledScene>>;
}

export interface IExternalTextEntry {
  readonly text: string;
  readonly speaker?: string;
  readonly lockedText?: string;
}

export interface ISceneTextTable {
  readonly sceneId: string;
  readonly locale: string;
  readonly entries: Readonly<Record<string, IExternalTextEntry>>;
}
