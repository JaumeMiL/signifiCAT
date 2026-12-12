// The one thing the tests need from Node: reading the exported model from public/.
// The project has no @types/node, and this keeps it that way.
declare module 'node:fs' {
  export function readFileSync(path: URL): Uint8Array;
}
