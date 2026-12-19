// Stand-in for node:stream in the preview bundle.
import { serverOnly } from './server-only';

export const Readable = Object.assign(serverOnly('stream.Readable'), { from: serverOnly('stream.Readable.from'), fromWeb: serverOnly('stream.Readable.fromWeb') });
export const Transform = serverOnly('stream.Transform');
export const PassThrough = serverOnly('stream.PassThrough');
export default { Readable, Transform, PassThrough };
