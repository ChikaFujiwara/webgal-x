/**
 * Three-track macro compilation pass:
 * - Track 1 (inline): compile-time expansion with default args, `%arg|default`, `*` inheritance,
 *   hygienic label/local renaming, and span stack tracking.
 * - Track 2 (subroutine): recursive / while / oversized / `noInline` macros kept as CALL_MACRO,
 *   with inter-procedural constant propagation for asset collection & validation.
 * - Track 3 (plugin primitive): already tagged in frontend and validated against plugin manifests.
 */
import type { ICompilerDiagnostic, ISourceMapFrame, IStaticAssetRef } from '../ir/types.js';
import type { HIRArgValue, HIRCallMacroNode, HIRMacroDefNode, HIRNode, HIRScene } from '../hir/types.js';
import { substituteMacroPercentArgs } from '../codegen/exprCompiler.js';

const ASSET_DOUBLE_PREFIX_RE = /^\.\/game\/(?:background|figure|bgm|vocal|video|se|scene)\/((?:\.\/game\/|https?:\/\/).*)$/;
const DEFAULT_INLINE_THRESHOLD = 80;

export interface IMacroPassOptions {
  globalMacros?: ReadonlyMap<string, HIRMacroDefNode>;
  inlineThreshold?: number;
  maxInlineDepth?: number;
}

export interface IMacroPassResult {
  scenes: HIRScene[];
  subroutineMacros: Map<string, HIRMacroDefNode>;
  /** Propagated literal assets from CALL_MACRO call sites into calling scenes. */
  propagatedAssetsByScene: Map<string, IStaticAssetRef[]>;
  diagnostics: ICompilerDiagnostic[];
}

function normalizeDoubleAssetPrefix(val: string): string {
  const m = ASSET_DOUBLE_PREFIX_RE.exec(val);
  return m ? m[1] : val;
}

function countNodes(nodes: readonly HIRNode[]): number {
  let total = 0;
  for (const n of nodes) {
    total++;
    if (n.kind === 'if') {
      total += countNodes(n.thenBody);
      for (const b of n.elseIfBranches) total += countNodes(b.body);
      total += countNodes(n.elseBody);
    } else if (n.kind === 'while') {
      total += countNodes(n.body);
    }
  }
  return total;
}

function containsWhile(nodes: readonly HIRNode[]): boolean {
  for (const n of nodes) {
    if (n.kind === 'while') return true;
    if (n.kind === 'if') {
      if (containsWhile(n.thenBody)) return true;
      if (n.elseIfBranches.some((b) => containsWhile(b.body))) return true;
      if (containsWhile(n.elseBody)) return true;
    }
  }
  return false;
}

function collectCalledMacros(nodes: readonly HIRNode[], out: Set<string>): void {
  for (const n of nodes) {
    if (n.kind === 'callMacro') {
      out.add(n.name);
    } else if (n.kind === 'if') {
      collectCalledMacros(n.thenBody, out);
      for (const b of n.elseIfBranches) collectCalledMacros(b.body, out);
      collectCalledMacros(n.elseBody, out);
    } else if (n.kind === 'while') {
      collectCalledMacros(n.body, out);
    }
  }
}

function detectRecursiveMacros(allMacros: ReadonlyMap<string, HIRMacroDefNode>): Set<string> {
  const deps = new Map<string, Set<string>>();
  for (const [name, def] of allMacros) {
    const called = new Set<string>();
    collectCalledMacros(def.body, called);
    deps.set(name, called);
  }

  const recursive = new Set<string>();
  const canReach = (start: string, target: string): boolean => {
    const visited = new Set<string>();
    const stack = [...(deps.get(start) ?? [])];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (curr === target) return true;
      if (visited.has(curr)) continue;
      visited.add(curr);
      for (const next of deps.get(curr) ?? []) {
        if (!visited.has(next)) stack.push(next);
      }
    }
    return false;
  };

  for (const name of allMacros.keys()) {
    if (canReach(name, name)) {
      recursive.add(name);
    }
  }
  return recursive;
}

