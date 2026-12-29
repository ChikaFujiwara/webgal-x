/**
 * WebGAL `.txt` script frontend -> shared H-IR.
 * Runs exclusively in Node.js build time (imports `webgal-parser`).
 */
import SceneParserPkg, { ADD_NEXT_ARG_LIST, SCRIPT_CONFIG } from 'webgal-parser';
import type { ICompilerDiagnostic, ISourceMapFrame, VarScope } from '../ir/types.js';
import type { WebGALPluginManifest } from '../ir/plugin.js';

const SceneParser: typeof SceneParserPkg =
  typeof SceneParserPkg === 'function' ? SceneParserPkg : (SceneParserPkg as unknown as { default: typeof SceneParserPkg }).default;
import type {
  HIRArgValue,
  HIRChoiceOption,
  HIRIfBranch,
  HIRIfNode,
  HIRMacroDefNode,
  HIRNode,
  HIRScene,
  HIRWhileNode,
} from '../hir/types.js';

// Built-in commandType enum mirrors packages/parser/src/interface/sceneInterface.ts
const enum FileType {
  background = 0,
  bgm = 1,
  figure = 2,
  scene = 3,
  tex = 4,
  vocal = 5,
  video = 6,
}

const CMD_NAMES_BY_ID = new Map<number, string>();
for (const entry of SCRIPT_CONFIG) {
  CMD_NAMES_BY_ID.set(entry.scriptType, entry.scriptString);
}

const CUSTOM_CMD_WAIT_PERFORM = 900;
const CUSTOM_CMD_COMMIT_TRANS = 901;

const defaultAssetSetter = (fileName: string, assetType: number): string => {
  if (/^https?:\/\//.test(fileName)) {
    return fileName;
  }
  switch (assetType) {
    case FileType.background:
      return `./game/background/${fileName}`;
    case FileType.scene:
      return `./game/scene/${fileName}`;
    case FileType.vocal:
      return `./game/vocal/${fileName}`;
    case FileType.figure:
      return `./game/figure/${fileName}`;
    case FileType.bgm:
      return `./game/bgm/${fileName}`;
    case FileType.video:
      return `./game/video/${fileName}`;
    default:
      return '';
  }
};

export interface IFrontendOptions {
  manifests?: readonly WebGALPluginManifest[];
  isGlobalMacroFile?: boolean;
}

export interface IFrontendParseResult {
  scene: HIRScene;
  diagnostics: ICompilerDiagnostic[];
}

interface IParsedArg {
  key: string;
  value: HIRArgValue;
}

interface IParsedSentence {
  command: number;
  commandRaw: string;
  content: string;
  args: IParsedArg[];
  inlineComment: string;
  startLine: number;
  endLine: number;
  isLineBreakHolder: boolean;
}

const META_MACRO_ARGS = new Set(['when', 'next', 'continue', 'writeReturnTo', '*', 'inheritArgs', 'noInline']);
const SUBSCENES_DIRECTIVE_RE = /^@subscenes\s*:\s*(.+)$/i;
const ASSETS_DIRECTIVE_RE = /^@assets\s*:\s*(.+)$/i;
const CHECKPOINT_DIRECTIVE_RE = /^@checkpoint\s*:\s*(.+)$/i;
const CONST_DIRECTIVE_RE = /^@const\s*:\s*(.+)$/i;

export function normalizeSceneId(sceneNameOrUrl: string): string {
  const normalized = sceneNameOrUrl.replace(/\\/g, '/').trim();
  const withoutPrefix = normalized.replace(/^\.\/game\/scene\//, '').replace(/^game\/scene\//, '');
  return withoutPrefix.replace(/\.txt$/i, '');
}

export function parseChooseOptions(content: string): HIRChoiceOption[] {
  if (!content.trim()) return [];
  const rawOptions = content.split(/(?<!\\)\|/);
  const options: HIRChoiceOption[] = [];
  for (const rawOpt of rawOptions) {
    const trimmed = rawOpt.trim();
    if (!trimmed) continue;
    const arrowParts = trimmed.split('->');
    const condPart = arrowParts.length > 1 ? arrowParts[0] : null;
    const mainPart = arrowParts.length > 1 ? arrowParts.slice(1).join('->') : arrowParts[0];
    const colonParts = mainPart.split(/(?<!\\):/);
    const label = (colonParts[0] ?? '').replace(/\\:/g, ':').replace(/\\\|/g, '|').trim();
    const target = (colonParts.slice(1).join(':') ?? '').replace(/\\:/g, ':').trim();

    let visibleWhen: string | undefined;
    let enabledWhen: string | undefined;
    if (condPart) {
      const visMatch = condPart.match(/\(([^)]*)\)/);
      if (visMatch && visMatch[1].trim()) visibleWhen = visMatch[1].trim();
      const enMatch = condPart.match(/\[([^\]]*)\]/);
      if (enMatch && enMatch[1].trim()) enabledWhen = enMatch[1].trim();
    }

    const jumpToScene = /(?<!\\)\./.test(target);
    options.push({
      label,
      target,
      jumpToScene,
      ...(visibleWhen !== undefined ? { visibleWhen } : {}),
      ...(enabledWhen !== undefined ? { enabledWhen } : {}),
    });
  }
  return options;
}

