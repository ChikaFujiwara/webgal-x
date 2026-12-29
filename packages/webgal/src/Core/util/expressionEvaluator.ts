import random from 'lodash/random';

export interface EvaluateOptions {
  /**
   * When true, bare identifiers that resolve to `undefined` evaluate to their identifier name string.
   * Useful for `setVar:name=Alice;` backward compatibility.
   */
  missingIdentifierAsString?: boolean;
}

type TokenType =
  | 'number'
  | 'string'
  | 'ident'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'lbracket'
  | 'rbracket'
  | 'dot'
  | 'comma'
  | 'question'
  | 'colon'
  | 'eof';

interface Token {
  type: TokenType;
  value: string | number;
}

const FORBIDDEN_PROPS = new Set(['__proto__', 'constructor', 'prototype']);

const MULTI_OPS = ['===', '!==', '==', '!=', '<=', '>=', '&&', '||'];
const SINGLE_OPS = new Set(['+', '-', '*', '/', '%', '!', '<', '>']);

function isIdentStart(ch: string): boolean {
  return /[a-zA-Z_$\u4e00-\u9fa5]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[a-zA-Z0-9_$\u4e00-\u9fa5]/.test(ch);
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = source.length;

  while (i < len) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++;
      continue;
    }

    // Numbers
    if (isDigit(ch) || (ch === '.' && i + 1 < len && isDigit(source[i + 1]))) {
      let start = i;
      let hasDot = false;
      while (i < len && (isDigit(source[i]) || (!hasDot && source[i] === '.'))) {
        if (source[i] === '.') hasDot = true;
        i++;
      }
      tokens.push({ type: 'number', value: Number(source.slice(start, i)) });
      continue;
    }

    // Strings
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      let str = '';
      while (i < len && source[i] !== quote) {
        if (source[i] === '\\' && i + 1 < len) {
          i++;
          const esc = source[i];
          if (esc === 'n') str += '\n';
          else if (esc === 't') str += '\t';
          else if (esc === 'r') str += '\r';
          else str += esc;
        } else {
          str += source[i];
        }
        i++;
      }
      if (i >= len) {
        throw new Error(`Unterminated string literal in expression: ${source}`);
      }
      i++; // consume closing quote
      tokens.push({ type: 'string', value: str });
      continue;
    }

    // Identifiers
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentPart(source[i])) i++;
      tokens.push({ type: 'ident', value: source.slice(start, i) });
      continue;
    }

    // Multi-char operators
    let matchedMulti = '';
    for (const op of MULTI_OPS) {
      if (source.startsWith(op, i)) {
        matchedMulti = op;
        break;
      }
    }
    if (matchedMulti) {
      tokens.push({ type: 'op', value: matchedMulti });
      i += matchedMulti.length;
      continue;
    }

    // Single-char operators & punctuation
    if (SINGLE_OPS.has(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen', value: ch });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ch });
      i++;
      continue;
    }
    if (ch === '[') {
      tokens.push({ type: 'lbracket', value: ch });
      i++;
      continue;
    }
    if (ch === ']') {
      tokens.push({ type: 'rbracket', value: ch });
      i++;
      continue;
    }
    if (ch === '.') {
      tokens.push({ type: 'dot', value: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ch });
      i++;
      continue;
    }
    if (ch === '?') {
      tokens.push({ type: 'question', value: ch });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'colon', value: ch });
      i++;
      continue;
    }

    throw new Error(`Unexpected character '${ch}' in expression: ${source}`);
  }

  tokens.push({ type: 'eof', value: '' });
  return tokens;
}

type AstNode =
  | { kind: 'literal'; value: unknown }
  | { kind: 'ident'; name: string }
  | { kind: 'array'; items: AstNode[] }
  | { kind: 'unary'; op: string; arg: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'ternary'; cond: AstNode; consequent: AstNode; alternate: AstNode }
  | { kind: 'member'; object: AstNode; property: string | AstNode; computed: boolean; dottedPath?: string }
  | { kind: 'call'; callee: string; args: AstNode[] };

