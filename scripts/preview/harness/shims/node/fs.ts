// Stand-in for node:fs and node:fs/promises in the preview bundle.
import { serverOnly } from './server-only';

export const readFile = serverOnly('fs.readFile');
export const readdir = serverOnly('fs.readdir');
export const writeFile = serverOnly('fs.writeFile');
export const readFileSync = serverOnly('fs.readFileSync');
export const existsSync = () => false;
export default { readFile, readdir, writeFile, readFileSync, existsSync };