function buildParserConfig(manifests: readonly WebGALPluginManifest[]) {
  const scriptConfig: Array<{ scriptString: string; scriptType: number }> = [
    ...SCRIPT_CONFIG,
    { scriptString: 'waitPerform', scriptType: CUSTOM_CMD_WAIT_PERFORM },
    { scriptString: 'commitTrans', scriptType: CUSTOM_CMD_COMMIT_TRANS },
  ];
  const existingTypeByName = new Map<string, number>();
  for (const entry of scriptConfig) {
    existingTypeByName.set(entry.scriptString, entry.scriptType);
  }

  const nextList = [...ADD_NEXT_ARG_LIST, CUSTOM_CMD_WAIT_PERFORM];
  const cmdNameMap = new Map<number, string>(CMD_NAMES_BY_ID);
  cmdNameMap.set(28, 'comment'); // commandType.comment (28) is omitted from SCRIPT_CONFIG in webgal-parser
  cmdNameMap.set(CUSTOM_CMD_WAIT_PERFORM, 'waitPerform');
  cmdNameMap.set(CUSTOM_CMD_COMMIT_TRANS, 'trans');

  const pluginCmdMeta = new Map<string, { autoNext?: boolean; blockingInput?: boolean; cmdId: number }>();

  let nextId = 1000;
  for (const manifest of manifests) {
    if (!manifest.commands) continue;
    for (const [cmdName, schema] of Object.entries(manifest.commands)) {
      const existingId = existingTypeByName.get(cmdName);
      const id = existingId !== undefined ? existingId : nextId++;
      if (existingId === undefined) {
        scriptConfig.push({ scriptString: cmdName, scriptType: id });
        existingTypeByName.set(cmdName, id);
      }
      cmdNameMap.set(id, cmdName);
      pluginCmdMeta.set(cmdName, {
        autoNext: schema.autoNext,
        blockingInput: schema.blockingInput,
        cmdId: id,
      });
      if (schema.autoNext && !nextList.includes(id)) {
        nextList.push(id);
      }
    }
  }

  return { scriptConfig, nextList, cmdNameMap, pluginCmdMeta };
}

function extractDirective(comment: string, scene: HIRScene): string | null {
  const trimmed = comment.trim();
  if (!trimmed) return null;

  const subMatch = SUBSCENES_DIRECTIVE_RE.exec(trimmed);
  if (subMatch) {
    const items = subMatch[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const item of items) {
      scene.contracts.subScenes.push(item);
    }
    return null;
  }

  const assetMatch = ASSETS_DIRECTIVE_RE.exec(trimmed);
  if (assetMatch) {
    const items = assetMatch[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const item of items) {
      scene.contracts.assets.push(item);
    }
    return null;
  }

  const cpMatch = CHECKPOINT_DIRECTIVE_RE.exec(trimmed);
  if (cpMatch) {
    return cpMatch[1].trim();
  }

  const constMatch = CONST_DIRECTIVE_RE.exec(trimmed);
  if (constMatch) {
    const eqIdx = constMatch[1].indexOf('=');
    if (eqIdx > 0) {
      const key = constMatch[1].slice(0, eqIdx).trim();
      const rawVal = constMatch[1].slice(eqIdx + 1).trim();
      scene.consts[key] = parseSimpleLiteral(rawVal);
    }
    return null;
  }

  return null;
}