class ExprParser {
  private pos = 0;

  public constructor(private readonly tokens: Token[]) {}

  private peek(): Token {
    return this.tokens[this.pos] ?? { type: 'eof', value: '' };
  }

  private next(): Token {
    const tok = this.peek();
    this.pos++;
    return tok;
  }

  private matchOp(ops: string[]): string | null {
    const tok = this.peek();
    if (tok.type === 'op' && ops.includes(String(tok.value))) {
      this.pos++;
      return String(tok.value);
    }
    return null;
  }

  private expect(type: TokenType): Token {
    const tok = this.peek();
    if (tok.type !== type) {
      throw new Error(`Expected ${type} but got ${tok.type} (${String(tok.value)})`);
    }
    this.pos++;
    return tok;
  }

  public parse(): AstNode {
    const node = this.parseTernary();
    if (this.peek().type !== 'eof') {
      throw new Error(`Unexpected token ${this.peek().type} (${String(this.peek().value)})`);
    }
    return node;
  }

  private parseTernary(): AstNode {
    const cond = this.parseOr();
    if (this.peek().type === 'question') {
      this.next();
      const consequent = this.parseTernary();
      this.expect('colon');
      const alternate = this.parseTernary();
      return { kind: 'ternary', cond, consequent, alternate };
    }
    return cond;
  }

