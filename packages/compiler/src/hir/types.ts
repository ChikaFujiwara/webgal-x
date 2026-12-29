/**
 * High-Level Intermediate Representation (H-IR) shared by all compiler frontends
 * (WebGAL .txt frontend, external migration frontends like KAG3/KRKR2 -> H-IR).
 */
import type { ISourceMapFrame, VarScope } from '../ir/types.js';

export type HIRArgValue = string | number | boolean;

export interface HIRContracts {
  subScenes: string[];
  assets: string[];
}

export interface HIRChoiceOption {
  textId?: string;
  label: string;
  lockedText?: string;
  target: string;
  jumpToScene: boolean;
  visibleWhen?: string;
  enabledWhen?: string;
}

export interface HIRBaseNode {
  spanStack: ISourceMapFrame[];
  when?: string;
  next?: boolean;
  notend?: boolean;
  checkpointId?: string;
}

export interface HIRCmdNode extends HIRBaseNode {
  kind: 'cmd';
  cmdName: string;
  cmdId?: number;
  textId?: string;
  content: string;
  args: Record<string, HIRArgValue>;
  commandRaw?: string;
  autoNext?: boolean;
  blockingInput?: boolean;
  isPluginCommand?: boolean;
  choices?: HIRChoiceOption[];
  inlineComment?: string;
}

export interface HIRSetVarNode extends HIRBaseNode {
  kind: 'setVar';
  key: string;
  valueExpr: string;
  scope: VarScope;
}

export interface HIRConstDefNode extends HIRBaseNode {
  kind: 'constDef';
  key: string;
  valueExpr: string;
}

export interface HIRLabelNode extends HIRBaseNode {
  kind: 'label';
  name: string;
  /** True for labels synthesized by macro expansion (eligible for dead-label elimination). */
  hygienic?: boolean;
}

export interface HIRJumpLabelNode extends HIRBaseNode {
  kind: 'jumpLabel';
  target: string;
}

export interface HIRWaitPerformNode extends HIRBaseNode {
  kind: 'waitPerform';
  target: string;
  canSkip?: boolean;
}

export interface HIRIfBranch {
  cond: string;
  body: HIRNode[];
  spanStack: ISourceMapFrame[];
}

export interface HIRIfNode extends HIRBaseNode {
  kind: 'if';
  cond: string;
  thenBody: HIRNode[];
  elseIfBranches: HIRIfBranch[];
  elseBody: HIRNode[];
  endSpanStack?: ISourceMapFrame[];
}

export interface HIRWhileNode extends HIRBaseNode {
  kind: 'while';
  cond: string;
  body: HIRNode[];
  endSpanStack?: ISourceMapFrame[];
}

export interface HIRMacroDefNode extends HIRBaseNode {
  kind: 'macroDef';
  name: string;
  defaultArgs: Record<string, HIRArgValue>;
  body: HIRNode[];
  isGlobal?: boolean;
  noInline?: boolean;
}

export interface HIRCallMacroNode extends HIRBaseNode {
  kind: 'callMacro';
  name: string;
  args: Record<string, HIRArgValue>;
  inheritArgs?: boolean;
  writeReturnTo?: string;
}

export interface HIRReturnNode extends HIRBaseNode {
  kind: 'return';
  valueExpr?: string;
}

export interface HIRCheckpointNode extends HIRBaseNode {
  kind: 'checkpoint';
  id: string;
}

export interface HIRNopNode extends HIRBaseNode {
  kind: 'nop';
}

export type HIRNode =
  | HIRCmdNode
  | HIRSetVarNode
  | HIRConstDefNode
  | HIRLabelNode
  | HIRJumpLabelNode
  | HIRWaitPerformNode
  | HIRIfNode
  | HIRWhileNode
  | HIRMacroDefNode
  | HIRCallMacroNode
  | HIRReturnNode
  | HIRCheckpointNode
  | HIRNopNode;

export interface HIRScene {
  hirSchemaVersion?: number;
  sceneId: string;
  sceneName: string;
  sceneUrl: string;
  filePath: string;
  body: HIRNode[];
  macros: HIRMacroDefNode[];
  consts: Record<string, HIRArgValue>;
  contracts: HIRContracts;
}
