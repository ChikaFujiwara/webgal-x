import { evaluateExpression } from '@/Core/util/expressionEvaluator';

export function strIf(s: string) {
  try {
    return evaluateExpression(s, () => undefined);
  } catch {
    return false;
  }
}
