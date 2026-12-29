export interface IFigureMoveIntent {
  duration: number;
  ease: string;
}

/**
 * Ephemeral in-place layout tween intents keyed by figure slot key.
 * Not serialized into saves; cleared on stage replacement and after each sync.
 */
export class FigureMoveManager {
  private intents = new Map<string, IFigureMoveIntent>();

  public mark(key: string, intent: IFigureMoveIntent): void {
    this.intents.set(key, intent);
  }

  public consume(key: string): IFigureMoveIntent | undefined {
    const intent = this.intents.get(key);
    if (intent) {
      this.intents.delete(key);
    }
    return intent;
  }

  public clear(key?: string): void {
    if (key !== undefined) {
      this.intents.delete(key);
      return;
    }
    this.intents.clear();
  }
}
