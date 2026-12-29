/**
 * Graded static validator across all lowered scenes:
 * - Blocking Errors: unclosed blocks, undefined macros, missing static labels,
 *   missing/case-mismatched literal assets & scenes, plugin argSchema violations.
 * - Non-blocking Warnings: dynamic expressions in asset/jump/scene paths (supplemented by contracts).
 * - Generates flowchart graph topology, reachability report, appreciation manifest, and unused assets list.
 */
import type {
  IAppreciationManifestEntry,
  ICompilerDiagnostic,
  IFlowchartGraph,
  IFlowchartGraphEdge,
  ISourceMapFrame,
} from '../ir/types.js';
import type { WebGALPluginManifest } from '../ir/plugin.js';
import type { ILoweringResult } from '../passes/loweringPass.js';
import type { AssetIndexCache } from './assetIndexCache.js';
import { normalizeSceneId } from '../frontend/webgalFrontend.js';

export interface IValidationInput {
  entrySceneId: string;
  loweredScenes: readonly ILoweringResult[];
  priorDiagnostics: readonly ICompilerDiagnostic[];
  assetIndex: AssetIndexCache;
  manifests?: readonly WebGALPluginManifest[];
}

export interface IValidationResult {
  errors: ICompilerDiagnostic[];
  warnings: ICompilerDiagnostic[];
  flowchartGraph: IFlowchartGraph;
  appreciationAssets: IAppreciationManifestEntry[];
  unusedAssets: string[];
}

function formatSpanMessage(msg: string, spanStack: readonly ISourceMapFrame[]): string {
  if (spanStack.length <= 1) return msg;
  const trace = spanStack
    .slice(1)
    .map((f) => `${f.macro ? `@${f.macro} at ` : ''}${f.file}:${f.line}`)
    .join(' -> ');
  return `${msg} (expanded from ${trace})`;
}

