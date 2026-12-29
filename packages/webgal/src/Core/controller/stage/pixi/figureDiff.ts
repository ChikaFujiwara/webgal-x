export interface FigureDiffMark {
  sourceUrl: string;
  targetUrl: string;
  mode: 'diff' | 'replace';
  duration: number;
  ease: string;
  oldAlpha?: number;
  newAlpha?: number;
  preserveOrder: boolean;
}

/** 内核的一次性换图意图，不保存状态快照，也不管理动画。 */
export class FigureDiffManager {
  private readonly marks = new Map<string, FigureDiffMark>();

  /** 同一次提交内连续换图（A→B→C）时，起点与起始透明度仍是尚在舞台上的 A。 */
  public mark(key: string, mark: FigureDiffMark) {
    const existing = this.marks.get(key);
    const sourceUrl = existing?.sourceUrl ?? mark.sourceUrl;
    const oldAlpha = existing ? existing.oldAlpha : mark.oldAlpha;
    const preserveOrder = existing ? existing.preserveOrder || mark.preserveOrder : mark.preserveOrder;
    this.marks.set(key, {
      ...mark,
      sourceUrl,
      oldAlpha,
      preserveOrder,
    });
  }

  public peek(key: string): FigureDiffMark | undefined {
    return this.marks.get(key);
  }

  /** 只匹配实际上屏的源图；无论是否匹配，本次尝试都会消费标记。 */
  public consume(key: string, sourceUrl: string, targetUrl: string): FigureDiffMark | undefined {
    const mark = this.marks.get(key);
    this.marks.delete(key);
    if (!mark || mark.sourceUrl !== sourceUrl || mark.targetUrl !== targetUrl) {
      return undefined;
    }
    return mark;
  }

  /** 覆盖目标时清除单个标记；演算被丢弃、舞台重建或提交结束时清除全部。 */
  public clear(key?: string) {
    if (key === undefined) this.marks.clear();
    else this.marks.delete(key);
  }
}
