// Generated at build time by shoot.mjs from scripts/preview/screens/*.tsx.
declare module 'virtual:preview-screens' {
  import type { PreviewScreen } from './define-screen';
  const screens: { file: string; load: () => Promise<{ default: PreviewScreen | PreviewScreen[] }> }[];
  export default screens;
}
