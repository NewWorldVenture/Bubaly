// components/voice/mic-button.tsx — the one microphone every Ask surface mounts
// (⌘K, Ask Bubaly, the assistant composer). Its single control is the round mic
// button: tap to record, tap again to stop and send; Esc abandons a live mic.
// When the transcribe route answers 503 it falls back to on-device Web Speech.
//
// The REAL MicButton is rendered with tests/helpers/module-harness.tsx, along
// with the REAL useVoice and useSpeechRecognition hooks and the real mic flow.
// Only the browser boundaries are faked: getUserMedia, MediaRecorder, the Web
// Speech constructor, the window's keyboard events, and `fetch` (the
// /api/ai/voice/transcribe route).
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byName, click, nodes, render, settle, text, type Node } from './helpers/module-harness';
import { resetHookSlots } from './helpers/hook-slots';

const h = await vi.hoisted(async () => (await import('./helpers/module-state')).createModuleState());

vi.mock('react', async (original) => (await import('./helpers/hook-slots')).withHookSlots(await original<object>(), h.hooks));
vi.mock('@/components/i18n/locale-provider', async () => (await import('./helpers/module-harness')).localeProviderModule(h));

const { MicButton } = await import('@/components/voice/mic-button');

// ── the browser, faked at its edges ──────────────────────────────────────────

type Track = { stop: ReturnType<typeof vi.fn> };
let tracks: Track[] = [];
let recorders: FakeRecorder[] = [];
let permission: 'granted' | 'denied' = 'granted';

class FakeRecorder {
  static isTypeSupported = (mime: string) => mime === 'audio/webm';
  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: unknown, opts?: { mimeType?: string }) {
    this.mimeType = opts?.mimeType ?? '';
    recorders.push(this);
  }
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['spoken audio'], { type: 'audio/webm' }) });
    void this.onstop?.();
  }
}

class FakeRecognition {
  lang = '';
  continuous = false;
  interimResults = true;
  onresult: ((e: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }>; resultIndex: number }) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = 0;
  stopped = 0;
  constructor() { recognitions.push(this); }
  start() { this.started += 1; }
  stop() { this.stopped += 1; }
  abort() {}
  /** The recogniser hears a final phrase. */
  hear(phrase: string) { this.onresult?.({ results: [{ 0: { transcript: phrase }, isFinal: true }], resultIndex: 0 }); }
}
let recognitions: FakeRecognition[] = [];

type Upload = { url: string; method: string; file: File | null };
let uploads: Upload[] = [];
let answer: () => Promise<Response> = async () => new Response('{}', { status: 200 });

let win: EventTarget & Record<string, unknown>;

function browser(support: { recorder: boolean; speech: boolean }) {
  win = Object.assign(new EventTarget(), {} as Record<string, unknown>);
  if (support.recorder) {
    win.MediaRecorder = FakeRecorder;
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          if (permission === 'denied') throw new DOMException('denied', 'NotAllowedError');
          const track = { stop: vi.fn() };
          tracks.push(track);
          return { getTracks: () => [track] };
        }),
      },
    });
  } else {
    vi.stubGlobal('navigator', {});
  }
  if (support.speech) win.SpeechRecognition = FakeRecognition;
  vi.stubGlobal('window', win);
}

const statusText = (tree: ReactNode) => nodes(tree).filter((n) => n.props.role === 'status').map((n) => text(n)).join('');
const micButtons = (tree: ReactNode) => nodes(tree).filter((n) => n.type === 'button');

/** Let the recorder, the upload and the reply all land. */
async function drain() { for (let i = 0; i < 6; i++) await settle(); }

let transcripts: string[] = [];
let errors: (string | null)[] = [];
let statuses: string[] = [];
let props: Record<string, unknown> = {};
const view = () => render(h.hooks, createElement(MicButton, {
  onTranscript: (t: string) => { transcripts.push(t); },
  onError: (m: string | null) => { errors.push(m); },
  onStatusChange: (s: string) => { statuses.push(s); },
  ...props,
}));

function theMic(tree: ReactNode): Node {
  const buttons = micButtons(tree);
  expect(buttons).toHaveLength(1);
  expect(buttons[0].props.type).toBe('button');
  return buttons[0];
}

