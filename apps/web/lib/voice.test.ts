import { describe, expect, it, vi } from 'vitest';
import { createVoice, voiceErrorMessage, type VoiceWindow } from './voice';

/** A recogniser the test drives by hand. */
function fakeRecogniser() {
  const made: FakeRecognition[] = [];
  class FakeRecognition {
    lang = '';
    interimResults = true;
    maxAlternatives = 5;
    onresult: ((e: { results: { 0: { 0: { transcript: string } } } }) => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    started = false;
    stopped = false;
    constructor() {
      made.push(this);
    }
    start() {
      this.started = true;
    }
    stop() {
      this.stopped = true;
      this.onend?.();
    }
    abort() {}
    say(text: string) {
      this.onresult?.({ results: { 0: { 0: { transcript: text } } } });
      this.onend?.();
    }
    fail(error: string) {
      this.onerror?.({ error });
      this.onend?.();
    }
  }
  return { Ctor: FakeRecognition, made };
}

function fakeSpeech() {
  const spoken: { text: string; lang: string }[] = [];
  const synth = {
    speak: vi.fn((u: { text: string; lang: string }) => spoken.push(u)),
    cancel: vi.fn(),
  };
  class Utterance {
    lang = '';
    constructor(public text: string) {}
  }
  return { synth, Utterance, spoken };
}

const handlers = () => ({ onText: vi.fn(), onError: vi.fn(), onEnd: vi.fn() });

describe('voice', () => {
  it('offers only what the browser has', () => {
    expect(createVoice({}).canListen).toBe(false);
    expect(createVoice({}).canSpeak).toBe(false);
    const { Ctor } = fakeRecogniser();
    const { synth, Utterance } = fakeSpeech();
    const w = {
      webkitSpeechRecognition: Ctor,
      speechSynthesis: synth,
      SpeechSynthesisUtterance: Utterance,
    };
    const v = createVoice(w as unknown as VoiceWindow);
    expect(v.canListen).toBe(true);
    expect(v.canSpeak).toBe(true);
  });

  it('listens once in Indian English and hands over the transcript', () => {
    const { Ctor, made } = fakeRecogniser();
    const { synth, Utterance } = fakeSpeech();
    const v = createVoice({
      SpeechRecognition: Ctor,
      speechSynthesis: synth,
      SpeechSynthesisUtterance: Utterance,
    } as unknown as VoiceWindow);
    const h = handlers();
    v.listen(h);
    const r = made[0]!;
    expect(r).toMatchObject({
      lang: 'en-IN',
      interimResults: false,
      maxAlternatives: 1,
      started: true,
    });
    expect(synth.cancel).toHaveBeenCalled(); // stops reading the last answer first
    r.say('  who is the top scorer  ');
    expect(h.onText).toHaveBeenCalledWith('who is the top scorer');
    expect(h.onError).not.toHaveBeenCalled();
    expect(h.onEnd).toHaveBeenCalledTimes(1);
  });

  it('can be stopped early without reporting an error', () => {
    const { Ctor } = fakeRecogniser();
    const v = createVoice({ SpeechRecognition: Ctor } as unknown as VoiceWindow);
    const h = handlers();
    const stop = v.listen(h);
    stop();
    expect(h.onEnd).toHaveBeenCalledTimes(1);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it('explains failures in words and ends once', () => {
    const { Ctor, made } = fakeRecogniser();
    const v = createVoice({ SpeechRecognition: Ctor } as unknown as VoiceWindow);
    const h = handlers();
    v.listen(h);
    made[0]!.fail('not-allowed');
    expect(h.onError).toHaveBeenCalledWith('Microphone access is blocked for this site.');
    expect(h.onEnd).toHaveBeenCalledTimes(1);
  });

  it('treats an empty transcript as not heard', () => {
    const { Ctor, made } = fakeRecogniser();
    const v = createVoice({ SpeechRecognition: Ctor } as unknown as VoiceWindow);
    const h = handlers();
    v.listen(h);
    made[0]!.say('   ');
    expect(h.onText).not.toHaveBeenCalled();
    expect(h.onError).toHaveBeenCalledWith("Didn't catch that. Try again.");
  });

  it('reports a recogniser that refuses to start', () => {
    class Broken {
      lang = '';
      interimResults = false;
      maxAlternatives = 1;
      onresult = null;
      onend = null;
      onerror = null;
      start() {
        throw new Error('already started');
      }
      stop() {}
      abort() {}
    }
    const v = createVoice({ SpeechRecognition: Broken } as unknown as VoiceWindow);
    const h = handlers();
    v.listen(h);
    expect(h.onError).toHaveBeenCalledOnce();
    expect(h.onEnd).toHaveBeenCalledOnce();
  });

  it('without a recogniser, says so instead of throwing', () => {
    const h = handlers();
    createVoice({}).listen(h);
    expect(h.onError).toHaveBeenCalledOnce();
    expect(h.onEnd).toHaveBeenCalledOnce();
  });

  it('reads answers in Indian English, replacing anything still being read', () => {
    const { synth, Utterance, spoken } = fakeSpeech();
    const v = createVoice({
      speechSynthesis: synth,
      SpeechSynthesisUtterance: Utterance,
    } as unknown as VoiceWindow);
    v.speak('As of 14.3 overs, Rao has 48.');
    expect(synth.cancel).toHaveBeenCalled();
    expect(spoken).toEqual([{ text: 'As of 14.3 overs, Rao has 48.', lang: 'en-IN' }]);
    v.stopSpeaking();
    expect(synth.cancel).toHaveBeenCalledTimes(2);
    expect(() => createVoice({}).speak('x')).not.toThrow();
  });

  it('maps every error code to a message, and stays quiet when aborted', () => {
    expect(voiceErrorMessage('aborted')).toBeNull();
    for (const code of [
      'no-speech',
      'not-allowed',
      'service-not-allowed',
      'audio-capture',
      'network',
      'other',
    ]) {
      expect(voiceErrorMessage(code)).toMatch(/\w/);
    }
  });
});