  private parseOr(): AstNode {
    let left = this.parseAnd();
    let op: string | null;
    while ((op = this.matchOp(['||']))) {
      left = { kind: 'binary', op, left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): AstNode {
    let left = this.parseEquality();
    let op: string | null;
    while ((op = this.matchOp(['&&']))) {
      left = { kind: 'binary', op, left, right: this.parseEquality() };
    }
    return left;
  }

  private parseEquality(): AstNode {
    let left = this.parseRelational();
    let op: string | null;
    while ((op = this.matchOp(['===', '!==', '==', '!=']))) {
      left = { kind: 'binary', op, left, right: this.parseRelational() };
    }
    return left;
  }

  private parseRelational(): AstNode {
    let left = this.parseAdditive();
    let op: string | null;
    while ((op = this.matchOp(['<=', '>=', '<', '>']))) {
      left = { kind: 'binary', op, left, right: this.parseAdditive() };
    }
    return left;
  }

  private parseAdditive(): AstNode {
    let left = this.parseMultiplicative();
    let op: string | null;
    while ((op = this.matchOp(['+', '-']))) {
      left = { kind: 'binary', op, left, right: this.parseMultiplicative() };
    }
    return left;
  }

  private parseMultiplicative(): AstNode {
    let left = this.parseUnary();
    let op: string | null;
    while ((op = this.matchOp(['*', '/', '%']))) {
      left = { kind: 'binary', op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): AstNode {
    const op = this.matchOp(['!', '-', '+']);
    if (op) {
      return { kind: 'unary', op, arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): AstNode {
    let node = this.parsePrimary();
    while (true) {
      const tok = this.peek();
      if (tok.type === 'dot') {
        this.next();
        const propTok = this.expect('ident');
        const propName = String(propTok.value);
        let dottedPath: string | undefined;
        if (node.kind === 'ident') {
          dottedPath = `${node.name}.${propName}`;
        } else if (node.kind === 'member' && node.dottedPath) {
          dottedPath = `${node.dottedPath}.${propName}`;
        }
        node = { kind: 'member', object: node, property: propName, computed: false, dottedPath };
      } else if (tok.type === 'lbracket') {
        this.next();
        const indexExpr = this.parseTernary();
        this.expect('rbracket');
        node = { kind: 'member', object: node, property: indexExpr, computed: true };
      } else if (tok.type === 'lparen' && node.kind === 'ident') {
        this.next();
        const args: AstNode[] = [];
        if (this.peek().type !== 'rparen') {
          args.push(this.parseTernary());
          while (this.peek().type === 'comma') {
            this.next();
            args.push(this.parseTernary());
          }
        }
        this.expect('rparen');
        node = { kind: 'call', callee: node.name, args };
      } else {
        break;
      }
    }
    return node;
  }

  private parsePrimary(): AstNode {
    const tok = this.peek();
    if (tok.type === 'number' || tok.type === 'string') {
      this.next();
      return { kind: 'literal', value: tok.value };
    }
    if (tok.type === 'ident') {
      this.next();
      const name = String(tok.value);
      if (name === 'true') return { kind: 'literal', value: true };
      if (name === 'false') return { kind: 'literal', value: false };
      if (name === 'null') return { kind: 'literal', value: null };
      if (name === 'undefined') return { kind: 'literal', value: undefined };
      return { kind: 'ident', name };
    }
    if (tok.type === 'lparen') {
      this.next();
      const expr = this.parseTernary();
      this.expect('rparen');
      return expr;
    }
    if (tok.type === 'lbracket') {
      this.next();
      const items: AstNode[] = [];
      if (this.peek().type !== 'rbracket') {
        items.push(this.parseTernary());
        while (this.peek().type === 'comma') {
          this.next();
          items.push(this.parseTernary());
        }
      }
      this.expect('rbracket');
      return { kind: 'array', items };
    }
    throw new Error(`Unexpected token ${tok.type} (${String(tok.value)})`);
  }
}

function callBuiltin(name: string, args: unknown[], resolveVar: (name: string) => unknown): unknown {
  switch (name) {
    case 'random':
      return args.length ? random(...(args as Parameters<typeof random>)) : Math.random();
    case 'floor':
      return Math.floor(Number(args[0]));
    case 'ceil':
      return Math.ceil(Number(args[0]));
    case 'round':
      return Math.round(Number(args[0]));
    case 'abs':
      return Math.abs(Number(args[0]));
    case 'min':
      return Math.min(...args.map(Number));
    case 'max':
      return Math.max(...args.map(Number));
    case 'pow':
      return Math.pow(Number(args[0]), Number(args[1]));
    case 'sqrt':
      return Math.sqrt(Number(args[0]));
    case 'clamp': {
      const v = Number(args[0]);
      const lo = Number(args[1]);
      const hi = Number(args[2]);
      return Math.max(lo, Math.min(hi, v));
    }
    case 'int':
    case 'num':
      return Number(args[0]);
    case 'str':
      return args[0] === null || args[0] === undefined ? '' : String(args[0]);
    case 'bool':
      return Boolean(args[0]);
    case 'len': {
      const v = args[0];
      if (typeof v === 'string' || Array.isArray(v)) return v.length;
      if (v && typeof v === 'object') return Object.keys(v).length;
      return 0;
    }
    case 'includes':
    case 'contains': {
      const container = args[0];
      if (typeof container === 'string') return container.includes(String(args[1] ?? ''));
      if (Array.isArray(container)) return container.includes(args[1]);
      return false;
    }
    case 'startsWith':
      return String(args[0] ?? '').startsWith(String(args[1] ?? ''));
    case 'endsWith':
      return String(args[0] ?? '').endsWith(String(args[1] ?? ''));
    case 'substr': {
      const s = String(args[0] ?? '');
      const start = Number(args[1] ?? 0);
      return args.length >= 3 ? s.slice(start, start + Number(args[2])) : s.slice(start);
    }
    case 'slice': {
      const target = args[0];
      const start = args[1] !== undefined ? Number(args[1]) : undefined;
      const end = args[2] !== undefined ? Number(args[2]) : undefined;
      if (typeof target === 'string' || Array.isArray(target)) return target.slice(start, end);
      return '';
    }
    case 'trim':
      return String(args[0] ?? '').trim();
    case 'lower':
      return String(args[0] ?? '').toLowerCase();
    case 'upper':
      return String(args[0] ?? '').toUpperCase();
    case 'defined':
    case 'hasVar':
      return resolveVar(String(args[0] ?? '')) !== undefined;
    default:
      throw new Error(`Unknown function: ${name}`);
  }
}

function evalNode(node: AstNode, resolveVar: (name: string) => unknown, options: EvaluateOptions): unknown {
  switch (node.kind) {
    case 'literal':
      return node.value;
    case 'ident': {
      const val = resolveVar(node.name);
      if (val === undefined && options.missingIdentifierAsString) {
        return node.name;
      }
      return val;
    }
    case 'array':
      return node.items.map((item) => evalNode(item, resolveVar, options));
    case 'unary': {
      const val = evalNode(node.arg, resolveVar, options);
      if (node.op === '!') return !val;
      if (node.op === '-') return -Number(val);
      if (node.op === '+') return +Number(val);
      return val;
    }
    case 'binary': {
      if (node.op === '||') {
        const left = evalNode(node.left, resolveVar, options);
        return left ? left : evalNode(node.right, resolveVar, options);
      }
      if (node.op === '&&') {
        const left = evalNode(node.left, resolveVar, options);
        return left ? evalNode(node.right, resolveVar, options) : left;
      }
      const left = evalNode(node.left, resolveVar, options) as any;
      const right = evalNode(node.right, resolveVar, options) as any;
      switch (node.op) {
        case '+':
          return left + right;
        case '-':
          return left - right;
        case '*':
          return left * right;
        case '/':
          return left / right;
        case '%':
          return left % right;
        case '==':
          // eslint-disable-next-line eqeqeq
          return left == right;
        case '!=':
          // eslint-disable-next-line eqeqeq
          return left != right;
        case '===':
          return left === right;
        case '!==':
          return left !== right;
        case '<':
          return left < right;
        case '<=':
          return left <= right;
        case '>':
          return left > right;
        case '>=':
          return left >= right;
        default:
          throw new Error(`Unknown binary operator: ${node.op}`);
      }
    }
    case 'ternary':
      return evalNode(node.cond, resolveVar, options)
        ? evalNode(node.consequent, resolveVar, options)
        : evalNode(node.alternate, resolveVar, options);
    case 'member': {
      if (!node.computed && node.dottedPath) {
        const direct = resolveVar(node.dottedPath);
        if (direct !== undefined || node.dottedPath.startsWith('$')) {
          return direct;
        }
      }
      const obj = evalNode(node.object, resolveVar, options) as Record<string, unknown> | null | undefined;
      if (obj === null || obj === undefined) return undefined;
      const prop = node.computed ? evalNode(node.property as AstNode, resolveVar, options) : node.property;
      const key = String(prop);
      if (FORBIDDEN_PROPS.has(key)) return undefined;
      return (obj as any)[key];
    }
    case 'call': {
      const evaluatedArgs = node.args.map((arg) => evalNode(arg, resolveVar, options));
      return callBuiltin(node.callee, evaluatedArgs, resolveVar);
    }
  }
}

/**
 * Pure AST expression evaluator with zero `eval` or `new Function`.
 */
export function evaluateExpression(
  source: string,
  resolveVar: (name: string) => unknown,
  options: EvaluateOptions = {},
): unknown {
  const trimmed = source.trim();
  if (!trimmed) return undefined;
  const tokens = tokenize(trimmed);
  const parser = new ExprParser(tokens);
  const ast = parser.parse();
  return evalNode(ast, resolveVar, options);
}

/**
 * Evaluate a script condition string to boolean. Returns `false` on parse error.
 */
export function evaluateCondition(source: string, resolveVar: (name: string) => unknown): boolean {
  try {
    return Boolean(evaluateExpression(source, resolveVar));
  } catch {
    return false;
  }
}