function collectHygieneDecls(nodes: readonly HIRNode[]): { labels: Set<string>; locals: Set<string> } {
  const labels = new Set<string>();
  const locals = new Set<string>();
  const walk = (list: readonly HIRNode[]) => {
    for (const n of list) {
      if (n.kind === 'label') {
        labels.add(n.name);
      } else if (n.kind === 'setVar' && n.scope === 'local') {
        locals.add(n.key);
      } else if (n.kind === 'if') {
        walk(n.thenBody);
        for (const b of n.elseIfBranches) walk(b.body);
        walk(n.elseBody);
      } else if (n.kind === 'while') {
        walk(n.body);
      }
    }
  };
  walk(nodes);
  return { labels, locals };
}

function renameIdentInExpr(expr: string, renameMap: ReadonlyMap<string, string>): string {
  if (renameMap.size === 0 || !expr) return expr;
  // Replace identifiers outside string literals
  let out = '';
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i++;
      while (i < expr.length) {
        out += expr[i];
        if (expr[i] === '\\' && i + 1 < expr.length) {
          i++;
          out += expr[i];
        } else if (expr[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (/[a-zA-Z_$\u4e00-\u9fa5]/.test(ch)) {
      const start = i;
      i++;
      while (i < expr.length && /[a-zA-Z0-9_$\u4e00-\u9fa5]/.test(expr[i])) i++;
      const ident = expr.slice(start, i);
      out += renameMap.get(ident) ?? ident;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function substituteBoundArgsInString(
  text: string,
  boundArgs: Readonly<Record<string, HIRArgValue>>,
  localRenameMap: ReadonlyMap<string, string>,
): string {
  let result = substituteMacroPercentArgs(text, boundArgs);
  // Substitute `{arg}` placeholders for bound compile-time args, else apply hygienic rename
  result = result.replace(/(?<!\\)\{([a-zA-Z_$\u4e00-\u9fa5][a-zA-Z0-9_$.\u4e00-\u9fa5]*)\}/g, (full, name: string) => {
    if (Object.prototype.hasOwnProperty.call(boundArgs, name)) {
      return String(boundArgs[name]);
    }
    const renamed = localRenameMap.get(name);
    if (renamed) {
      return `{${renamed}}`;
    }
    return full;
  });
  return normalizeDoubleAssetPrefix(result);
}

function substituteBoundArgsInExpr(
  expr: string,
  boundArgs: Readonly<Record<string, HIRArgValue>>,
  localRenameMap: ReadonlyMap<string, string>,
): string {
  let result = substituteMacroPercentArgs(expr, boundArgs);
  // Replace `{arg}` inside expressions if present
  result = result.replace(/(?<!\\)\{([a-zA-Z_$\u4e00-\u9fa5][a-zA-Z0-9_$.\u4e00-\u9fa5]*)\}/g, (full, name: string) => {
    if (Object.prototype.hasOwnProperty.call(boundArgs, name)) {
      const v = boundArgs[name];
      return typeof v === 'string' ? JSON.stringify(v) : String(v);
    }
    const renamed = localRenameMap.get(name);
    return renamed ?? full;
  });
  return renameIdentInExpr(result, localRenameMap);
}

function extractLiteralAssetFromCmd(cmdName: string, content: string, args: Record<string, HIRArgValue>): IStaticAssetRef[] {
  const out: IStaticAssetRef[] = [];
  const isDynamic = (s: string) => /(?<!\\)\{[a-zA-Z_$\u4e00-\u9fa5]/.test(s);
  const clean = normalizeDoubleAssetPrefix(content);
  if (clean && clean !== 'none' && !isDynamic(clean) && !/^https?:\/\//.test(clean)) {
    if (cmdName === 'changeBg' || cmdName === 'unlockCg') {
      out.push({ name: clean, type: 'background', url: clean.startsWith('./game/') ? clean : `./game/background/${clean}` });
    } else if (cmdName === 'changeFigure' || cmdName === 'changeFigureDiff' || cmdName === 'miniAvatar') {
      out.push({ name: clean, type: 'figure', url: clean.startsWith('./game/') ? clean : `./game/figure/${clean}` });
    } else if (cmdName === 'bgm' || cmdName === 'unlockBgm') {
      out.push({ name: clean, type: 'bgm', url: clean.startsWith('./game/') ? clean : `./game/bgm/${clean}` });
    } else if (cmdName === 'playVideo') {
      out.push({ name: clean, type: 'video', url: clean.startsWith('./game/') ? clean : `./game/video/${clean}` });
    }
  }
  const vocal = args.vocal;
  if (typeof vocal === 'string' && vocal && vocal !== 'none' && !isDynamic(vocal) && !/^https?:\/\//.test(vocal)) {
    out.push({ name: vocal, type: 'vocal', url: vocal.startsWith('./game/') ? vocal : `./game/vocal/${vocal}` });
  }
  return out;
}

export function runMacroPass(
  scenes: HIRScene[],
  options: IMacroPassOptions = {},
): IMacroPassResult {
  const inlineThreshold = options.inlineThreshold ?? DEFAULT_INLINE_THRESHOLD;
  const maxInlineDepth = options.maxInlineDepth ?? 16;
  const diagnostics: ICompilerDiagnostic[] = [];
  const globalMacros = new Map<string, HIRMacroDefNode>(options.globalMacros ?? []);
  const propagatedAssetsByScene = new Map<string, IStaticAssetRef[]>();

  // Build lookup across all global + scene-local macros to detect recursion
  const combinedMacros = new Map<string, HIRMacroDefNode>(globalMacros);
  for (const scene of scenes) {
    for (const m of scene.macros) {
      if (m.isGlobal) {
        globalMacros.set(m.name, m);
      }
      combinedMacros.set(`${scene.sceneId}::${m.name}`, m);
      if (!combinedMacros.has(m.name)) {
        combinedMacros.set(m.name, m);
      }
    }
  }

  const recursiveNames = detectRecursiveMacros(
    new Map([...globalMacros.entries(), ...scenes.flatMap((s) => s.macros.map((m) => [m.name, m] as const))]),
  );

  const shouldInline = (def: HIRMacroDefNode): boolean => {
    if (def.noInline) return false;
    if (recursiveNames.has(def.name)) return false;
    if (containsWhile(def.body)) return false;
    if (countNodes(def.body) > inlineThreshold) return false;
    return true;
  };

  const subroutineMacros = new Map<string, HIRMacroDefNode>();
  let nextExpansionId = 1;

  const resolveMacro = (name: string, scene: HIRScene): HIRMacroDefNode | undefined => {
    const local = scene.macros.find((m) => m.name === name);
    if (local) return local;
    return globalMacros.get(name);
  };

  const propagateAssetsFromSubroutineCall = (
    sceneId: string,
    def: HIRMacroDefNode,
    callArgs: Record<string, HIRArgValue>,
  ) => {
    const bound: Record<string, HIRArgValue> = { ...def.defaultArgs, ...callArgs };
    const collected: IStaticAssetRef[] = [];
    const emptyRename = new Map<string, string>();
    const walk = (nodes: readonly HIRNode[]) => {
      for (const n of nodes) {
        if (n.kind === 'cmd') {
          const content = substituteBoundArgsInString(n.content, bound, emptyRename);
          const args: Record<string, HIRArgValue> = {};
          for (const [k, v] of Object.entries(n.args)) {
            args[k] = typeof v === 'string' ? substituteBoundArgsInString(v, bound, emptyRename) : v;
          }
          collected.push(...extractLiteralAssetFromCmd(n.cmdName, content, args));
        } else if (n.kind === 'if') {
          walk(n.thenBody);
          for (const b of n.elseIfBranches) walk(b.body);
          walk(n.elseBody);
        } else if (n.kind === 'while') {
          walk(n.body);
        }
      }
    };
    walk(def.body);
    if (collected.length > 0) {
      const existing = propagatedAssetsByScene.get(sceneId) ?? [];
      existing.push(...collected);
      propagatedAssetsByScene.set(sceneId, existing);
    }
  };

  const expandNodes = (
    nodes: readonly HIRNode[],
    scene: HIRScene,
    enclosingBoundArgs: Readonly<Record<string, HIRArgValue>>,
    enclosingLocalRename: ReadonlyMap<string, string>,
    enclosingLabelRename: ReadonlyMap<string, string>,
    callSiteSpans: readonly ISourceMapFrame[],
    depth: number,
  ): HIRNode[] => {
    const out: HIRNode[] = [];

    for (const node of nodes) {
      const combinedSpan: ISourceMapFrame[] = [...node.spanStack, ...callSiteSpans];
      const when =
        node.when !== undefined
          ? substituteBoundArgsInExpr(node.when, enclosingBoundArgs, enclosingLocalRename)
          : undefined;

      if (node.kind === 'callMacro') {
        const def = resolveMacro(node.name, scene);
        if (!def) {
          const frame = combinedSpan[0] ?? { file: scene.filePath, line: 1 };
          diagnostics.push({
            severity: 'error',
            code: 'E_UNDEFINED_MACRO',
            message: `Undefined macro '@${node.name}'`,
            file: frame.file,
            line: frame.line,
            spanStack: combinedSpan,
          });
          continue;
        }

        // Substitute enclosing args into caller arguments first
        const resolvedCallArgs: Record<string, HIRArgValue> = {};
        for (const [k, v] of Object.entries(node.args)) {
          resolvedCallArgs[k] =
            typeof v === 'string'
              ? substituteBoundArgsInString(v, enclosingBoundArgs, enclosingLocalRename)
              : v;
        }

        if (shouldInline(def) && depth < maxInlineDepth) {
          const expId = nextExpansionId++;
          const prefix = `__m${expId}_`;
          const { labels, locals } = collectHygieneDecls(def.body);

          const labelRename = new Map<string, string>();
          for (const lbl of labels) {
            labelRename.set(lbl, `${prefix}${lbl}`);
          }
          const localRename = new Map<string, string>();
          for (const loc of locals) {
            localRename.set(loc, `${prefix}${loc}`);
          }

          // Merge args: defaultArgs -> (optional inheritArgs) -> caller args
          const nextBound: Record<string, HIRArgValue> = { ...def.defaultArgs };
          if (node.inheritArgs) {
            Object.assign(nextBound, enclosingBoundArgs);
          }
          Object.assign(nextBound, resolvedCallArgs);

          const macroCallFrame: ISourceMapFrame = {
            ...(combinedSpan[0] ?? { file: scene.filePath, line: 1 }),
            macro: def.name,
          };
          const expanded = expandNodes(
            def.body,
            scene,
            nextBound,
            localRename,
            labelRename,
            [macroCallFrame, ...combinedSpan.slice(1)],
            depth + 1,
          );

          // If the macro call itself had a checkpoint or `when` guard, wrap appropriately
          if (when) {
            out.push({
              kind: 'if',
              cond: when,
              thenBody: expanded,
              elseIfBranches: [],
              elseBody: [],
              checkpointId: node.checkpointId,
              spanStack: combinedSpan,
            });
          } else {
            if (node.checkpointId && expanded.length > 0) {
              expanded[0].checkpointId = node.checkpointId;
            }
            out.push(...expanded);
          }
          continue;
        }

        // Track 2: keep as runtime subroutine CALL_MACRO
        const macroKey = def.isGlobal ? def.name : `${scene.sceneId}::${def.name}`;
        if (!subroutineMacros.has(macroKey)) {
          subroutineMacros.set(macroKey, def);
        }
        propagateAssetsFromSubroutineCall(scene.sceneId, def, resolvedCallArgs);

        const keptCall: HIRCallMacroNode = {
          ...node,
          name: macroKey,
          args: resolvedCallArgs,
          when,
          spanStack: combinedSpan,
        };
        out.push(keptCall);
        continue;
      }

      if (node.kind === 'cmd') {
        const nextArgs: Record<string, HIRArgValue> = {};
        for (const [k, v] of Object.entries(node.args)) {
          nextArgs[k] =
            typeof v === 'string'
              ? substituteBoundArgsInString(v, enclosingBoundArgs, enclosingLocalRename)
              : v;
        }
        const nextContent = substituteBoundArgsInString(node.content, enclosingBoundArgs, enclosingLocalRename);
        const nextChoices = node.choices?.map((c) => ({
          ...c,
          label: substituteBoundArgsInString(c.label, enclosingBoundArgs, enclosingLocalRename),
          target: substituteBoundArgsInString(c.target, enclosingBoundArgs, enclosingLocalRename),
          ...(c.visibleWhen !== undefined
            ? { visibleWhen: substituteBoundArgsInExpr(c.visibleWhen, enclosingBoundArgs, enclosingLocalRename) }
            : {}),
          ...(c.enabledWhen !== undefined
            ? { enabledWhen: substituteBoundArgsInExpr(c.enabledWhen, enclosingBoundArgs, enclosingLocalRename) }
            : {}),
        }));
        out.push({
          ...node,
          content: nextContent,
          args: nextArgs,
          ...(nextChoices ? { choices: nextChoices } : {}),
          when,
          spanStack: combinedSpan,
        });
        continue;
      }

      if (node.kind === 'setVar') {
        const key =
          node.scope === 'local' ? (enclosingLocalRename.get(node.key) ?? node.key) : node.key;
        const valueExpr = substituteBoundArgsInExpr(
          node.valueExpr,
          enclosingBoundArgs,
          enclosingLocalRename,
        );
        out.push({ ...node, key, valueExpr, when, spanStack: combinedSpan });
        continue;
      }

      if (node.kind === 'label') {
        const renamed = enclosingLabelRename.get(node.name);
        out.push({
          ...node,
          name: renamed ?? node.name,
          hygienic: renamed !== undefined ? true : node.hygienic,
          when,
          spanStack: combinedSpan,
        });
        continue;
      }

      if (node.kind === 'jumpLabel') {
        const rawTarget = substituteBoundArgsInString(node.target, enclosingBoundArgs, enclosingLocalRename);
        const renamed = enclosingLabelRename.get(rawTarget);
        out.push({
          ...node,
          target: renamed ?? rawTarget,
          when,
          spanStack: combinedSpan,
        });
        continue;
      }

      if (node.kind === 'waitPerform') {
        out.push({
          ...node,
          target: substituteBoundArgsInString(node.target, enclosingBoundArgs, enclosingLocalRename),
          when,
          spanStack: combinedSpan,
        });
        continue;
      }

      if (node.kind === 'if') {
        out.push({
          ...node,
          cond: substituteBoundArgsInExpr(node.cond, enclosingBoundArgs, enclosingLocalRename),
          thenBody: expandNodes(
            node.thenBody,
            scene,
            enclosingBoundArgs,
            enclosingLocalRename,
            enclosingLabelRename,
            callSiteSpans,
            depth,
          ),
          elseIfBranches: node.elseIfBranches.map((b) => ({
            ...b,
            cond: substituteBoundArgsInExpr(b.cond, enclosingBoundArgs, enclosingLocalRename),
            body: expandNodes(
              b.body,
              scene,
              enclosingBoundArgs,
              enclosingLocalRename,
              enclosingLabelRename,
              callSiteSpans,
              depth,
            ),
            spanStack: [...b.spanStack, ...callSiteSpans],
          })),
          elseBody: expandNodes(
            node.elseBody,
            scene,
            enclosingBoundArgs,
            enclosingLocalRename,
            enclosingLabelRename,
            callSiteSpans,
            depth,
          ),
          when,
          spanStack: combinedSpan,
        });
        continue;
      }

      if (node.kind === 'while') {
        out.push({
          ...node,
          cond: substituteBoundArgsInExpr(node.cond, enclosingBoundArgs, enclosingLocalRename),
          body: expandNodes(
            node.body,
            scene,
            enclosingBoundArgs,
            enclosingLocalRename,
            enclosingLabelRename,
            callSiteSpans,
            depth,
          ),
          when,
          spanStack: combinedSpan,
        });
        continue;
      }

      if (node.kind === 'return') {
        out.push({
          ...node,
          valueExpr:
            node.valueExpr !== undefined
              ? substituteBoundArgsInExpr(node.valueExpr, enclosingBoundArgs, enclosingLocalRename)
              : undefined,
          when,
          spanStack: combinedSpan,
        });
        continue;
      }

      if (node.kind === 'constDef' || node.kind === 'checkpoint' || node.kind === 'nop') {
        out.push({ ...node, when, spanStack: combinedSpan });
      }
    }

    return out;
  };

  const transformedScenes: HIRScene[] = scenes.map((scene) => {
    const newBody = expandNodes(
      scene.body,
      scene,
      {},
      new Map(),
      new Map(),
      [],
      0,
    );
    return {
      ...scene,
      body: newBody,
    };
  });

  // Also register any subroutine macro that wasn't referenced directly if needed, and keep macro definitions clean
  return {
    scenes: transformedScenes,
    subroutineMacros,
    propagatedAssetsByScene,
    diagnostics,
  };
}
