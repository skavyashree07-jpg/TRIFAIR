import { useEffect, useState, type FormEvent } from "react";
import { getOperationsSession, runVoiceCommand } from "@/api";
import { Mic, MicOff, Volume2 } from "lucide-react";

interface SpeechRecognitionEventLike {
  results: ArrayLike<{ 0: { transcript: string } }>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

export default function VoiceAssistant({ compact = false }: { compact?: boolean }) {
  const [language, setLanguage] = useState<"en" | "hi" | "kn">("en");
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const [response, setResponse] = useState("");
  const [recognition, setRecognition] = useState<SpeechRecognitionLike | null>(null);

  useEffect(() => {
    const speechWindow = window as SpeechWindow;
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Recognition) return;
    const instance = new Recognition();
    instance.continuous = false;
    instance.interimResults = false;
    instance.lang = language === "hi" ? "hi-IN" : language === "kn" ? "kn-IN" : "en-IN";
    setRecognition(instance);
  }, [language]);

  function startListening() {
    if (!recognition) {
      setError("Voice recognition is not supported by this browser. Use text input instead.");
      return;
    }
    setError("");
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript ?? "";
      setText(transcript);
      setListening(false);
    };
    recognition.onerror = (event) => {
      setError(`Microphone error: ${event.error}`);
      setListening(false);
    };
    recognition.onend = () => setListening(false);
    try {
      recognition.start();
      setListening(true);
    } catch {
      setError("The microphone could not start. Check browser permission.");
      setListening(false);
    }
  }

  async function submitCommand(event?: FormEvent) {
    event?.preventDefault();
    if (!text.trim()) return;
    setError("");
    const session = getOperationsSession();
    if (!session) {
      setResponse(
        "This text is ready. Sign in to a staff portal to send it to the configured voice command service.",
      );
      return;
    }
    try {
      const result = await runVoiceCommand(text.trim(), language);
      setResponse(`${result.response} Suggested route: ${result.suggested_route}.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not interpret the command.");
    }
  }

  function speakResult() {
    if (!response) return;
    if (!("speechSynthesis" in window)) {
      setError("Speech synthesis is not supported by this browser.");
      return;
    }
    const utterance = new SpeechSynthesisUtterance(response);
    utterance.lang = language === "hi" ? "hi-IN" : language === "kn" ? "kn-IN" : "en-IN";
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  return (
    <section
      className={`space-y-4 rounded-xl border border-border bg-card ${compact ? "p-4" : "p-6"}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-heading text-xl">Voice assistant</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Uses browser speech recognition and synthesis. External voice providers require separate
            configuration.
          </p>
        </div>
        <Mic aria-hidden className="size-5 text-primary" />
      </div>
      <label className="block space-y-1 text-sm font-medium">
        Language
        <select
          value={language}
          onChange={(event) => setLanguage(event.target.value as "en" | "hi" | "kn")}
          className="w-full rounded-lg border border-input bg-background px-3 py-2"
        >
          <option value="en">English</option>
          <option value="hi">Hindi</option>
          <option value="kn">Kannada</option>
        </select>
      </label>
      <form
        onSubmit={(event) => void submitCommand(event)}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <label htmlFor="voice-assistant-text" className="sr-only">
          Text fallback
        </label>
        <input
          id="voice-assistant-text"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Type a command"
          className="min-w-0 flex-1 rounded-lg border border-input bg-background px-3 py-2"
        />
        <button
          type="submit"
          className="rounded-lg border border-input px-4 py-2 text-sm font-semibold"
        >
          Send
        </button>
      </form>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={startListening}
          disabled={listening}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60"
        >
          {listening ? (
            <MicOff aria-hidden className="size-4" />
          ) : (
            <Mic aria-hidden className="size-4" />
          )}
          {listening ? "Listening" : "Start microphone"}
        </button>
        <button
          type="button"
          onClick={speakResult}
          disabled={!response}
          className="inline-flex items-center gap-2 rounded-lg border border-input px-4 py-2 text-sm font-semibold disabled:opacity-50"
        >
          <Volume2 aria-hidden className="size-4" />
          Read result
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {response && (
        <p role="status" className="rounded-lg border border-border bg-background p-4 text-sm">
          {response}
        </p>
      )}
    </section>
  );
}
