import type { PrioritizedVisionAlert } from '../shared/navia-types.ts';

export interface VoiceConfig {
  language: string;
  rate: number;
  volume: number;
  voiceName?: string;
}

let lastSpokenText = '';

export function getLastSpokenInstruction(): string {
  return lastSpokenText;
}

export function speakInstruction(
  text: string,
  config: VoiceConfig,
  priority: 'URGENT' | 'NORMAL' = 'NORMAL',
): void {
  if (!text.trim()) return;
  lastSpokenText = text;

  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return;
  }

  try {
    if (priority === 'URGENT') {
      window.speechSynthesis.cancel();
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = config.language || 'en-US';
    utterance.rate = Math.max(0.5, Math.min(2.0, config.rate || 1.0));
    utterance.volume = Math.max(0, Math.min(1.0, config.volume ?? 1.0));

    if (config.voiceName && config.voiceName !== 'default') {
      const voices = window.speechSynthesis.getVoices();
      const matched = voices.find((v) => v.name === config.voiceName);
      if (matched) utterance.voice = matched;
    }

    window.speechSynthesis.speak(utterance);
  } catch (err) {
    console.warn('Speech synthesis unavailable:', err);
  }
}

export function stopSpeaking(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export function listAvailableVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return [];
  }
  return window.speechSynthesis.getVoices();
}

export function triggerHapticPattern(
  pattern: PrioritizedVisionAlert['hapticPattern'],
  enabled: boolean,
): string {
  if (!enabled || pattern === 'NONE') return 'Off';

  const vibrationSequence: Record<Exclude<PrioritizedVisionAlert['hapticPattern'], 'NONE'>, number[]> = {
    URGENT_PULSE: [180, 70, 180, 70, 260],
    DIRECTIONAL_LEFT: [90, 60, 90],
    DIRECTIONAL_RIGHT: [140, 80, 50],
    CAUTION_TAP: [110],
  };

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(vibrationSequence[pattern]);
    } catch {
      // Desktop browsers may ignore vibration calls
    }
  }

  return pattern.replace(/_/g, ' ').toLowerCase();
}

export type VoiceCommandIntent =
  | { type: 'NAVIGATE_HOME' }
  | { type: 'DESCRIBE_SURROUNDINGS' }
  | { type: 'REPEAT_INSTRUCTION' }
  | { type: 'STOP_NAVIGATION' }
  | { type: 'CALL_EMERGENCY' }
  | { type: 'WHERE_AM_I' }
  | { type: 'NAVIGATE_TO'; destinationQuery: string }
  | { type: 'UNKNOWN'; rawTranscript: string };

export function parseVoiceCommand(transcript: string): VoiceCommandIntent {
  const clean = transcript.trim().toLowerCase();
  if (clean.includes('navigate to home') || clean.includes('go home') || clean.includes('take me home')) {
    return { type: 'NAVIGATE_HOME' };
  }
  if (clean.includes('describe') || clean.includes('surroundings') || clean.includes('what is around')) {
    return { type: 'DESCRIBE_SURROUNDINGS' };
  }
  if (clean.includes('repeat') || clean.includes('say again')) {
    return { type: 'REPEAT_INSTRUCTION' };
  }
  if (clean.includes('stop navigation') || clean.includes('cancel route') || clean.includes('end navigation')) {
    return { type: 'STOP_NAVIGATION' };
  }
  if (clean.includes('emergency') || clean.includes('sos') || clean.includes('call help')) {
    return { type: 'CALL_EMERGENCY' };
  }
  if (clean.includes('where am i') || clean.includes('my location')) {
    return { type: 'WHERE_AM_I' };
  }
  const navMatch = clean.match(/navigate to (.+)/);
  if (navMatch?.[1]) {
    return { type: 'NAVIGATE_TO', destinationQuery: navMatch[1].trim() };
  }
  return { type: 'UNKNOWN', rawTranscript: transcript.trim() };
}

export function startVoiceRecognition(
  language: string,
  onResult: (transcript: string, intent: VoiceCommandIntent) => void,
  onError: (message: string) => void,
): (() => void) | null {
  if (typeof window === 'undefined') return null;

  const win = window as unknown as {
    SpeechRecognition?: new () => {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: (e: { error: string }) => void;
      start: () => void;
      stop: () => void;
    };
    webkitSpeechRecognition?: new () => {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: (e: { error: string }) => void;
      start: () => void;
      stop: () => void;
    };
  };

  const Recognition = win.SpeechRecognition || win.webkitSpeechRecognition;
  if (!Recognition) {
    onError('Speech recognition is not supported in this browser. Use the command buttons or type a command.');
    return null;
  }

  const recognition = new Recognition();
  recognition.lang = language || 'en-US';
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript ?? '';
    if (transcript) {
      onResult(transcript, parseVoiceCommand(transcript));
    }
  };

  recognition.onerror = (event) => {
    onError(`Voice recognition error: ${event.error}`);
  };

  recognition.start();
  return () => recognition.stop();
}
