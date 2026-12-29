/**
 * Read-only Stage Query context exposed to `IEvalContext.stage`.
 * Synchronously inspects `calculationStageState` (deterministic, zero side effects).
 */
import type { IStageQueryBgInfo, IStageQueryContext, IStageQueryFigureInfo } from '@webgal/compiler/ir';
import { figureStateKeyByPosition, FIGURE_POSITIONS, IStageState } from '@/Core/Modules/stage/stageInterface';
import { STAGE_KEYS } from '@/Core/constants';

function findTransform(stage: IStageState, target: string) {
  return stage.effects.find((e) => e.target === target)?.transform;
}

export function createStageQuery(getCalcState: () => IStageState): IStageQueryContext {
  const getFigureSrc = (stage: IStageState, id: string): string | undefined => {
    // Check preset standard positions (`fig-center`, `fig-left`, ... or bare `center`, `left`, ...)
    for (const pos of FIGURE_POSITIONS) {
      if (id === `fig-${pos}` || id === pos) {
        const key = figureStateKeyByPosition[pos];
        const src = stage[key];
        if (typeof src === 'string' && src !== '') return src;
      }
    }
    const free = stage.freeFigure.find((f) => f.key === id);
    if (free && free.name !== '') return free.name;
    const ch = (stage.characterFigures ?? []).find((c) => c.key === id);
    if (ch && ch.name !== '') return ch.name;
    return undefined;
  };

  return {
    exists(target: string): boolean {
      const stage = getCalcState();
      if (target === STAGE_KEYS.BGMAIN || target === 'bg' || target === 'bg-main') {
        return stage.bgName !== '';
      }
      if (target === STAGE_KEYS.STAGE_MAIN) {
        return true;
      }
      return getFigureSrc(stage, target) !== undefined;
    },

    figure(id: string): Readonly<IStageQueryFigureInfo> | undefined {
      const stage = getCalcState();
      const normalizedId = FIGURE_POSITIONS.includes(id as any) ? `fig-${id}` : id;
      const free = stage.freeFigure.find((f) => f.key === id || f.key === normalizedId);
      const src = getFigureSrc(stage, id) ?? getFigureSrc(stage, normalizedId);
      if (src === undefined && !free) return undefined;

      const t = findTransform(stage, normalizedId) ?? findTransform(stage, id);
      const x = free?.left ?? t?.position?.x ?? 0;
      const y = free?.top ?? t?.position?.y ?? 0;
      const scaleX = t?.scale?.x ?? 1;
      const scaleY = t?.scale?.y ?? 1;
      const opacity = t?.alpha ?? 1;

      return Object.freeze({
        x,
        y,
        scaleX,
        scaleY,
        opacity,
        src: src ?? free?.name ?? '',
      });
    },

    bg(): Readonly<IStageQueryBgInfo> | undefined {
      const stage = getCalcState();
      if (!stage.bgName) return undefined;
      const t = findTransform(stage, STAGE_KEYS.BGMAIN);
      return Object.freeze({
        src: stage.bgName,
        x: t?.position?.x ?? 0,
        y: t?.position?.y ?? 0,
        scaleX: t?.scale?.x ?? 1,
        scaleY: t?.scale?.y ?? 1,
      });
    },

    layerVisible(id: string): boolean {
      const stage = getCalcState();
      if (id === STAGE_KEYS.BGMAIN || id === 'bg' || id === 'bg-main') {
        if (!stage.bgName) return false;
        const t = findTransform(stage, STAGE_KEYS.BGMAIN);
        return (t?.alpha ?? 1) > 0;
      }
      const fig = this.figure(id);
      return fig !== undefined && fig.opacity > 0;
    },
  };
}