export function validateProject(input: IValidationInput): IValidationResult {
  const errors: ICompilerDiagnostic[] = [];
  const warnings: ICompilerDiagnostic[] = [];

  for (const d of input.priorDiagnostics) {
    if (d.severity === 'error') errors.push(d);
    else warnings.push(d);
  }

  // Collect plugin argSchema lookup
  const pluginArgSchemas = new Map<string, Readonly<Record<string, string>>>();
  for (const m of input.manifests ?? []) {
    if (!m.commands) continue;
    for (const [cmdName, schema] of Object.entries(m.commands)) {
      if (schema.argSchema) {
        pluginArgSchemas.set(cmdName, schema.argSchema);
      }
    }
  }

  const knownSceneIds = new Set(input.loweredScenes.map((s) => s.sceneJson.sceneId));
  const usedAssets = new Set<string>();
  const edges: IFlowchartGraphEdge[] = [];
  const appreciationAssets: IAppreciationManifestEntry[] = [];
  const seenAppreciation = new Set<string>();

  const pushDiag = (
    severity: 'error' | 'warning',
    code: string,
    message: string,
    spanStack: readonly ISourceMapFrame[],
    fallbackFile: string,
  ) => {
    const top = spanStack[0] ?? { file: fallbackFile, line: 1 };
    const diag: ICompilerDiagnostic = {
      severity,
      code,
      message: formatSpanMessage(message, spanStack),
      file: top.file,
      line: top.line,
      spanStack,
    };
    if (severity === 'error') errors.push(diag);
    else warnings.push(diag);
  };

  for (const res of input.loweredScenes) {
    const { sceneJson, instructions, spanStacks, unresolvedJumps, dynamicRefs, exprErrors } = res;
    const fallbackFile = sceneJson.sceneUrl;

    // 1. Expression compilation errors
    for (const ee of exprErrors) {
      pushDiag('error', 'E_EXPR_COMPILE', ee.message, ee.spanStack, fallbackFile);
    }

    // 2. Unresolved static jumpLabel references
    for (const j of unresolvedJumps) {
      pushDiag('error', 'E_MISSING_LABEL', `Static jumpLabel target '${j.target}' not found in scene '${sceneJson.sceneId}'`, j.spanStack, fallbackFile);
    }

    // 3. Dynamic refs -> Warnings
    for (const dr of dynamicRefs) {
      pushDiag(
        'warning',
        `W_DYNAMIC_${dr.kind.toUpperCase()}`,
        `Dynamic ${dr.kind} expression '${dr.value}' cannot be fully verified statically (consider ; @subscenes / ; @assets contract)`,
        dr.spanStack,
        fallbackFile,
      );
    }

    // 4. Static assets existence & case-sensitivity check
    for (const asset of sceneJson.assets) {
      const lookup = input.assetIndex.lookup(asset.url);
      if (lookup.status === 'ok') {
        usedAssets.add(lookup.canonicalPath);
      } else if (lookup.status === 'case-mismatch') {
        usedAssets.add(lookup.actualPath);
        pushDiag(
          'error',
          'E_ASSET_CASE_MISMATCH',
          `Asset '${asset.url}' has case mismatch on disk (actual: '${lookup.actualPath}')`,
          [{ file: fallbackFile, line: (asset.lineNumber ?? 0) + 1 }],
          fallbackFile,
        );
      } else {
        pushDiag(
          'error',
          'E_MISSING_ASSET',
          `Missing asset '${asset.url}'`,
          [{ file: fallbackFile, line: (asset.lineNumber ?? 0) + 1 }],
          fallbackFile,
        );
      }
    }

    // 5. Dynamic contracts (`; @assets` / `; @subscenes`)
    if (sceneJson.dynamicContracts?.assets) {
      for (const pattern of sceneJson.dynamicContracts.assets) {
        const matched = input.assetIndex.matchGlob(pattern);
        if (matched.length === 0) {
          pushDiag('warning', 'W_CONTRACT_EMPTY_ASSET', `Contract @assets pattern '${pattern}' matched 0 files`, [], fallbackFile);
        } else {
          for (const m of matched) usedAssets.add(m);
        }
      }
    }

    // 6. Subscenes existence + flowchart edges
    for (const sub of sceneJson.subScenes) {
      const targetId = normalizeSceneId(sub);
      const sceneLookup = input.assetIndex.lookup(sub.startsWith('./game/') ? sub : `./game/scene/${sub}`);
      if (!knownSceneIds.has(targetId) && sceneLookup.status === 'missing') {
        pushDiag('error', 'E_MISSING_SCENE', `Referenced scene '${sub}' does not exist`, [], fallbackFile);
      } else if (sceneLookup.status === 'case-mismatch') {
        pushDiag(
          'error',
          'E_SCENE_CASE_MISMATCH',
          `Referenced scene '${sub}' has case mismatch on disk (actual: '${sceneLookup.actualPath}')`,
          [],
          fallbackFile,
        );
      } else {
        edges.push({ from: sceneJson.sceneId, to: targetId, kind: 'static' });
      }
    }

    if (sceneJson.dynamicContracts?.subScenes) {
      for (const sub of sceneJson.dynamicContracts.subScenes) {
        const targetId = normalizeSceneId(sub);
        if (!knownSceneIds.has(targetId)) {
          pushDiag('warning', 'W_CONTRACT_MISSING_SCENE', `Contract @subscenes entry '${sub}' not found`, [], fallbackFile);
        } else {
          edges.push({ from: sceneJson.sceneId, to: targetId, kind: 'contract' });
        }
      }
    }

    // 7. Instruction-level checks: plugin argSchema + choose label targets + appreciation CG/BGM
    for (let i = 0; i < instructions.length; i++) {
      const ins = instructions[i];
      const span = spanStacks[i] ?? [];
      if (!ins.cmdName) continue;

      // Plugin argSchema validation
      const schema = pluginArgSchemas.get(ins.cmdName);
      if (schema && ins.staticArgs) {
        for (const [argKey, expectedType] of Object.entries(schema)) {
          if (!(argKey in ins.staticArgs)) continue;
          const val = ins.staticArgs[argKey];
          if (expectedType === 'number' && typeof val !== 'number') {
            pushDiag('error', 'E_PLUGIN_ARG_TYPE', `Plugin command '${ins.cmdName}' expects arg '${argKey}' to be number, got ${typeof val}`, span, fallbackFile);
          } else if (expectedType === 'boolean' && typeof val !== 'boolean') {
            pushDiag('error', 'E_PLUGIN_ARG_TYPE', `Plugin command '${ins.cmdName}' expects arg '${argKey}' to be boolean, got ${typeof val}`, span, fallbackFile);
          } else if (expectedType === 'string' && typeof val !== 'string') {
            pushDiag('error', 'E_PLUGIN_ARG_TYPE', `Plugin command '${ins.cmdName}' expects arg '${argKey}' to be string, got ${typeof val}`, span, fallbackFile);
          } else if (expectedType === 'asset' && typeof val === 'string' && val && val !== 'none' && !/^https?:\/\//.test(val)) {
            const look = input.assetIndex.lookup(val);
            if (look.status === 'missing') {
              pushDiag('error', 'E_MISSING_ASSET', `Plugin command '${ins.cmdName}' asset arg '${argKey}'='${val}' not found`, span, fallbackFile);
            } else if (look.status === 'case-mismatch') {
              pushDiag('error', 'E_ASSET_CASE_MISMATCH', `Plugin command '${ins.cmdName}' asset arg '${argKey}'='${val}' has case mismatch (actual: '${look.actualPath}')`, span, fallbackFile);
            } else {
              usedAssets.add(look.canonicalPath);
            }
          }
        }
      }

      // Choice validation (label target within scene)
      if (ins.choices) {
        for (const c of ins.choices) {
          if (!c.jumpToScene && typeof c.target === 'string' && c.target.trim()) {
            const lbl = c.target.trim();
            if (!(lbl in sceneJson.labelMap)) {
              pushDiag('error', 'E_MISSING_LABEL', `Choice target label '${lbl}' not found in scene '${sceneJson.sceneId}'`, span, fallbackFile);
            }
          }
        }
      }

      // Collect appreciation gallery entries (unlockCg / unlockBgm)
      if ((ins.cmdName === 'unlockCg' || ins.cmdName === 'unlockBgm') && ins.staticArgs) {
        const rawUrl = typeof ins.staticArgs.content === 'string' ? ins.staticArgs.content : '';
        if (rawUrl && rawUrl !== 'none') {
          const kind = ins.cmdName === 'unlockCg' ? 'cg' : 'bgm';
          const name = typeof ins.staticArgs.name === 'string' ? ins.staticArgs.name : rawUrl;
          const series = typeof ins.staticArgs.series === 'string' ? ins.staticArgs.series : 'default';
          const key = `${kind}:${rawUrl}`;
          if (!seenAppreciation.has(key)) {
            seenAppreciation.add(key);
            appreciationAssets.push({ kind, name, url: rawUrl, series, sceneId: sceneJson.sceneId });
          }
        }
      }
    }
  }

  // Deduplicate flowchart edges
  const seenEdges = new Set<string>();
  const uniqueEdges: IFlowchartGraphEdge[] = [];
  for (const e of edges) {
    const k = `${e.from}->${e.to}:${e.kind}`;
    if (!seenEdges.has(k)) {
      seenEdges.add(k);
      uniqueEdges.push(e);
    }
  }

  // Reachability BFS from entrySceneId
  const adj = new Map<string, string[]>();
  for (const e of uniqueEdges) {
    const list = adj.get(e.from) ?? [];
    list.push(e.to);
    adj.set(e.from, list);
  }
  const visited = new Set<string>();
  const queue = [input.entrySceneId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const next of adj.get(curr) ?? []) {
      if (!visited.has(next)) queue.push(next);
    }
  }

  const allNodes = [...knownSceneIds];
  const unreachable = allNodes.filter((id) => !visited.has(id));
  const allMedia = input.assetIndex.listAllMediaFiles();
  const unusedAssets = allMedia.filter((f) => !usedAssets.has(f));

  return {
    errors,
    warnings,
    flowchartGraph: { nodes: allNodes, edges: uniqueEdges, unreachable },
    appreciationAssets,
    unusedAssets,
  };
}