beforeEach(() => {
  resetHookSlots(h.hooks);
  tracks = [];
  recorders = [];
  recognitions = [];
  uploads = [];
  transcripts = [];
  errors = [];
  statuses = [];
  props = {};
  permission = 'granted';
  answer = async () => new Response(JSON.stringify({ text: '  remind   me to water the plants ' }), { status: 200 });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const body = init.body as FormData;
    uploads.push({ url, method: String(init.method), file: body.get('audio') as File | null });
    return answer();
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('the microphone button', () => {
  it('CONTROL-0ABB8686A9BC tapping the mic records, tapping again stops, uploads the audio and hands the tidied words to the ask box', async () => {
    browser({ recorder: true, speech: false });
    let tree = view();
    let mic = theMic(tree);
    expect(mic).toBe(byName(tree, 'Speak your request', 'button'));
    expect(mic.props.title).toBe('Speak your request');
    expect(mic.props['aria-pressed']).toBe(false);
    expect(mic.props.disabled).toBe(false);
    expect(statusText(tree)).toBe('');

    await click(mic);
    tree = view();
    mic = theMic(tree);
    expect(recorders).toHaveLength(1);
    expect(recorders[0].state).toBe('recording');
    expect(mic).toBe(byName(tree, 'Stop and send', 'button'));
    expect(mic.props['aria-pressed']).toBe(true);
    expect(mic.props['data-mic-status']).toBe('recording');
    expect(statusText(tree)).toBe('Recording…');
    expect(uploads).toHaveLength(0);
    expect(transcripts).toEqual([]);

    await click(mic);
    await drain();
    tree = view();
    expect(uploads).toHaveLength(1);
    expect(uploads[0].url).toBe('/api/ai/voice/transcribe');
    expect(uploads[0].method).toBe('POST');
    expect(uploads[0].file?.name).toBe('speech.webm');
    expect(await uploads[0].file?.text()).toBe('spoken audio');
    expect(transcripts).toEqual(['remind me to water the plants']);
    expect(tracks[0].stop).toHaveBeenCalled();
    mic = theMic(tree);
    expect(mic).toBe(byName(tree, 'Speak your request', 'button'));
    expect(mic.props['aria-pressed']).toBe(false);
    expect(statusText(tree)).toBe('');
    // The surface mirrors each state the mic rendered in.
    expect(statuses).toEqual(['idle', 'recording', 'idle']);
  });

  it('CONTROL-0ABB8686A9BC while the words are being transcribed the mic is disabled, spins and says so', async () => {
    browser({ recorder: true, speech: false });
    let release: (r: Response) => void = () => {};
    answer = () => new Promise<Response>((resolve) => { release = resolve; });
    await click(theMic(view()));
    await click(theMic(view()));
    await drain();
    let tree = view();
    let mic = theMic(tree);
    expect(mic).toBe(byName(tree, 'Transcribing…', 'button'));
    expect(mic.props.disabled).toBe(true);
    expect(mic.props['data-mic-status']).toBe('transcribing');
    expect(statusText(tree)).toBe('Transcribing…');

    release(new Response(JSON.stringify({ text: 'buy milk' }), { status: 200 }));
    await drain();
    tree = view();
    mic = theMic(tree);
    expect(mic.props.disabled).toBe(false);
    expect(transcripts).toEqual(['buy milk']);
  });

  it('CONTROL-0ABB8686A9BC the mic is disabled while the surface it sits on is busy', async () => {
    browser({ recorder: true, speech: false });
    props = { disabled: true };
    const tree = view();
    const mic = theMic(tree);
    expect(mic.props.disabled).toBe(true);
    expect(mic.props['aria-label']).toBe('Speak your request');
  });

  it('CONTROL-0ABB8686A9BC a denied microphone is reported in the live region and to the surface, and nothing is sent', async () => {
    browser({ recorder: true, speech: false });
    permission = 'denied';
    await click(theMic(view()));
    await drain();
    const tree = view();
    const message = 'Microphone access was denied. Enable it in your browser settings.';
    expect(statusText(tree)).toBe(message);
    expect(errors.at(-1)).toBe(message);
    expect(theMic(tree).props['aria-label']).toBe('Speak your request');
    expect(uploads).toHaveLength(0);
    expect(transcripts).toEqual([]);
  });

  it('CONTROL-0ABB8686A9BC a failed transcription says so and sends nothing', async () => {
    browser({ recorder: true, speech: false });
    answer = async () => new Response(JSON.stringify({ error: 'boom' }), { status: 500 });
    await click(theMic(view()));
    await click(theMic(view()));
    await drain();
    const tree = view();
    const message = 'Bubaly couldn’t turn that into words. Try again, or type it.';
    expect(statusText(tree)).toBe(message);
    expect(errors.at(-1)).toBe(message);
    expect(transcripts).toEqual([]);
    expect(theMic(tree).props.disabled).toBe(false);
  });

  it('CONTROL-0ABB8686A9BC empty audio text is "didn’t catch that", not an empty request', async () => {
    browser({ recorder: true, speech: false });
    answer = async () => new Response(JSON.stringify({ text: '   ' }), { status: 200 });
    await click(theMic(view()));
    await click(theMic(view()));
    await drain();
    const tree = view();
    expect(statusText(tree)).toBe('Bubaly didn’t catch that. Try again.');
    expect(transcripts).toEqual([]);
  });

  it('CONTROL-0ABB8686A9BC Esc abandons a live recording: the stream stops and nothing is uploaded or sent', async () => {
    browser({ recorder: true, speech: false });
    await click(theMic(view()));
    let tree = view();
    expect(theMic(tree).props['data-mic-status']).toBe('recording');

    win.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    await drain();
    tree = view();
    const mic = theMic(tree);
    expect(mic.props['data-mic-status']).toBe('idle');
    expect(mic.props['aria-label']).toBe('Speak your request');
    expect(tracks[0].stop).toHaveBeenCalled();
    expect(recorders[0].state).toBe('inactive');
    expect(uploads).toHaveLength(0);
    expect(transcripts).toEqual([]);
    expect(statusText(tree)).toBe('');
  });

  it('CONTROL-0ABB8686A9BC with no transcribe key (503) the mic falls back to on-device listening, and a tap sends what it heard', async () => {
    browser({ recorder: true, speech: true });
    answer = async () => new Response(JSON.stringify({ error: 'Voice is not configured.' }), { status: 503 });
    await click(theMic(view()));
    await click(theMic(view()));
    await drain();
    let tree = view();
    let mic = theMic(tree);
    expect(uploads).toHaveLength(1);
    expect(recognitions).toHaveLength(1);
    expect(recognitions[0].started).toBe(1);
    expect(mic.props['data-mic-status']).toBe('listening');
    expect(mic).toBe(byName(tree, 'Stop listening', 'button'));
    expect(mic.props['aria-pressed']).toBe(true);
    expect(statusText(tree)).toBe('Listening…');
    expect(errors.filter(Boolean)).toEqual([]);

    recognitions[0].hear('pick up the kids at five');
    tree = view();
    await click(theMic(tree));
    tree = view();
    expect(recognitions[0].stopped).toBe(1);
    expect(transcripts).toEqual(['Pick up the kids at five']);
    mic = theMic(tree);
    expect(mic.props['data-mic-status']).toBe('idle');

    // The 503 is remembered: the next tap goes straight to on-device listening.
    await click(mic);
    tree = view();
    expect(uploads).toHaveLength(1);
    expect(recorders).toHaveLength(1);
    expect(recognitions).toHaveLength(2);
    expect(theMic(tree).props['data-mic-status']).toBe('listening');
  });

  it('CONTROL-0ABB8686A9BC on a speech-only browser the mic listens and sends the phrase when the recogniser ends on its own', async () => {
    browser({ recorder: false, speech: true });
    props = { size: 'sm' };
    let tree = view();
    let mic = theMic(tree);
    expect(String(mic.props.className)).toContain('h-10 w-10');
    await click(mic);
    tree = view();
    expect(theMic(tree).props['aria-label']).toBe('Stop listening');

    recognitions[0].hear('add eggs to the list');
    recognitions[0].onend?.();
    tree = view();
    mic = theMic(tree);
    expect(transcripts).toEqual(['Add eggs to the list']);
    expect(mic.props['data-mic-status']).toBe('idle');
    expect(mic.props['aria-label']).toBe('Speak your request');
  });

  it('CONTROL-0ABB8686A9BC a recogniser that ends on its own having heard nothing stops showing the mic as live', async () => {
    browser({ recorder: false, speech: true });
    await click(theMic(view()));
    let tree = view();
    expect(theMic(tree).props['data-mic-status']).toBe('listening');

    // The browser ends recognition after a pause with no final result.
    recognitions[0].onend?.();
    tree = view();
    const mic = theMic(tree);
    expect(mic.props['data-mic-status']).toBe('idle');
    expect(mic.props['aria-pressed']).toBe(false);
    expect(mic.props['aria-label']).toBe('Speak your request');
    expect(statusText(tree)).toBe('Bubaly didn’t catch that. Try again.');
    expect(transcripts).toEqual([]);
  });

  it('renders no mic at all in a browser that can capture no audio', () => {
    browser({ recorder: false, speech: false });
    const tree = view();
    expect(micButtons(tree)).toHaveLength(0);
  });
});
