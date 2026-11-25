import { createFileRoute } from "@tanstack/react-router";
import VoiceAssistant from "@/components/ai/VoiceAssistant";

export const Route = createFileRoute("/voice-assistant")({
  head: () => ({ meta: [{ title: "Voice Assistant | TRIFAIR" }] }),
  component: () => (
    <div className="mx-auto max-w-3xl space-y-6">
      <header>
        <p className="text-sm font-semibold text-primary">Accessibility and voice</p>
        <h1 className="mt-2 font-heading text-4xl">Voice assistant</h1>
        <p className="mt-3 text-muted-foreground">
          This experience can use your browser&apos;s speech recognition and synthesis. External
          provider commands require an authenticated staff session.
        </p>
      </header>
      <VoiceAssistant />
    </div>
  ),
});
