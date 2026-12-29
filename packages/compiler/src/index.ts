/**
 * @webgal/compiler — Node.js build-time AOT compiler entry.
 * Zero browser / DOM / Pixi / WASM dependencies.
 */
export * from './ir/index.js';
export * from './hir/types.js';
export * from './hir/validate.js';
export * from './frontend/configCompiler.js';
export * from './frontend/webgalFrontend.js';
export * from './codegen/exprCompiler.js';
export * from './codegen/emitter.js';
export * from './passes/macroPass.js';
export * from './passes/loweringPass.js';
export * from './validator/assetIndexCache.js';
export * from './validator/validator.js';
export * from './projectCompiler.js';