function parseSimpleLiteral(raw: string): HIRArgValue {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw !== '' && !Number.isNaN(Number(raw))) return Number(raw);
  if ((raw.startsWith("'") && raw.endsWith("'")) || (raw.startsWith('"') && raw.endsWith('"'))) {
    return raw.slice(1, -1);
  }
  return raw;
}

function toArgsRecord(args: IParsedArg[]): Record<string, HIRArgValue> {
  const out: Record<string, HIRArgValue> = {};
  for (const a of args) {
    out[a.key] = a.value;
  }
  return out;
}

function extractBool(args: Record<string, HIRArgValue>, key: string): boolean | undefined {
  const v = args[key];
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return undefined;
}

function extractString(args: Record<string, HIRArgValue>, key: string): string | undefined {
  const v = args[key];
  return typeof v === 'string' ? v : undefined;
}

function splitCsvOrTrim(text: string): string {
  return text.trim();
}

export function parseWebGALSceneToHIR(
  rawScene: string,
  sceneName: string,
  sceneUrl: string,
  filePath: string,
  options: IFrontendOptions = {},
): IFrontendParseResult {
  const manifests = options.manifests ?? [];
  const { scriptConfig, nextList, cmdNameMap, pluginCmdMeta } = buildParserConfig(manifests);

  const parser = new SceneParser(undefined, defaultAssetSetter, nextList, scriptConfig);
  const parsed = parser.parse(rawScene, sceneName, sceneUrl) as { sentenceList: IParsedSentence[] };

  const sceneId = normalizeSceneId(sceneName || sceneUrl);
  const hirScene: HIRScene = {
    sceneId,
    sceneName,
    sceneUrl,
    filePath,
    body: [],
    macros: [],
    consts: {},
    contracts: { subScenes: [], assets: [] },
  };
  const diagnostics: ICompilerDiagnostic[] = [];

  type Frame =
    | { kind: 'root'; list: HIRNode[] }
    | { kind: 'if'; node: HIRIfNode; activeList: HIRNode[] }
    | { kind: 'while'; node: HIRWhileNode; list: HIRNode[] }
    | { kind: 'macro'; node: HIRMacroDefNode; list: HIRNode[] };

  const stack: Frame[] = [{ kind: 'root', list: hirScene.body }];
  const currentList = (): HIRNode[] => {
    const top = stack[stack.length - 1];
    return top.kind === 'if' ? top.activeList : top.list;
  };

  let pendingCheckpoint: string | undefined;

  const pushNode = (node: HIRNode) => {
    if (pendingCheckpoint !== undefined) {
      node.checkpointId = pendingCheckpoint;
      pendingCheckpoint = undefined;
    }
    currentList().push(node);
  };

  const makeSpan = (line0: number): ISourceMapFrame[] => [{ file: filePath, line: line0 + 1 }];

  for (const s of parsed.sentenceList) {
    if (s.isLineBreakHolder) continue;
    const spanStack = makeSpan(s.startLine);
    const argsRec = toArgsRecord(s.args);
    const cmdName = cmdNameMap.get(s.command) ?? 'say';

    // Handle bare `commitTrans;` or `waitPerform;` (no colon, no args)
    const rawTrimmed = s.commandRaw.trim();
    if (s.command === 0 && rawTrimmed === 'commitTrans' && s.content === '') {
      pushNode({
        kind: 'cmd',
        cmdName: 'trans',
        content: '',
        args: argsRec,
        commandRaw: 'commitTrans',
        next: extractBool(argsRec, 'next'),
        spanStack,
      });
      continue;
    }

    // Comments may carry compiler contract directives (; @subscenes / ; @assets / ; @checkpoint / ; @const)
    if (cmdName === '__commment' || cmdName === 'comment') {
      const cp = extractDirective(s.content, hirScene);
      if (cp) {
        pendingCheckpoint = cp;
      }
      continue;
    }

    // Inline comment may also carry directives
    if (s.inlineComment) {
      const cp = extractDirective(s.inlineComment, hirScene);
      if (cp) {
        pendingCheckpoint = cp;
      }
    }

    const when = extractString(argsRec, 'when');
    const next = extractBool(argsRec, 'next');
    const notend = extractBool(argsRec, 'notend');

    // Control flow block keywords
    if (cmdName === 'if') {
      const ifNode: HIRIfNode = {
        kind: 'if',
        cond: s.content.trim(),
        thenBody: [],
        elseIfBranches: [],
        elseBody: [],
        when,
        spanStack,
      };
      pushNode(ifNode);
      stack.push({ kind: 'if', node: ifNode, activeList: ifNode.thenBody });
      continue;
    }

    if (cmdName === 'elseif') {
      const top = stack[stack.length - 1];
      if (top.kind !== 'if') {
        diagnostics.push({
          severity: 'error',
          code: 'E_UNMATCHED_ELSEIF',
          message: `Unmatched 'elseif' without an enclosing 'if'`,
          file: filePath,
          line: s.startLine + 1,
          spanStack,
        });
        continue;
      }
      const branch: HIRIfBranch = {
        cond: s.content.trim(),
        body: [],
        spanStack,
      };
      top.node.elseIfBranches.push(branch);
      top.activeList = branch.body;
      continue;
    }

    if (cmdName === 'else') {
      const top = stack[stack.length - 1];
      if (top.kind !== 'if') {
        diagnostics.push({
          severity: 'error',
          code: 'E_UNMATCHED_ELSE',
          message: `Unmatched 'else' without an enclosing 'if'`,
          file: filePath,
          line: s.startLine + 1,
          spanStack,
        });
        continue;
      }
      top.activeList = top.node.elseBody;
      continue;
    }

    if (cmdName === 'endif') {
      const top = stack[stack.length - 1];
      if (top.kind !== 'if') {
        diagnostics.push({
          severity: 'error',
          code: 'E_UNMATCHED_ENDIF',
          message: `Unmatched 'endif' without an enclosing 'if'`,
          file: filePath,
          line: s.startLine + 1,
          spanStack,
        });
        continue;
      }
      top.node.endSpanStack = spanStack;
      stack.pop();
      continue;
    }

    if (cmdName === 'while') {
      const whileNode: HIRWhileNode = {
        kind: 'while',
        cond: s.content.trim(),
        body: [],
        when,
        spanStack,
      };
      pushNode(whileNode);
      stack.push({ kind: 'while', node: whileNode, list: whileNode.body });
      continue;
    }

    if (cmdName === 'endWhile') {
      const top = stack[stack.length - 1];
      if (top.kind !== 'while') {
        diagnostics.push({
          severity: 'error',
          code: 'E_UNMATCHED_ENDWHILE',
          message: `Unmatched 'endWhile' without an enclosing 'while'`,
          file: filePath,
          line: s.startLine + 1,
          spanStack,
        });
        continue;
      }
      top.node.endSpanStack = spanStack;
      stack.pop();
      continue;
    }

    if (cmdName === 'macro') {
      const name = s.content.trim();
      const defaultArgs: Record<string, HIRArgValue> = {};
      for (const [k, v] of Object.entries(argsRec)) {
        if (!META_MACRO_ARGS.has(k)) {
          defaultArgs[k] = v;
        }
      }
      const macroNode: HIRMacroDefNode = {
        kind: 'macroDef',
        name,
        defaultArgs,
        body: [],
        isGlobal: options.isGlobalMacroFile ?? false,
        noInline: extractBool(argsRec, 'noInline') ?? false,
        spanStack,
      };
      stack.push({ kind: 'macro', node: macroNode, list: macroNode.body });
      continue;
    }

    if (cmdName === 'endMacro') {
      const top = stack[stack.length - 1];
      if (top.kind !== 'macro') {
        diagnostics.push({
          severity: 'error',
          code: 'E_UNMATCHED_ENDMACRO',
          message: `Unmatched 'endMacro' without an enclosing 'macro'`,
          file: filePath,
          line: s.startLine + 1,
          spanStack,
        });
        continue;
      }
      stack.pop();
      hirScene.macros.push(top.node);
      continue;
    }

    if (cmdName === 'callMacro') {
      const name = s.content.trim();
      const inheritArgs = (extractBool(argsRec, '*') ?? false) || (extractBool(argsRec, 'inheritArgs') ?? false);
      const writeReturnTo = extractString(argsRec, 'writeReturnTo');
      const callArgs: Record<string, HIRArgValue> = {};
      for (const [k, v] of Object.entries(argsRec)) {
        if (!META_MACRO_ARGS.has(k)) {
          callArgs[k] = v;
        }
      }
      pushNode({
        kind: 'callMacro',
        name,
        args: callArgs,
        inheritArgs,
        writeReturnTo,
        when,
        next,
        spanStack,
      });
      continue;
    }

    if (cmdName === 'return') {
      pushNode({
        kind: 'return',
        valueExpr: s.content.trim() || undefined,
        when,
        spanStack,
      });
      continue;
    }

    if (cmdName === 'label') {
      pushNode({
        kind: 'label',
        name: splitCsvOrTrim(s.content),
        when,
        next: true,
        spanStack,
      });
      continue;
    }

    if (cmdName === 'jumpLabel') {
      pushNode({
        kind: 'jumpLabel',
        target: splitCsvOrTrim(s.content),
        when,
        next,
        spanStack,
      });
      continue;
    }

    if (cmdName === 'waitPerform') {
      const target = (extractString(argsRec, 'target') ?? s.content).trim();
      const canSkip = extractBool(argsRec, 'canSkip') ?? false;
      pushNode({
        kind: 'waitPerform',
        target,
        canSkip,
        when,
        next: true,
        spanStack,
      });
      continue;
    }

    if (cmdName === 'setVar') {
      const eqIdx = s.content.indexOf('=');
      if (eqIdx > 0) {
        const key = s.content.slice(0, eqIdx).trim();
        const valueExpr = s.content.slice(eqIdx + 1).trim();
        const isConst = extractBool(argsRec, 'const') ?? false;
        if (isConst) {
          hirScene.consts[key] = parseSimpleLiteral(valueExpr);
          pushNode({ kind: 'constDef', key, valueExpr, when, spanStack });
          continue;
        }
        const isGlobal = extractBool(argsRec, 'global') ?? false;
        const isLocal = extractBool(argsRec, 'local') ?? false;
        const isTemp = extractBool(argsRec, 'temp') ?? false;
        const scope: VarScope = isGlobal ? 'global' : isTemp ? 'temp' : isLocal ? 'local' : 'stage';
        pushNode({
          kind: 'setVar',
          key,
          valueExpr,
          scope,
          when,
          next: true,
          spanStack,
        });
        continue;
      }
    }

    // Standard command or plugin command
    const pluginMeta = pluginCmdMeta.get(cmdName);
    const isChoose = cmdName === 'choose';
    const choices = isChoose ? parseChooseOptions(s.content) : undefined;

    // Normalize empty args when `content` is `none` already handled by contentParser
    pushNode({
      kind: 'cmd',
      cmdName,
      cmdId: pluginMeta ? pluginMeta.cmdId : s.command === CUSTOM_CMD_COMMIT_TRANS ? 56 : s.command,
      content: s.content,
      args: argsRec,
      commandRaw: s.commandRaw,
      autoNext: pluginMeta ? pluginMeta.autoNext : next,
      blockingInput: pluginMeta ? pluginMeta.blockingInput : undefined,
      isPluginCommand: Boolean(pluginMeta),
      ...(choices ? { choices } : {}),
      when,
      next: pluginMeta?.autoNext ? true : next,
      notend,
      inlineComment: s.inlineComment || undefined,
      spanStack,
    });
  }

  // Report any unclosed blocks
  while (stack.length > 1) {
    const unclosed = stack.pop()!;
    if (unclosed.kind === 'root') continue;
    const frame = unclosed.node.spanStack[0];
    if (unclosed.kind === 'if') {
      diagnostics.push({
        severity: 'error',
        code: 'E_UNCLOSED_IF',
        message: `Unclosed 'if' block (missing 'endif')`,
        file: frame.file,
        line: frame.line,
        spanStack: unclosed.node.spanStack,
      });
    } else if (unclosed.kind === 'while') {
      diagnostics.push({
        severity: 'error',
        code: 'E_UNCLOSED_WHILE',
        message: `Unclosed 'while' block (missing 'endWhile')`,
        file: frame.file,
        line: frame.line,
        spanStack: unclosed.node.spanStack,
      });
    } else if (unclosed.kind === 'macro') {
      diagnostics.push({
        severity: 'error',
        code: 'E_UNCLOSED_MACRO',
        message: `Unclosed 'macro:${unclosed.node.name}' block (missing 'endMacro')`,
        file: frame.file,
        line: frame.line,
        spanStack: unclosed.node.spanStack,
      });
    }
  }

  if (pendingCheckpoint !== undefined) {
    hirScene.body.push({
      kind: 'checkpoint',
      id: pendingCheckpoint,
      spanStack: [{ file: filePath, line: Math.max(1, parsed.sentenceList.length) }],
    });
  }

  return { scene: hirScene, diagnostics };
}
