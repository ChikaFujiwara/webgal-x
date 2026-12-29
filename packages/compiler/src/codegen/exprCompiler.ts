/**
 * Safe expression & `{var}` string interpolation AOT compiler.
 * Compiles pure expressions into minimal synchronous JS arrow functions `(ctx) => ...`
 * with zero runtime lexer/parser overhead, constant folding, and prototype pollution guards.
 */

const FORBIDDEN_PROPS = new Set(['__proto__', 'constructor', 'prototype']);
const MULTI_OPS = ['===', '!==', '==', '!=', '<=', '>=', '&&', '||'];
const SINGLE_OPS = new Set(['+', '-', '*', '/', '%', '!', '<', '>']);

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

export type ExprAst =
  | { kind: 'literal'; value: unknown }
  | { kind: 'ident'; name: string }
  | { kind: 'array'; items: ExprAst[] }
  | { kind: 'unary'; op: string; arg: ExprAst }
  | { kind: 'binary'; op: string; left: ExprAst; right: ExprAst }
  | { kind: 'ternary'; cond: ExprAst; consequent: ExprAst; alternate: ExprAst }
  | { kind: 'member'; object: ExprAst; property: string | ExprAst; computed: boolean; dottedPath?: string }
  | { kind: 'call'; callee: string; args: ExprAst[]; isStageMethod?: boolean };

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

    if (isDigit(ch) || (ch === '.' && i + 1 < len && isDigit(source[i + 1]))) {
      const start = i;
      let hasDot = false;
      while (i < len && (isDigit(source[i]) || (!hasDot && source[i] === '.'))) {
        if (source[i] === '.') hasDot = true;
        i++;
      }
      tokens.push({ type: 'number', value: Number(source.slice(start, i)) });
      continue;
    }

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
      i++;
      tokens.push({ type: 'string', value: str });
      continue;
    }

    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentPart(source[i])) i++;
      tokens.push({ type: 'ident', value: source.slice(start, i) });
      continue;
    }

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

    if (SINGLE_OPS.has(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    const punct: Record<string, TokenType> = {
      '(': 'lparen',
      ')': 'rparen',
      '[': 'lbracket',
      ']': 'rbracket',
      '.': 'dot',
      ',': 'comma',
      '?': 'question',
      ':': 'colon',
    };
    const pt = punct[ch];
    if (pt) {
      tokens.push({ type: pt, value: ch });
      i++;
      continue;
    }

    throw new Error(`Unexpected character '${ch}' in expression: ${source}`);
  }

  tokens.push({ type: 'eof', value: '' });
  return tokens;
}

class Parser {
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

  public parse(): ExprAst {
    const node = this.parseTernary();
    if (this.peek().type !== 'eof') {
      throw new Error(`Unexpected token ${this.peek().type} (${String(this.peek().value)})`);
    }
    return node;
  }

