/**
 * Structural validator for external / multi-frontend H-IR scenes (e.g. KAG3/KRKR2 -> H-IR).
 * Zero Node/DOM dependencies.
 */

const VALID_SCOPES = new Set(['local', 'temp', 'stage', 'global']);

const VALID_KINDS = new Set([
  'cmd',
  'setVar',
  'constDef',
  'label',
  'jumpLabel',
  'waitPerform',
  'if',
  'while',
  'macroDef',
  'callMacro',
  'return',
  'checkpoint',
  'nop',
]);

function validateNode(node: unknown, path: string, errors: string[]): void {
  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    errors.push(`${path}: expected object`);
    return;
  }
  const n = node as Record<string, unknown>;
  const kind = n.kind;
  if (typeof kind !== 'string' || !VALID_KINDS.has(kind)) {
    errors.push(`${path}.kind: invalid node kind '${String(kind)}'`);
    return;
  }

  switch (kind) {
    case 'cmd':
      if (typeof n.cmdName !== 'string' || !n.cmdName) {
        errors.push(`${path}.cmdName: expected non-empty string`);
      }
      if (typeof n.content !== 'string') {
        errors.push(`${path}.content: expected string`);
      }
      if (!n.args || typeof n.args !== 'object' || Array.isArray(n.args)) {
        errors.push(`${path}.args: expected plain object`);
      }
      if (n.textId !== undefined && typeof n.textId !== 'string') {
        errors.push(`${path}.textId: expected string`);
      }
      if (n.choices !== undefined) {
        if (!Array.isArray(n.choices)) {
          errors.push(`${path}.choices: expected array`);
        } else {
          n.choices.forEach((c, idx) => {
            if (!c || typeof c !== 'object') {
              errors.push(`${path}.choices[${idx}]: expected object`);
              return;
            }
            const co = c as Record<string, unknown>;
            if (typeof co.label !== 'string') {
              errors.push(`${path}.choices[${idx}].label: expected string`);
            }
            if (typeof co.target !== 'string') {
              errors.push(`${path}.choices[${idx}].target: expected string`);
            }
          });
        }
      }
      break;
    case 'setVar':
      if (typeof n.key !== 'string' || !n.key) {
        errors.push(`${path}.key: expected non-empty string`);
      }
      if (typeof n.valueExpr !== 'string') {
        errors.push(`${path}.valueExpr: expected string`);
      }
      if (typeof n.scope !== 'string' || !VALID_SCOPES.has(n.scope)) {
        errors.push(`${path}.scope: invalid scope '${String(n.scope)}'`);
      }
      break;
    case 'constDef':
      if (typeof n.key !== 'string' || !n.key) {
        errors.push(`${path}.key: expected non-empty string`);
      }
      if (typeof n.valueExpr !== 'string') {
        errors.push(`${path}.valueExpr: expected string`);
      }
      break;
    case 'label':
      if (typeof n.name !== 'string' || !n.name) {
        errors.push(`${path}.name: expected non-empty string`);
      }
      break;
    case 'jumpLabel':
    case 'waitPerform':
      if (typeof n.target !== 'string') {
        errors.push(`${path}.target: expected string`);
      }
      break;
    case 'if':
      if (typeof n.cond !== 'string') {
        errors.push(`${path}.cond: expected string`);
      }
      if (!Array.isArray(n.thenBody)) {
        errors.push(`${path}.thenBody: expected array`);
      } else {
        n.thenBody.forEach((child, idx) => validateNode(child, `${path}.thenBody[${idx}]`, errors));
      }
      if (!Array.isArray(n.elseIfBranches)) {
        errors.push(`${path}.elseIfBranches: expected array`);
      } else {
        n.elseIfBranches.forEach((br, idx) => {
          if (!br || typeof br !== 'object') {
            errors.push(`${path}.elseIfBranches[${idx}]: expected object`);
            return;
          }
          const b = br as Record<string, unknown>;
          if (typeof b.cond !== 'string') {
            errors.push(`${path}.elseIfBranches[${idx}].cond: expected string`);
          }
          if (!Array.isArray(b.body)) {
            errors.push(`${path}.elseIfBranches[${idx}].body: expected array`);
          } else {
            b.body.forEach((child, cIdx) =>
              validateNode(child, `${path}.elseIfBranches[${idx}].body[${cIdx}]`, errors),
            );
          }
        });
      }
      if (!Array.isArray(n.elseBody)) {
        errors.push(`${path}.elseBody: expected array`);
      } else {
        n.elseBody.forEach((child, idx) => validateNode(child, `${path}.elseBody[${idx}]`, errors));
      }
      break;
    case 'while':
      if (typeof n.cond !== 'string') {
        errors.push(`${path}.cond: expected string`);
      }
      if (!Array.isArray(n.body)) {
        errors.push(`${path}.body: expected array`);
      } else {
        n.body.forEach((child, idx) => validateNode(child, `${path}.body[${idx}]`, errors));
      }
      break;
    case 'macroDef':
      if (typeof n.name !== 'string' || !n.name) {
        errors.push(`${path}.name: expected non-empty string`);
      }
      if (!Array.isArray(n.body)) {
        errors.push(`${path}.body: expected array`);
      } else {
        n.body.forEach((child, idx) => validateNode(child, `${path}.body[${idx}]`, errors));
      }
      break;
    case 'callMacro':
      if (typeof n.name !== 'string' || !n.name) {
        errors.push(`${path}.name: expected non-empty string`);
      }
      if (!n.args || typeof n.args !== 'object' || Array.isArray(n.args)) {
        errors.push(`${path}.args: expected plain object`);
      }
      break;
    case 'checkpoint':
      if (typeof n.id !== 'string' || !n.id) {
        errors.push(`${path}.id: expected non-empty string`);
      }
      break;
    case 'return':
    case 'nop':
      break;
  }
}

export function validateHIRScene(raw: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, errors: ['root: expected HIRScene object'] };
  }
  const scene = raw as Record<string, unknown>;
  if (typeof scene.sceneId !== 'string' || !scene.sceneId.trim()) {
    errors.push('sceneId: expected non-empty string');
  }
  if (!Array.isArray(scene.body)) {
    errors.push('body: expected array of HIRNode');
  } else {
    scene.body.forEach((node, idx) => validateNode(node, `body[${idx}]`, errors));
  }
  if (scene.macros !== undefined) {
    if (!Array.isArray(scene.macros)) {
      errors.push('macros: expected array');
    } else {
      scene.macros.forEach((m, idx) => validateNode(m, `macros[${idx}]`, errors));
    }
  }
  return { valid: errors.length === 0, errors };
}
