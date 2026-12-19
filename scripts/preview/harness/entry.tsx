// Browser entry of the preview bundle. Only the stylesheet and the env shim load
// before the NEXT_PUBLIC_* values are in place; every app module loads after,
// through runtime.tsx, so module-level reads of process.env see them.
import '@/app/globals.css';
import { installEnv } from './env';

const params = new URLSearchParams(window.location.search);
const env = params.get('env');
installEnv(env ? (JSON.parse(env) as Record<string, string>) : {});

void import('./runtime').then((runtime) => runtime.start(params));