  private parseTernary(): ExprAst {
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

  private parseOr(): ExprAst {
    let left = this.parseAnd();
    let op: string | null;
    while ((op = this.matchOp(['||']))) {
      left = { kind: 'binary', op, left, right: this.parseAnd() };
    }
    return left;
  }

  private parseAnd(): ExprAst {
    let left = this.parseEquality();
    let op: string | null;
    while ((op = this.matchOp(['&&']))) {
      left = { kind: 'binary', op, left, right: this.parseEquality() };
    }
    return left;
  }

  private parseEquality(): ExprAst {
    let left = this.parseRelational();
    let op: string | null;
    while ((op = this.matchOp(['===', '!==', '==', '!=']))) {
      left = { kind: 'binary', op, left, right: this.parseRelational() };
    }
    return left;
  }

  private parseRelational(): ExprAst {
    let left = this.parseAdditive();
    let op: string | null;
    while ((op = this.matchOp(['<=', '>=', '<', '>']))) {
      left = { kind: 'binary', op, left, right: this.parseAdditive() };
    }
    return left;
  }

  private parseAdditive(): ExprAst {
    let left = this.parseMultiplicative();
    let op: string | null;
    while ((op = this.matchOp(['+', '-']))) {
      left = { kind: 'binary', op, left, right: this.parseMultiplicative() };
    }
    return left;
  }

  private parseMultiplicative(): ExprAst {
    let left = this.parseUnary();
    let op: string | null;
    while ((op = this.matchOp(['*', '/', '%']))) {
      left = { kind: 'binary', op, left, right: this.parseUnary() };
    }
    return left;
  }

  private parseUnary(): ExprAst {
    const op = this.matchOp(['!', '-', '+']);
    if (op) {
      return { kind: 'unary', op, arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): ExprAst {
    let node = this.parsePrimary();
    while (true) {
      const tok = this.peek();
      if (tok.type === 'dot') {
        this.next();
        const propTok = this.expect('ident');
        const propName = String(propTok.value);
        if (FORBIDDEN_PROPS.has(propName)) {
          throw new Error(`Forbidden property access '${propName}' in expression`);
        }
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
      } else if (tok.type === 'lparen') {
        if (node.kind === 'ident') {
          this.next();
          const args = this.parseArgList();
          node = { kind: 'call', callee: node.name, args };
        } else if (
          node.kind === 'member' &&
          !node.computed &&
          node.object.kind === 'ident' &&
          node.object.name === 'stage' &&
          typeof node.property === 'string' &&
          (node.property === 'exists' ||
            node.property === 'figure' ||
            node.property === 'bg' ||
            node.property === 'layerVisible')
        ) {
          this.next();
          const args = this.parseArgList();
          node = { kind: 'call', callee: node.property, args, isStageMethod: true };
        } else {
          break;
        }
      } else {
        break;
      }
    }
    return node;
  }

  private parseArgList(): ExprAst[] {
    const args: ExprAst[] = [];
    if (this.peek().type !== 'rparen') {
      args.push(this.parseTernary());
      while (this.peek().type === 'comma') {
        this.next();
        args.push(this.parseTernary());
      }
    }
    this.expect('rparen');
    return args;
  }

  private parsePrimary(): ExprAst {
    const tok = this.peek();
    if (tok.type === 'number' || tok.type === 'string') {
      this.next();
      return { kind: 'literal', value: tok.value };
    }
    if (tok.type === 'ident') {
      this.next();
      const name = String(tok.value);
      if (FORBIDDEN_PROPS.has(name)) {
        throw new Error(`Forbidden identifier '${name}' in expression`);
      }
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
      const items: ExprAst[] = [];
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

export function parseExpressionAst(source: string): ExprAst {
  const trimmed = source.trim();
  const tokens = tokenize(trimmed);
  return new Parser(tokens).parse();
}

export interface IExprCompileOptions {
  /** Compile-time constants (from `const` table or bound macro literal args). */
  constEnv?: Readonly<Record<string, unknown>>;
  /** Pure functions available for compile-time constant folding. */
  pureFunctions?: Readonly<Record<string, (...args: any[]) => unknown>>;
  /** When true, bare unknown identifiers compile to fallback identifier string (`setVar:name=Alice;`). */
  missingIdentifierAsString?: boolean;
}

export type CompiledExprResult =
  | { isConst: true; value: unknown }
  | { isConst: false; code: string };

const BUILTIN_PURE_FUNCTIONS: Readonly<Record<string, (...args: any[]) => unknown>> = {
  floor: (x) => Math.floor(Number(x)),
  ceil: (x) => Math.ceil(Number(x)),
  round: (x) => Math.round(Number(x)),
  abs: (x) => Math.abs(Number(x)),
  min: (...args) => Math.min(...args.map(Number)),
  max: (...args) => Math.max(...args.map(Number)),
  pow: (a, b) => Math.pow(Number(a), Number(b)),
  sqrt: (x) => Math.sqrt(Number(x)),
  clamp: (v, lo, hi) => Math.max(Number(lo), Math.min(Number(hi), Number(v))),
  int: (x) => Number(x),
  num: (x) => Number(x),
  str: (x) => (x === null || x === undefined ? '' : String(x)),
  bool: (x) => Boolean(x),
  len: (v) => {
    if (typeof v === 'string' || Array.isArray(v)) return v.length;
    if (v && typeof v === 'object') return Object.keys(v).length;
    return 0;
  },
  includes: (c, x) => (typeof c === 'string' ? c.includes(String(x ?? '')) : Array.isArray(c) ? c.includes(x) : false),
  contains: (c, x) => (typeof c === 'string' ? c.includes(String(x ?? '')) : Array.isArray(c) ? c.includes(x) : false),
  startsWith: (s, p) => String(s ?? '').startsWith(String(p ?? '')),
  endsWith: (s, p) => String(s ?? '').endsWith(String(p ?? '')),
  substr: (s, start, len) => {
    const str = String(s ?? '');
    const st = Number(start ?? 0);
    return len !== undefined ? str.slice(st, st + Number(len)) : str.slice(st);
  },
  slice: (t, s, e) =>
    typeof t === 'string' || Array.isArray(t)
      ? t.slice(s !== undefined ? Number(s) : undefined, e !== undefined ? Number(e) : undefined)
      : '',
  trim: (s) => String(s ?? '').trim(),
  lower: (s) => String(s ?? '').toLowerCase(),
  upper: (s) => String(s ?? '').toUpperCase(),
};

const hasOwn = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

function isPrimitiveLiteral(v: unknown): boolean {
  return v === null || v === undefined || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

function foldAst(
  node: ExprAst,
  constEnv: Readonly<Record<string, unknown>>,
  pureFns: Readonly<Record<string, (...args: any[]) => unknown>>,
): ExprAst {
  switch (node.kind) {
    case 'literal':
      return node;
    case 'ident':
      if (hasOwn(constEnv, node.name) && isPrimitiveLiteral(constEnv[node.name])) {
        return { kind: 'literal', value: constEnv[node.name] };
      }
      return node;
    case 'array': {
      const items = node.items.map((item) => foldAst(item, constEnv, pureFns));
      if (items.every((it) => it.kind === 'literal')) {
        return { kind: 'literal', value: items.map((it) => (it as { value: unknown }).value) };
      }
      return { kind: 'array', items };
    }
    case 'unary': {
      const arg = foldAst(node.arg, constEnv, pureFns);
      if (arg.kind === 'literal') {
        if (node.op === '!') return { kind: 'literal', value: !arg.value };
        if (node.op === '-') return { kind: 'literal', value: -Number(arg.value) };
        if (node.op === '+') return { kind: 'literal', value: +Number(arg.value) };
      }
      return { kind: 'unary', op: node.op, arg };
    }
    case 'binary': {
      const left = foldAst(node.left, constEnv, pureFns);
      const right = foldAst(node.right, constEnv, pureFns);
      if (left.kind === 'literal' && right.kind === 'literal') {
        const l = left.value as any;
        const r = right.value as any;
        switch (node.op) {
          case '+':
            return { kind: 'literal', value: l + r };
          case '-':
            return { kind: 'literal', value: l - r };
          case '*':
            return { kind: 'literal', value: l * r };
          case '/':
            return { kind: 'literal', value: l / r };
          case '%':
            return { kind: 'literal', value: l % r };
          case '==':
            // eslint-disable-next-line eqeqeq
            return { kind: 'literal', value: l == r };
          case '!=':
            // eslint-disable-next-line eqeqeq
            return { kind: 'literal', value: l != r };
          case '===':
            return { kind: 'literal', value: l === r };
          case '!==':
            return { kind: 'literal', value: l !== r };
          case '<':
            return { kind: 'literal', value: l < r };
          case '<=':
            return { kind: 'literal', value: l <= r };
          case '>':
            return { kind: 'literal', value: l > r };
          case '>=':
            return { kind: 'literal', value: l >= r };
          case '&&':
            return { kind: 'literal', value: l ? r : l };
          case '||':
            return { kind: 'literal', value: l ? l : r };
        }
      }
      return { kind: 'binary', op: node.op, left, right };
    }
    case 'ternary': {
      const cond = foldAst(node.cond, constEnv, pureFns);
      const consequent = foldAst(node.consequent, constEnv, pureFns);
      const alternate = foldAst(node.alternate, constEnv, pureFns);
      if (cond.kind === 'literal') {
        return cond.value ? consequent : alternate;
      }
      return { kind: 'ternary', cond, consequent, alternate };
    }
    case 'member': {
      if (!node.computed && node.dottedPath && hasOwn(constEnv, node.dottedPath)) {
        const v = constEnv[node.dottedPath];
        if (isPrimitiveLiteral(v)) {
          return { kind: 'literal', value: v };
        }
      }
      const object = foldAst(node.object, constEnv, pureFns);
      const property = node.computed ? foldAst(node.property as ExprAst, constEnv, pureFns) : node.property;
      return { kind: 'member', object, property, computed: node.computed, dottedPath: node.dottedPath };
    }
    case 'call': {
      const args = node.args.map((a) => foldAst(a, constEnv, pureFns));
      if (!node.isStageMethod && args.every((a) => a.kind === 'literal')) {
        const fn = hasOwn(pureFns, node.callee)
          ? pureFns[node.callee]
          : hasOwn(BUILTIN_PURE_FUNCTIONS, node.callee)
          ? BUILTIN_PURE_FUNCTIONS[node.callee]
          : undefined;
        if (fn) {
          try {
            const val = fn(...args.map((a) => (a as { value: unknown }).value));
            if (isPrimitiveLiteral(val)) {
              return { kind: 'literal', value: val };
            }
          } catch {
            // Leave unfolded if compile-time evaluation throws
          }
        }
      }
      return { kind: 'call', callee: node.callee, args, isStageMethod: node.isStageMethod };
    }
  }
}

function serializeLiteral(value: unknown): string {
  if (value === undefined) return 'undefined';
  return JSON.stringify(value);
}

function emitNode(node: ExprAst, options: IExprCompileOptions): string {
  switch (node.kind) {
    case 'literal':
      return serializeLiteral(node.value);
    case 'ident':
      if (options.missingIdentifierAsString) {
        return `(ctx.get(${JSON.stringify(node.name)}) ?? ${JSON.stringify(node.name)})`;
      }
      return `ctx.get(${JSON.stringify(node.name)})`;
    case 'array':
      return `[${node.items.map((it) => emitNode(it, options)).join(', ')}]`;
    case 'unary':
      return `(${node.op}(${emitNode(node.arg, options)}))`;
    case 'binary':
      return `(${emitNode(node.left, options)} ${node.op} ${emitNode(node.right, options)})`;
    case 'ternary':
      return `(${emitNode(node.cond, options)} ? ${emitNode(node.consequent, options)} : ${emitNode(node.alternate, options)})`;
    case 'member': {
      if (!node.computed && node.dottedPath) {
        if (node.dottedPath.startsWith('$')) {
          return `ctx.get(${JSON.stringify(node.dottedPath)})`;
        }
        const keyLit = JSON.stringify(node.property as string);
        const objCode = emitNode(node.object, options);
        return `(ctx.get(${JSON.stringify(node.dottedPath)}) !== undefined ? ctx.get(${JSON.stringify(node.dottedPath)}) : ctx.prop(${objCode}, ${keyLit}))`;
      }
      const objCode = emitNode(node.object, options);
      const propCode = node.computed
        ? emitNode(node.property as ExprAst, options)
        : JSON.stringify(node.property as string);
      return `ctx.prop(${objCode}, ${propCode})`;
    }
    case 'call': {
      const argCodes = node.args.map((a) => emitNode(a, options)).join(', ');
      if (node.isStageMethod) {
        return `ctx.stage.${node.callee}(${argCodes})`;
      }
      if (node.callee === 'defined' || node.callee === 'hasVar') {
        const firstArg = node.args[0];
        if (firstArg && firstArg.kind === 'literal') {
          return `(ctx.get(${JSON.stringify(String(firstArg.value))}) !== undefined)`;
        }
      }
      return `ctx.fn[${JSON.stringify(node.callee)}](${argCodes})`;
    }
  }
}

/**
 * Compile a pure WebGAL expression into either a folded compile-time constant
 * or a synchronous arrow function source string `(ctx) => ...`.
 */
export function compileExpression(
  source: string,
  options: IExprCompileOptions = {},
): CompiledExprResult {
  const trimmed = source.trim();
  if (!trimmed) {
    return { isConst: true, value: '' };
  }
  const ast = parseExpressionAst(trimmed);
  const folded = foldAst(ast, options.constEnv ?? {}, options.pureFunctions ?? {});
  if (folded.kind === 'literal') {
    return { isConst: true, value: folded.value };
  }
  return { isConst: false, code: `(ctx) => ${emitNode(folded, options)}` };
}

/**
 * Compile a `setVar` right-hand side value expression, preserving WebGAL's
 * bare-literal fallback (`setVar:bg=bg.webp;`, `setVar:heroine=WebGAL;`).
 */
export function compileSetVarValue(
  valExp: string,
  options: IExprCompileOptions = {},
): CompiledExprResult {
  const trimmed = valExp.trim();
  if (trimmed.length === 0) {
    return { isConst: true, value: '' };
  }
  if (trimmed === 'true' || trimmed === 'false') {
    return { isConst: true, value: trimmed === 'true' };
  }
  if (!Number.isNaN(Number(trimmed))) {
    return { isConst: true, value: Number(trimmed) };
  }
  // Check const env directly for bare identifier
  const constEnv = options.constEnv ?? {};
  if (/^[a-zA-Z_$][a-zA-Z0-9_$.]*$/.test(trimmed)) {
    if (hasOwn(constEnv, trimmed)) {
      return { isConst: true, value: constEnv[trimmed] };
    }
    if (trimmed.startsWith('$')) {
      return { isConst: false, code: `(ctx) => ctx.get(${JSON.stringify(trimmed)})` };
    }
    return {
      isConst: false,
      code: `(ctx) => (ctx.get(${JSON.stringify(trimmed)}) ?? ${JSON.stringify(trimmed)})`,
    };
  }
  // Bare string without quotes or operators (e.g. bg01.webp or 中文文本)
  if (
    !trimmed.startsWith("'") &&
    !trimmed.startsWith('"') &&
    !trimmed.startsWith('[') &&
    !/[+\-*/%?:<>=!&|()]/.test(trimmed)
  ) {
    if (hasOwn(constEnv, trimmed)) {
      return { isConst: true, value: constEnv[trimmed] };
    }
    return {
      isConst: false,
      code: `(ctx) => (ctx.get(${JSON.stringify(trimmed)}) ?? ${JSON.stringify(trimmed)})`,
    };
  }
  return compileExpression(trimmed, { ...options, missingIdentifierAsString: true });
}

/**
 * Regex for valid WebGAL `{var}` interpolation placeholders.
 * Deliberately rejects JSON objects (which contain `"`, `'`, `:`, `,`, or nested braces).
 */
const INTERPOLATION_RE = /(?<!\\)\{([a-zA-Z_$\u4e00-\u9fa5][a-zA-Z0-9_$.\u4e00-\u9fa5]*)\}/g;

export function hasInterpolation(text: string): boolean {
  INTERPOLATION_RE.lastIndex = 0;
  return INTERPOLATION_RE.test(text);
}

export function hasEscapedBraces(text: string): boolean {
  return text.includes('\\{') || text.includes('\\}');
}

export function unescapeBraces(text: string): string {
  return text.replace(/\\{/g, '{').replace(/\\}/g, '}');
}

/**
 * Compile a string that may contain `{var}` interpolation placeholders and/or `\{...\}` escapes.
 * If all placeholders fold to constants (or none exist), returns `{ isConst: true, value }`.
 * Otherwise returns a JS template literal expression string referencing `ctx.str(...)`.
 */
export function compileInterpolatedString(
  input: string,
  constEnv: Readonly<Record<string, unknown>> = {},
): CompiledExprResult {
  if (!hasInterpolation(input)) {
    return { isConst: true, value: unescapeBraces(input) };
  }

  const parts: Array<{ kind: 'lit'; text: string } | { kind: 'var'; name: string }> = [];
  let lastIdx = 0;
  let hasDynamic = false;

  INTERPOLATION_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INTERPOLATION_RE.exec(input)) !== null) {
    if (match.index > lastIdx) {
      parts.push({ kind: 'lit', text: unescapeBraces(input.slice(lastIdx, match.index)) });
    }
    const varName = match[1];
    if (hasOwn(constEnv, varName) && isPrimitiveLiteral(constEnv[varName])) {
      parts.push({ kind: 'lit', text: constEnv[varName] === undefined || constEnv[varName] === null ? '' : String(constEnv[varName]) });
    } else {
      parts.push({ kind: 'var', name: varName });
      hasDynamic = true;
    }
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < input.length) {
    parts.push({ kind: 'lit', text: unescapeBraces(input.slice(lastIdx)) });
  }

  if (!hasDynamic) {
    return {
      isConst: true,
      value: parts.map((p) => (p.kind === 'lit' ? p.text : '')).join(''),
    };
  }

  const tpl = parts
    .map((p) => {
      if (p.kind === 'lit') {
        return p.text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
      }
      return `\${ctx.str(${JSON.stringify(p.name)})}`;
    })
    .join('');

  return { isConst: false, code: `(ctx) => \`${tpl}\`` };
}

/**
 * Resolve `%arg|default` template placeholder syntax used in macro definitions.
 */
export function substituteMacroPercentArgs(
  text: string,
  boundArgs: Readonly<Record<string, unknown>>,
): string {
  return text.replace(/%([a-zA-Z_][a-zA-Z0-9_]*)(?:\|([^%\s;]+))?/g, (full, name: string, def?: string) => {
    if (hasOwn(boundArgs, name) && boundArgs[name] !== undefined) {
      return String(boundArgs[name]);
    }
    if (def !== undefined) {
      return def;
    }
    return full;
  });
}

export function isDynamicExpressionSyntax(text: string): boolean {
  return hasInterpolation(text);
}
