// Voice Ask (PRD bonus, FEATURES F18): speech in through the Web Speech API's recogniser
// (`en-IN`), answers out through speechSynthesis. Each half is offered only where the browser has
// it. The browser is passed in so the logic is testable without one.

export interface VoiceWindow {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  speechSynthesis?: Pick<SpeechSynthesis, 'speak' | 'cancel'>;
  SpeechSynthesisUtterance?: new (text: string) => { lang: string; text: string };
}

export interface ListenHandlers {
  onText(text: string): void;
  /** Something went wrong, in words for the fan; not called when the fan stopped it. */
  onError(message: string): void;
  /** Always called last, whatever happened. */
  onEnd(): void;
}

/** What the recogniser's error codes mean to a fan. */
export function voiceErrorMessage(code: string): string | null {
  switch (code) {
    case 'aborted':
      return null;
    case 'no-speech':
      return "Didn't catch that. Try again.";
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access is blocked for this site.';
    case 'audio-capture':
      return 'No microphone found.';
    case 'network':
      return 'Voice needs an internet connection.';
    default:
      return "Voice input didn't work. Type your question instead.";
  }
}

export function createVoice(win: VoiceWindow) {
  const Recogniser = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  const synth = win.speechSynthesis;
  const Utterance = win.SpeechSynthesisUtterance;

  return {
    canListen: Boolean(Recogniser),
    canSpeak: Boolean(synth && Utterance),

    /** Listens for one question. Returns a function that stops listening early. */
    listen(h: ListenHandlers): () => void {
      if (!Recogniser) {
        h.onError(voiceErrorMessage('unsupported') ?? '');
        h.onEnd();
        return () => undefined;
      }
      synth?.cancel(); // don't transcribe our own last answer
      const r = new Recogniser();
      r.lang = 'en-IN';
      r.interimResults = false;
      r.maxAlternatives = 1;
      let ended = false;
      const end = () => {
        if (ended) return;
        ended = true;
        h.onEnd();
      };
      r.onresult = (e) => {
        const text = e.results[0][0].transcript.trim();
        if (text) h.onText(text);
        else h.onError(voiceErrorMessage('no-speech')!);
      };
      r.onerror = (e) => {
        const message = voiceErrorMessage(e.error);
        if (message) h.onError(message);
        end();
      };
      r.onend = end;
      try {
        r.start();
      } catch {
        h.onError(voiceErrorMessage('start')!);
        end();
      }
      return () => r.stop();
    },

    /** Reads an answer aloud, replacing anything still being read. */
    speak(text: string): void {
      if (!synth || !Utterance) return;
      const u = new Utterance(text);
      u.lang = 'en-IN';
      synth.cancel();
      synth.speak(u as SpeechSynthesisUtterance);
    },

    stopSpeaking(): void {
      synth?.cancel();
    },
  };
}

export type Voice = ReturnType<typeof createVoice>;

/** The real browser's voice, or one that can do nothing during server rendering. */
export const browserVoice = (): Voice =>
  createVoice(typeof window === 'undefined' ? {} : (window as unknown as VoiceWindow));
