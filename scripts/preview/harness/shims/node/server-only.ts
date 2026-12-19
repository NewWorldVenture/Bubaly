// Shared by the node:* stand-ins: a function that only fails when called, so
// app modules that import server helpers still load in the preview bundle.
export function serverOnly(name: string) {
  return (..._args: unknown[]): never => {
    throw new Error(`Preview harness: ${name} runs on the server only`);
  };
}
