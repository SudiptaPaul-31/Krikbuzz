// Global stylesheets are imported for their side effects (TypeScript 6 checks such imports).
declare module '*.css';

// The Web Speech API's recogniser (Chrome and Safari prefix it), used by Ask's mic button.
interface SpeechRecognitionResultLike {
  readonly 0: { readonly transcript: string };
}
interface SpeechRecognitionEventLike {
  readonly results: { readonly 0: SpeechRecognitionResultLike };
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { readonly error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
interface Window {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
}
