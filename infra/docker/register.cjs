// Explicit SWC register options expressed as TypeScript compiler options (the shape
// @swc-node/register expects). Relying on tsconfig/.swcrc discovery is brittle across
// images and Node versions, and Nest + Swagger require decorator metadata.
const ts = require('typescript');
const { register } = require('@swc-node/register/register');

register({
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.CommonJS,
  moduleResolution: ts.ModuleResolutionKind.Node10,
  experimentalDecorators: true,
  emitDecoratorMetadata: true,
  esModuleInterop: true,
  useDefineForClassFields: false,
  resolveJsonModule: true,
});
