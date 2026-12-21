import { useEffect, useState, type FormEvent } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  explainProductPrice,
  generateArtisanListing,
  getAiApprovals,
  getAiInteractions,
  getArtisanListingSubmissions,
  getNgoAiSummary,
  getNgoDemandForecast,
  getNgoDemandInsights,
  recognizeCraftDescription,
  recognizeCraftImage,
  runVoiceCommand,
  submitArtisanListing,
  enrollMfa,
  confirmMfa,
  getNgoListingSubmissions,
  decideNgoListingSubmission,
  submitAiApproval,
  decideAiApproval,
  translateAiText,
  type AiApproval,
  type NgoDemandForecast,
  type ListingSubmission,
  type AiInteraction,
  type AiListingResult,
  type AiNgoSummary,
  type AiPricingResult,
  type AiCraftRecognition,
  type OperationsSession,
  type Product,
  type Craft,
} from "@/api";
import {
  deleteOfflineListingDraft,
  getOfflineListingDrafts,
  getOfflineListingHistory,
  recordOfflineListingHistory,
  saveOfflineListingDraft,
  type OfflineListingDraft,
  type OfflineListingHistory,
  type OfflineListingPayload,
} from "@/lib/offline-listings";
import { Bot, CheckCircle2, LoaderCircle, Mic, MicOff, Sparkles, Volume2 } from "lucide-react";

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

function ProviderLabel({
  provider,
  fallback,
}: {
  provider?: string | undefined;
  fallback?: boolean | undefined;
}) {
  if (provider || fallback) {
    return (
      <p className="text-xs text-muted-foreground">
        Provider: {provider ?? "unknown"} ·{" "}
        {fallback ? "Deterministic fallback" : "External provider"}
      </p>
    );
  }
  return null;
}

function VoiceAssistant() {
  const [language, setLanguage] = useState<"en" | "hi" | "kn">("en");
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Awaited<ReturnType<typeof runVoiceCommand>> | null>(null);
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

  async function submitCommand(event?: FormEvent) {
    event?.preventDefault();
    if (!text.trim()) return;
    setError("");
    try {
      setResult(await runVoiceCommand(text.trim(), language));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not interpret the command.");
    }
  }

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

  function speakResult() {
    if (!result || !("speechSynthesis" in window)) {
      setError("Speech synthesis is not supported by this browser.");
      return;
    }
    const utterance = new SpeechSynthesisUtterance(result.response);
    utterance.lang = language === "hi" ? "hi-IN" : language === "kn" ? "kn-IN" : "en-IN";
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-heading text-xl">Voice assistant</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Browser speech is used only as support. Important actions require confirmation.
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
        <label className="sr-only" htmlFor="voice-command">
          Command text
        </label>
        <input
          id="voice-command"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="For example, show pending orders"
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
          disabled={!result}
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
      {result && (
        <div className="rounded-lg border border-border bg-background p-4">
          <p className="font-medium">{result.response}</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Suggested route: {result.suggested_route} · Human confirmation required
          </p>
        </div>
      )}
    </section>
  );
}

export default function AiWorkspace({
  session,
  products,
  crafts,
}: {
  session: OperationsSession;
  products: Product[];
  crafts: Craft[];
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [listingDraft, setListingDraft] = useState({ description: "", craftHint: "" });
  const [listing, setListing] = useState<AiListingResult | null>(null);
  const [ngoSummary, setNgoSummary] = useState<AiNgoSummary | null>(null);
  const [pricing, setPricing] = useState<AiPricingResult | null>(null);
  const [recognition, setRecognition] = useState<AiCraftRecognition | null>(null);
  const [recognitionDescription, setRecognitionDescription] = useState("");
  const [recognitionFile, setRecognitionFile] = useState<File | null>(null);
  const [listingSubmission, setListingSubmission] = useState<ListingSubmission | null>(null);
  const [artisanSubmissions, setArtisanSubmissions] = useState<ListingSubmission[]>([]);
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineListingDraft[]>([]);
  const [offlineHistory, setOfflineHistory] = useState<OfflineListingHistory[]>([]);
  const [syncProgress, setSyncProgress] = useState("");
  const [listingImages, setListingImages] = useState<string[]>([]);
  const [isOnline, setIsOnline] = useState(true);
  const [clientSubmissionId, setClientSubmissionId] = useState<string | null>(null);
  const [submissionCraftId, setSubmissionCraftId] = useState(crafts[0]?.id ?? "");
  const [submissionCosts, setSubmissionCosts] = useState({
    materials: "",
    hours: "",
    rate: "",
    ngoCost: "",
    shipping: "",
  });
  const [mfaEnrollment, setMfaEnrollment] = useState<{
    provisioning_uri: string;
    secret: string;
    message: string;
  } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [listingQueue, setListingQueue] = useState<ListingSubmission[]>([]);
  const [interactions, setInteractions] = useState<AiInteraction[]>([]);
  const [approvals, setApprovals] = useState<AiApproval[]>([]);
  const [ngoForecast, setNgoForecast] = useState<NgoDemandForecast | null>(null);
  const [ngoDemandInsights, setNgoDemandInsights] = useState<Awaited<
    ReturnType<typeof getNgoDemandInsights>
  > | null>(null);
  const [forecastMonths, setForecastMonths] = useState(3);
  const [translationText, setTranslationText] = useState("");
  const [translationLanguage, setTranslationLanguage] = useState<"en" | "hi" | "kn">("hi");
  const [translation, setTranslation] = useState<
    | (Awaited<ReturnType<typeof translateAiText>> & { status?: "live" | "cached" | "fallback" })
    | null
  >(null);
  const [selectedProductId, setSelectedProductId] = useState(products[0]?.id ?? "");

  useEffect(() => {
    if (!session) return;
    void getAiInteractions()
      .then(setInteractions)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : "Could not load AI history."),
      );
    void getAiApprovals()
      .then(setApprovals)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : "Could not load AI approvals."),
      );
    if (session.role === "artisan") {
      void getArtisanListingSubmissions()
        .then(setArtisanSubmissions)
        .catch((reason: unknown) =>
          setError(reason instanceof Error ? reason.message : "Could not load listing status."),
        );
    }
    if (session.role === "ngo") {
      void getNgoListingSubmissions()
        .then(setListingQueue)
        .catch((reason: unknown) =>
          setError(reason instanceof Error ? reason.message : "Could not load listing reviews."),
        );
    }
  }, [session]);

  useEffect(() => {
    if (session.role !== "artisan") return;
    let active = true;

    async function refreshOfflineDrafts() {
      const drafts = await getOfflineListingDrafts();
      if (active) setOfflineDrafts(drafts);
      const history = await getOfflineListingHistory();
      if (active) setOfflineHistory(history);
    }

    async function synchronizeOfflineDrafts() {
      setIsOnline(navigator.onLine);
      if (!navigator.onLine) {
        await refreshOfflineDrafts();
        return;
      }
      const drafts = await getOfflineListingDrafts();
      const pending = drafts.filter(
        (draft) => draft.status === "QUEUED" || draft.status === "FAILED",
      );
      if (active)
        setSyncProgress(
          pending.length
            ? `Synchronizing ${pending.length} draft${pending.length === 1 ? "" : "s"}`
            : "",
        );
      for (const draft of drafts) {
        if (draft.status !== "QUEUED" && draft.status !== "FAILED") continue;
        await saveOfflineListingDraft({ ...draft, status: "SYNCING", message: null });
        await recordOfflineListingHistory({
          id: crypto.randomUUID(),
          client_submission_id: draft.client_submission_id,
          status: "SYNCING",
          message: null,
          timestamp: new Date().toISOString(),
        });
        try {
          const submitted = await submitArtisanListing(draft.payload);
          await deleteOfflineListingDraft(draft.client_submission_id);
          await recordOfflineListingHistory({
            id: crypto.randomUUID(),
            client_submission_id: draft.client_submission_id,
            status: "SYNCED",
            message: `Synced as ${submitted.status}`,
            timestamp: new Date().toISOString(),
          });
          if (active) {
            setArtisanSubmissions((current) => [
              submitted,
              ...current.filter((item) => item.id !== submitted.id),
            ]);
          }
        } catch (reason) {
          if (reason instanceof TypeError || !navigator.onLine) break;
          const message =
            reason instanceof Error ? reason.message : "The server could not accept this draft.";
          const conflictStatus = /already|conflict/i.test(message) ? "CONFLICT" : "FAILED";
          const conflict: OfflineListingDraft = {
            ...draft,
            status: conflictStatus,
            message: `${message}${conflictStatus === "CONFLICT" ? " Review it before retrying." : " Retry synchronization when ready."}`,
          };
          await saveOfflineListingDraft(conflict);
          await recordOfflineListingHistory({
            id: crypto.randomUUID(),
            client_submission_id: draft.client_submission_id,
            status: conflictStatus,
            message: conflict.message,
            timestamp: new Date().toISOString(),
          });
        }
      }
      if (active) setSyncProgress("");
      await refreshOfflineDrafts();
    }

    const handleOnline = () => {
      void synchronizeOfflineDrafts().catch((reason: unknown) =>
        setError(
          reason instanceof Error ? reason.message : "Could not synchronize offline drafts.",
        ),
      );
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    void synchronizeOfflineDrafts().catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : "Could not load offline drafts."),
    );
    return () => {
      active = false;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [session.role]);

  async function generateListing(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const generated = await generateArtisanListing(
        listingDraft.description,
        listingDraft.craftHint,
      );
      setListing(generated);
      setInteractions(await getAiInteractions());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not generate a listing.");
    } finally {
      setBusy(false);
    }
  }

  async function loadNgoSummary() {
    setBusy(true);
    setError("");
    try {
      setNgoSummary(await getNgoAiSummary());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load the NGO summary.");
    } finally {
      setBusy(false);
    }
  }

  async function loadNgoForecast() {
    setBusy(true);
    setError("");
    try {
      const [forecast, insights] = await Promise.all([
        getNgoDemandForecast(forecastMonths),
        getNgoDemandInsights(),
      ]);
      setNgoForecast(forecast);
      setNgoDemandInsights(insights);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load the demand forecast.");
    } finally {
      setBusy(false);
    }
  }

  async function translateText(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const cacheKey = `trifair.translation.${translationLanguage}.${translationText}`;
      const cached = typeof window !== "undefined" ? window.sessionStorage.getItem(cacheKey) : null;
      if (cached) {
        const parsed = JSON.parse(cached);
        setTranslation({ ...parsed, status: "cached" });
      } else {
        const result = await translateAiText(translationText, translationLanguage);
        window.sessionStorage.setItem(cacheKey, JSON.stringify(result));
        setTranslation({ ...result, status: result.fallback_used ? "fallback" : "live" });
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not translate this text.");
    } finally {
      setBusy(false);
    }
  }

  async function requestAiReview(interactionId: string, outputType: string) {
    setBusy(true);
    setError("");
    try {
      const approval = await submitAiApproval(interactionId, outputType);
      setApprovals((current) => [approval, ...current.filter((item) => item.id !== approval.id)]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not request AI output review.");
    } finally {
      setBusy(false);
    }
  }

  async function reviewAiOutput(
    approvalId: string,
    status: "approved" | "rejected" | "revision_requested",
  ) {
    const comment = window.prompt("Review comment", "") ?? "";
    setBusy(true);
    setError("");
    try {
      const updated = await decideAiApproval(approvalId, status, comment || undefined);
      setApprovals((current) => current.map((item) => (item.id === updated.id ? updated : item)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not review this AI output.");
    } finally {
      setBusy(false);
    }
  }

  async function loadPricing() {
    if (!selectedProductId) return;
    setBusy(true);
    setError("");
    try {
      setPricing(await explainProductPrice(selectedProductId));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not explain this price.");
    } finally {
      setBusy(false);
    }
  }

  async function startMfaEnrollment() {
    setBusy(true);
    setError("");
    try {
      setMfaEnrollment(await enrollMfa());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not start MFA enrollment.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmMfaEnrollment(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const confirmed = await confirmMfa(mfaCode);
      setRecoveryCodes(confirmed.recovery_codes);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not confirm MFA.");
    } finally {
      setBusy(false);
    }
  }

  async function submitListing(event: FormEvent) {
    event.preventDefault();
    if (!listing) return;
    setBusy(true);
    setError("");
    const submissionId = clientSubmissionId ?? `ai-listing-${crypto.randomUUID()}`;
    setClientSubmissionId(submissionId);
    const payload: OfflineListingPayload = {
      client_submission_id: submissionId,
      ai_interaction_id: listing.interaction_id ?? null,
      images: listingImages,
      title: listing.title,
      description: listing.description,
      craft_id: submissionCraftId,
      tags: listing.tags,
      materials: Number(submissionCosts.materials),
      hours: Number(submissionCosts.hours),
      rate: Number(submissionCosts.rate),
      ngo_cost: Number(submissionCosts.ngoCost),
      shipping: Number(submissionCosts.shipping),
    };
    try {
      if (!navigator.onLine) {
        await saveOfflineListingDraft({
          client_submission_id: submissionId,
          payload,
          status: "QUEUED",
          message: null,
          saved_at: new Date().toISOString(),
        });
        setOfflineDrafts(await getOfflineListingDrafts());
        setError("");
        return;
      }
      const submitted = await submitArtisanListing(payload);
      await deleteOfflineListingDraft(submissionId);
      setOfflineDrafts(await getOfflineListingDrafts());
      setListingSubmission(submitted);
      setArtisanSubmissions((current) => [
        submitted,
        ...current.filter((item) => item.id !== submitted.id),
      ]);
      setListingImages([]);
      setClientSubmissionId(null);
    } catch (reason) {
      if (reason instanceof TypeError) {
        try {
          await saveOfflineListingDraft({
            client_submission_id: submissionId,
            payload,
            status: "QUEUED",
            message: null,
            saved_at: new Date().toISOString(),
          });
          setOfflineDrafts(await getOfflineListingDrafts());
          setError("");
        } catch (storageError) {
          setError(
            storageError instanceof Error
              ? storageError.message
              : "The connection failed and the draft could not be saved.",
          );
        }
      } else {
        setError(reason instanceof Error ? reason.message : "Could not submit the listing.");
      }
    } finally {
      setBusy(false);
    }
  }

  function loadOfflineDraft(draft: OfflineListingDraft) {
    const craft = crafts.find((item) => item.id === draft.payload.craft_id);
    setListing({
      title: draft.payload.title,
      description: draft.payload.description,
      category: craft?.name ?? "",
      tags: draft.payload.tags,
      photography_suggestions: [],
      generated: true,
      requires_human_approval: true,
      disclaimer: "Saved offline draft. Review and edit before submitting.",
      provider: "offline_draft",
      fallback_used: true,
      ...(draft.payload.ai_interaction_id
        ? { interaction_id: draft.payload.ai_interaction_id }
        : {}),
    });
    setSubmissionCraftId(draft.payload.craft_id);
    setSubmissionCosts({
      materials: String(draft.payload.materials),
      hours: String(draft.payload.hours),
      rate: String(draft.payload.rate),
      ngoCost: String(draft.payload.ngo_cost),
      shipping: String(draft.payload.shipping),
    });
    setListingImages(draft.payload.images ?? []);
    setClientSubmissionId(draft.client_submission_id);
    setListingDraft((current) => ({ ...current, description: draft.payload.description }));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function recognizeCraft(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      setRecognition(await recognizeCraftDescription(recognitionDescription));
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Could not analyze the craft description.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function uploadRecognition(event: FormEvent) {
    event.preventDefault();
    if (!recognitionFile) return;
    setBusy(true);
    setError("");
    try {
      setRecognition(await recognizeCraftImage(recognitionFile, recognitionDescription));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not upload the craft image.");
    } finally {
      setBusy(false);
    }
  }

  function addListingImages(files: FileList | null) {
    if (!files) return;
    const remaining = Math.max(0, 6 - listingImages.length);
    Array.from(files)
      .slice(0, remaining)
      .forEach((file) => {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
          setError("Only JPEG, PNG and WebP listing images are accepted.");
          return;
        }
        if (file.size > 5 * 1024 * 1024) {
          setError("Each listing image must be 5 MB or smaller.");
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") {
            setListingImages((current) =>
              current.length < 6 ? [...current, reader.result as string] : current,
            );
          }
        };
        reader.readAsDataURL(file);
      });
  }

  async function syncOfflineDraftsNow() {
    if (!navigator.onLine) {
      setError("You are offline. Draft synchronization will retry when connectivity returns.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const drafts = await getOfflineListingDrafts();
      setSyncProgress(
        `Synchronizing ${drafts.filter((draft) => draft.status !== "SYNCED").length} draft(s)`,
      );
      for (const draft of drafts) {
        if (draft.status !== "QUEUED" && draft.status !== "FAILED" && draft.status !== "CONFLICT")
          continue;
        await saveOfflineListingDraft({ ...draft, status: "SYNCING", message: null });
        try {
          const submitted = await submitArtisanListing(draft.payload);
          await deleteOfflineListingDraft(draft.client_submission_id);
          await recordOfflineListingHistory({
            id: crypto.randomUUID(),
            client_submission_id: draft.client_submission_id,
            status: "SYNCED",
            message: `Synced as ${submitted.status}`,
            timestamp: new Date().toISOString(),
          });
          setArtisanSubmissions((current) => [
            submitted,
            ...current.filter((item) => item.id !== submitted.id),
          ]);
        } catch (reason) {
          const message = reason instanceof Error ? reason.message : "Synchronization failed.";
          const status = /already|conflict/i.test(message) ? "CONFLICT" : "FAILED";
          await saveOfflineListingDraft({ ...draft, status, message });
          await recordOfflineListingHistory({
            id: crypto.randomUUID(),
            client_submission_id: draft.client_submission_id,
            status,
            message,
            timestamp: new Date().toISOString(),
          });
        }
      }
      setOfflineDrafts(await getOfflineListingDrafts());
      setOfflineHistory(await getOfflineListingHistory());
      setSyncProgress("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not synchronize offline drafts.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm"
        >
          {error}
        </p>
      )}

      {session.role === "artisan" && (
        <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <form
            onSubmit={(event) => void generateListing(event)}
            className="space-y-4 rounded-xl border border-border bg-card p-5"
          >
            <div>
              <h2 className="flex items-center gap-2 font-heading text-2xl">
                <Sparkles aria-hidden className="size-5 text-primary" />
                Listing companion
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                AI suggestions are drafts. Review and edit every field before NGO review or
                publication.
              </p>
            </div>
            <label className="block space-y-1 text-sm font-medium">
              Product description
              <textarea
                required
                minLength={3}
                maxLength={3000}
                rows={5}
                value={listingDraft.description}
                onChange={(event) =>
                  setListingDraft((draft) => ({ ...draft, description: event.target.value }))
                }
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              />
            </label>
            <label className="block space-y-1 text-sm font-medium">
              Craft category hint
              <input
                maxLength={120}
                value={listingDraft.craftHint}
                onChange={(event) =>
                  setListingDraft((draft) => ({ ...draft, craftHint: event.target.value }))
                }
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              />
            </label>
            <button
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-60"
            >
              {busy ? (
                <LoaderCircle aria-hidden className="size-4 animate-spin" />
              ) : (
                <Bot aria-hidden className="size-4" />
              )}
              Generate draft
            </button>
          </form>
          {listing ? (
            <section className="space-y-4 rounded-xl border border-border bg-card p-5">
              <div>
                <h3 className="font-heading text-xl">Review generated content</h3>
                <ProviderLabel provider={listing.provider} fallback={listing.fallback_used} />
              </div>
              <label className="block space-y-1 text-sm font-medium">
                Title
                <input
                  value={listing.title}
                  onChange={(event) => setListing({ ...listing, title: event.target.value })}
                  className="w-full rounded-lg border border-input bg-background px-3 py-2"
                />
              </label>
              <label className="block space-y-1 text-sm font-medium">
                Description
                <textarea
                  rows={5}
                  value={listing.description}
                  onChange={(event) => setListing({ ...listing, description: event.target.value })}
                  className="w-full rounded-lg border border-input bg-background px-3 py-2"
                />
              </label>
              <label className="block space-y-1 text-sm font-medium">
                Category
                <input
                  value={listing.category}
                  onChange={(event) => setListing({ ...listing, category: event.target.value })}
                  className="w-full rounded-lg border border-input bg-background px-3 py-2"
                />
              </label>
              <label className="block space-y-1 text-sm font-medium">
                Suggested tags
                <input
                  value={listing.tags.join(", ")}
                  onChange={(event) =>
                    setListing({
                      ...listing,
                      tags: event.target.value
                        .split(",")
                        .map((tag) => tag.trim())
                        .filter(Boolean),
                    })
                  }
                  className="w-full rounded-lg border border-input bg-background px-3 py-2"
                />
              </label>
              <div>
                <p className="text-sm font-medium">Suggested tags</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {listing.tags.join(", ") || "No tags suggested"}
                </p>
              </div>
              <div>
                <p className="text-sm font-medium">Photography guidance</p>
                <ul className="mt-1 list-disc pl-5 text-sm text-muted-foreground">
                  {listing.photography_suggestions.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                onClick={() => setTranslationText(`${listing.title}\n\n${listing.description}`)}
                className="rounded-lg border border-input px-3 py-2 text-sm font-semibold"
              >
                Prepare listing text for translation
              </button>
              <p className="rounded-lg border border-border bg-background p-3 text-xs text-muted-foreground">
                {listing.disclaimer}
              </p>
              <p className="flex items-center gap-2 text-sm font-semibold">
                <CheckCircle2 aria-hidden className="size-4 text-primary" />
                Marked for human review before publication
              </p>
              <form
                onSubmit={(event) => void submitListing(event)}
                className="space-y-3 border-t border-border pt-4"
              >
                <h4 className="font-semibold">Submit reviewed listing to NGO</h4>
                <div className="space-y-2">
                  <label className="block text-sm font-medium" htmlFor="listing-images">
                    Product images
                  </label>
                  <input
                    id="listing-images"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    onChange={(event) => addListingImages(event.target.files)}
                    className="block w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                  />
                  {listingImages.length > 0 && (
                    <div className="grid grid-cols-3 gap-2">
                      {listingImages.map((image, index) => (
                        <div key={`${index}-${image.slice(-12)}`} className="relative">
                          <img
                            src={image}
                            alt={`Listing preview ${index + 1}`}
                            className="aspect-square w-full rounded-lg object-cover"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setListingImages((current) =>
                                current.filter((_, itemIndex) => itemIndex !== index),
                              )
                            }
                            className="absolute right-1 top-1 rounded-md bg-background px-2 py-1 text-xs font-semibold"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Up to 6 JPEG, PNG or WebP previews. Images are stored with the listing
                    submission.
                  </p>
                </div>
                <label className="block space-y-1 text-sm font-medium">
                  Craft
                  <select
                    required
                    value={submissionCraftId}
                    onChange={(event) => setSubmissionCraftId(event.target.value)}
                    className="w-full rounded-lg border border-input bg-background px-3 py-2"
                  >
                    {crafts.map((craft) => (
                      <option key={craft.id} value={craft.id}>
                        {craft.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    ["materials", "Materials"],
                    ["hours", "Hours"],
                    ["rate", "Hourly rate"],
                    ["ngoCost", "NGO cost"],
                    ["shipping", "Shipping"],
                  ] as const).map(([key, label]) => (
                    <label key={key} className="block space-y-1 text-sm font-medium">
                      {label}
                      <input
                        required
                        type="number"
                        min="0"
                        step="0.01"
                        value={submissionCosts[key as keyof typeof submissionCosts]}
                        onChange={(event) =>
                          setSubmissionCosts((current) => ({
                            ...current,
                            [key]: event.target.value,
                          }))
                        }
                        className="w-full rounded-lg border border-input bg-background px-3 py-2"
                      />
                    </label>
                  ))}
                </div>
                <button
                  disabled={busy || !submissionCraftId}
                  className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60"
                >
                  Submit for NGO review
                </button>
              </form>
              {listingSubmission && (
                <p
                  role="status"
                  className="rounded-lg border border-border bg-background p-3 text-sm"
                >
                  Submitted as {listingSubmission.status}. NGO approval is required before
                  publication.
                </p>
              )}
            </section>
          ) : (
            <section className="flex min-h-64 items-center justify-center rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              Generated listing suggestions will appear here for review.
            </section>
          )}
        </section>
      )}

      {session.role === "artisan" && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-5">
          <h2 className="font-heading text-2xl">Listing review status</h2>
          {artisanSubmissions.length ? (
            <div className="space-y-3">
              {artisanSubmissions.map((submission) => (
                <article
                  key={submission.id}
                  className="rounded-lg border border-border bg-background p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">{submission.title}</h3>
                    <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold">
                      {submission.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Submitted {new Date(submission.created_at).toLocaleString()}
                  </p>
                  {submission.review_comment && (
                    <p className="mt-2 text-sm">{submission.review_comment}</p>
                  )}
                  {submission.product_id && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      NGO-approved. Marketplace publication remains subject to product approval.
                    </p>
                  )}
                  {(submission.status === "rejected" ||
                    submission.status === "revision_requested") && (
                    <button
                      type="button"
                      onClick={() => {
                        setListing({
                          title: submission.title,
                          description: submission.description,
                          category:
                            crafts.find((craft) => craft.id === submission.craft_id)?.name ?? "",
                          tags: submission.tags,
                          photography_suggestions: [],
                          generated: true,
                          requires_human_approval: true,
                          disclaimer: "Corrected draft for resubmission.",
                        });
                        setSubmissionCraftId(submission.craft_id);
                        setListingImages(submission.images ?? []);
                        setClientSubmissionId(`ai-listing-${crypto.randomUUID()}`);
                        setSubmissionCosts({
                          materials: String(submission.materials),
                          hours: String(submission.hours),
                          rate: String(submission.rate),
                          ngoCost: String(submission.ngo_cost),
                          shipping: String(submission.shipping),
                        });
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                      className="mt-3 rounded-lg border border-input px-3 py-2 text-sm font-semibold"
                    >
                      Correct and resubmit
                    </button>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Submitted listings and review decisions will appear here.
            </p>
          )}
        </section>
      )}

      {session.role === "artisan" && (
        <section className="space-y-3 rounded-xl border border-border bg-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-heading text-2xl">Offline synchronization</h2>
            <div className="flex flex-wrap items-center gap-2">
              <span
                role="status"
                className="rounded-full border border-border px-3 py-1 text-xs font-semibold"
              >
                {isOnline ? "Online" : "Offline"}
              </span>
              <button
                type="button"
                onClick={() => void syncOfflineDraftsNow()}
                disabled={!isOnline || busy}
                className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60"
              >
                Sync now
              </button>
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            Drafts are stored in this browser&apos;s IndexedDB without authentication tokens. Queued
            drafts sync when a connection returns; rejected records remain for your review.
          </p>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded-full border border-border px-3 py-1">
              Pending:{" "}
              {
                offlineDrafts.filter(
                  (draft) =>
                    draft.status === "QUEUED" ||
                    draft.status === "FAILED" ||
                    draft.status === "CONFLICT",
                ).length
              }
            </span>
            {syncProgress && (
              <span role="status" className="rounded-full border border-border px-3 py-1">
                {syncProgress}
              </span>
            )}
          </div>
          {offlineDrafts.length ? (
            <div className="space-y-2">
              {offlineDrafts.map((draft) => (
                <article
                  key={draft.client_submission_id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background p-3"
                >
                  <div>
                    <p className="text-sm font-semibold">{draft.payload.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {draft.status === "QUEUED"
                        ? "Waiting to sync"
                        : draft.status === "SYNCING"
                          ? "Synchronizing"
                          : draft.status === "FAILED"
                            ? "Synchronization failed"
                            : "Conflict: needs your review"}{" "}
                      · {new Date(draft.saved_at).toLocaleString()}
                    </p>
                    {draft.message && (
                      <p role="alert" className="mt-1 text-xs text-destructive">
                        {draft.message}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => loadOfflineDraft(draft)}
                    className="rounded-lg border border-input px-3 py-2 text-sm font-semibold"
                  >
                    Review draft
                  </button>
                </article>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No drafts are waiting to synchronize.</p>
          )}
          {offlineHistory.length > 0 && (
            <div className="space-y-2 border-t border-border pt-4">
              <h3 className="text-sm font-semibold">Synchronization history</h3>
              {offlineHistory.slice(0, 8).map((entry) => (
                <p key={entry.id} className="text-xs text-muted-foreground">
                  {new Date(entry.timestamp).toLocaleString()} · {entry.status}
                  {entry.message ? ` · ${entry.message}` : ""}
                </p>
              ))}
            </div>
          )}
        </section>
      )}

      {session.role === "ngo" && (
        <section className="space-y-4 rounded-xl border border-border bg-card p-5">
          <h2 className="font-heading text-2xl">Listing review queue</h2>
          {listingQueue.length ? (
            listingQueue.map((submission) => (
              <article
                key={submission.id}
                className="space-y-3 rounded-lg border border-border bg-background p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-semibold">{submission.title}</h3>
                    <p className="text-sm text-muted-foreground">{submission.description}</p>
                  </div>
                  <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold">
                    {submission.status}
                  </span>
                </div>
                {submission.status === "PENDING" && (
                  <div className="flex flex-wrap gap-2">
                    {(["approved", "revision_requested", "rejected"] as const).map((status) => (
                      <button
                        key={status}
                        type="button"
                        onClick={async () => {
                          const comment = window.prompt("Review comment", "") ?? "";
                          try {
                            const updated = await decideNgoListingSubmission(
                              submission.id,
                              status,
                              comment || undefined,
                            );
                            setListingQueue((current) =>
                              current.map((row) => (row.id === updated.id ? updated : row)),
                            );
                          } catch (reason) {
                            setError(
                              reason instanceof Error
                                ? reason.message
                                : "Could not update the listing.",
                            );
                          }
                        }}
                        className={
                          status === "approved"
                            ? "rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
                            : "rounded-lg border border-input px-3 py-2 text-sm font-semibold"
                        }
                      >
                        {status === "revision_requested"
                          ? "Request revision"
                          : status === "approved"
                            ? "Approve"
                            : "Reject"}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">No listing submissions are waiting.</p>
          )}
        </section>
      )}

      {session.role === "ngo" && (
        <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <article className="space-y-4 rounded-xl border border-border bg-card p-5">
            <h2 className="font-heading text-2xl">NGO intelligence</h2>
            <p className="text-sm text-muted-foreground">
              Summary and priorities are generated only from this NGO's authorized operations
              records.
            </p>
            <button
              onClick={() => void loadNgoSummary()}
              disabled={busy}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60"
            >
              Generate operations summary
            </button>
            {ngoSummary && (
              <div className="space-y-3 border-t border-border pt-4">
                <p className="font-medium">{ngoSummary.summary}</p>
                <ProviderLabel provider={ngoSummary.provider} fallback={ngoSummary.fallback_used} />
                <ul className="space-y-2">
                  {ngoSummary.priority_actions.map((item) => (
                    <li
                      key={item}
                      className="rounded-lg border border-border bg-background p-3 text-sm"
                    >
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </article>
          <VoiceAssistant />
        </section>
      )}

      {session.role === "ngo" && (
        <section className="space-y-4 rounded-xl border border-border bg-card p-5">
          <div>
            <h2 className="font-heading text-2xl">Demand forecast</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Calculated from this NGO&apos;s recorded marketplace orders. Demonstration data is
              clearly identified and is not market research.
            </p>
            <label className="block space-y-1 text-sm font-medium">
              Forecast period
              <select
                value={forecastMonths}
                onChange={(event) => setForecastMonths(Number(event.target.value))}
                className="block rounded-lg border border-input bg-background px-3 py-2"
              >
                {[1, 3, 6, 12].map((months) => (
                  <option key={months} value={months}>
                    {months} {months === 1 ? "month" : "months"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button
            type="button"
            onClick={() => void loadNgoForecast()}
            disabled={busy}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60"
          >
            Load historical forecast
          </button>
          {ngoForecast && (
            <div className="space-y-3">
              {ngoForecast.observed.length > 0 && (
                <div
                  className="h-72 w-full"
                  role="img"
                  aria-label="Historical recorded order quantity"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={ngoForecast.observed}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="month" />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Line
                        type="monotone"
                        dataKey="order_quantity"
                        stroke="var(--primary)"
                        strokeWidth={2}
                        dot
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {ngoForecast.dataset_size} orders across {ngoForecast.observed_months} months ·{" "}
                {ngoForecast.sample_data ? "includes sample data" : "recorded marketplace data"}
              </p>
              {ngoForecast.sufficient_data ? (
                <ul className="space-y-2">
                  {ngoForecast.forecast.map((item) => (
                    <li
                      key={item.horizon}
                      className="flex justify-between gap-3 rounded-lg border border-border bg-background p-3 text-sm"
                    >
                      <span>Month +{item.month_offset}</span>
                      <span className="font-semibold">
                        {item.expected_demand_range.minimum}–{item.expected_demand_range.maximum}{" "}
                        expected orders · {item.uncertainty} uncertainty
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p
                  role="status"
                  className="rounded-lg border border-border bg-background p-3 text-sm"
                >
                  Not enough history to forecast. At least {ngoForecast.minimum_required_orders}{" "}
                  orders across {ngoForecast.minimum_required_months} months are required.
                </p>
              )}
              <p className="text-xs text-muted-foreground">{ngoForecast.evaluation}</p>
              {ngoForecast.demonstration_order_count > 0 && (
                <p className="text-xs text-muted-foreground">
                  {ngoForecast.demonstration_order_count} demonstration orders were excluded.
                </p>
              )}
              <p className="text-xs text-muted-foreground">{ngoForecast.note}</p>
              {ngoDemandInsights && (
                <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
                  <div className="rounded-lg border border-border bg-background p-3 text-sm">
                    <p className="text-muted-foreground">Recorded demand dataset</p>
                    <p className="mt-1 font-semibold">
                      {ngoDemandInsights.dataset_size} non-sample orders
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-background p-3 text-sm">
                    <p className="text-muted-foreground">Confidence</p>
                    <p className="mt-1 font-semibold capitalize">
                      {ngoDemandInsights.confidence.level} ·{" "}
                      {ngoDemandInsights.confidence.sample_size} orders
                    </p>
                  </div>
                  {ngoDemandInsights.insights.popular_crafts.length > 0 && (
                    <div className="rounded-lg border border-border bg-background p-3 text-sm sm:col-span-2">
                      <p className="font-semibold">Highest recorded craft demand in this NGO</p>
                      <ul className="mt-2 space-y-1 text-muted-foreground">
                        {ngoDemandInsights.insights.popular_crafts.map((item) => (
                          <li key={item.craft_id}>
                            {crafts.find((craft) => craft.id === item.craft_id)?.name ??
                              item.craft_id}
                            : {item.order_count} recorded orders
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground sm:col-span-2">
                    {ngoDemandInsights.insights.note}
                  </p>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {(session.role === "admin" || session.role === "ngo") && (
        <section className="grid gap-6 lg:grid-cols-2">
          <article className="space-y-4 rounded-xl border border-border bg-card p-5">
            <h2 className="font-heading text-2xl">Fair-price explanation</h2>
            <label className="block space-y-1 text-sm font-medium">
              Product
              <select
                value={selectedProductId}
                onChange={(event) => setSelectedProductId(event.target.value)}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              >
                <option value="">Choose a product</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>
                    {product.title}
                  </option>
                ))}
              </select>
            </label>
            <button
              onClick={() => void loadPricing()}
              disabled={busy || !selectedProductId}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60"
            >
              Explain server-calculated price
            </button>
            {pricing && (
              <div className="space-y-3 border-t border-border pt-4">
                <p className="font-medium">{pricing.summary}</p>
                <ProviderLabel provider={pricing.provider} fallback={pricing.fallback_used} />
                <dl className="grid grid-cols-2 gap-2 text-sm">
                  {Object.entries(pricing.breakdown).map(([key, value]) => (
                    <div key={key} className="rounded-lg border border-border bg-background p-3">
                      <dt className="capitalize text-muted-foreground">{key.replace("_", " ")}</dt>
                      <dd className="mt-1 font-semibold">
                        {new Intl.NumberFormat("en-IN", {
                          style: "currency",
                          currency: "INR",
                          maximumFractionDigits: 0,
                        }).format(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="text-sm text-muted-foreground">{pricing.fairness_indicator}</p>
              </div>
            )}
          </article>
          <article className="space-y-4 rounded-xl border border-border bg-card p-5">
            <h2 className="font-heading text-2xl">Description-assisted recognition</h2>
            <p className="text-sm text-muted-foreground">
              This feature does not analyze an image. It provides suggestions from text and is not
              proof of origin or authenticity.
            </p>
            <form onSubmit={(event) => void recognizeCraft(event)} className="space-y-3">
              <label className="block space-y-1 text-sm font-medium">
                Craft description
                <textarea
                  rows={4}
                  required
                  value={recognitionDescription}
                  onChange={(event) => setRecognitionDescription(event.target.value)}
                  className="w-full rounded-lg border border-input bg-background px-3 py-2"
                />
              </label>
              <button
                disabled={busy}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60"
              >
                Generate suggestions
              </button>
            </form>
            <form
              onSubmit={(event) => void uploadRecognition(event)}
              className="space-y-3 border-t border-border pt-4"
            >
              <label className="block space-y-1 text-sm font-medium">
                Upload craft image
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(event) => setRecognitionFile(event.target.files?.[0] ?? null)}
                  className="block w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"
                />
              </label>
              <p className="text-xs text-muted-foreground">
                Maximum 5 MB. The image is stored privately and vision predictions require human
                review.
              </p>
              <button
                type="submit"
                disabled={busy || !recognitionFile}
                className="rounded-lg border border-input px-4 py-2 text-sm font-semibold disabled:opacity-60"
              >
                Upload for vision analysis
              </button>
            </form>
            {recognition && (
              <div className="space-y-2 border-t border-border pt-4 text-sm">
                <ProviderLabel
                  provider={recognition.provider}
                  fallback={recognition.fallback_used}
                />
                <p>
                  <strong>Possible categories:</strong> {recognition.possible_categories.join(", ")}
                </p>
                <p>
                  <strong>Suggested tags:</strong> {recognition.suggested_tags.join(", ")}
                </p>
                <p className="text-muted-foreground">{recognition.authenticity_warning}</p>
              </div>
            )}
          </article>
        </section>
      )}

      {session.role === "admin" && <VoiceAssistant />}

      <section className="space-y-4 rounded-xl border border-border bg-card p-5">
        <div>
          <h2 className="font-heading text-2xl">Translate AI-assisted text</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Original text is preserved. The result identifies whether a configured live provider or
            the unchanged-text fallback was used.
          </p>
        </div>
        <form onSubmit={(event) => void translateText(event)} className="space-y-3">
          <label className="block space-y-1 text-sm font-medium">
            Original text
            <textarea
              required
              minLength={1}
              maxLength={10000}
              rows={4}
              value={translationText}
              onChange={(event) => setTranslationText(event.target.value)}
              className="w-full rounded-lg border border-input bg-background px-3 py-2"
            />
          </label>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block space-y-1 text-sm font-medium">
              Translate to
              <select
                value={translationLanguage}
                onChange={(event) =>
                  setTranslationLanguage(event.target.value as "en" | "hi" | "kn")
                }
                className="block rounded-lg border border-input bg-background px-3 py-2"
              >
                <option value="en">English</option>
                <option value="hi">Hindi</option>
                <option value="kn">Kannada</option>
              </select>
            </label>
            <button
              type="submit"
              disabled={busy || !translationText.trim()}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60"
            >
              Translate
            </button>
          </div>
        </form>
        {translation && (
          <div className="grid gap-3 border-t border-border pt-4 md:grid-cols-2">
            <div className="rounded-lg border border-border bg-background p-4">
              <h3 className="text-sm font-semibold">Original</h3>
              <p className="mt-2 whitespace-pre-wrap text-sm">{translation.original}</p>
            </div>
            <div className="rounded-lg border border-border bg-background p-4">
              <h3 className="text-sm font-semibold">
                Translation · {translation.target_language.toUpperCase()}
              </h3>
              <p className="mt-2 whitespace-pre-wrap text-sm">{translation.translated}</p>
              <ProviderLabel provider={translation.provider} fallback={translation.fallback_used} />
              <p className="mt-2 text-xs font-semibold">
                Status:{" "}
                {"status" in translation && translation.status === "cached"
                  ? "Cached result"
                  : translation.fallback_used
                    ? "Fallback - original text retained"
                    : "Live provider result"}
              </p>
              {translation.message && (
                <p className="mt-2 text-xs text-muted-foreground">{translation.message}</p>
              )}
            </div>
          </div>
        )}
      </section>

      <section className="space-y-4 rounded-xl border border-border bg-card p-5">
        <div>
          <h2 className="font-heading text-2xl">AI output review</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            This review is separate from listing publication, price changes, authenticity, and
            consent decisions.
          </p>
        </div>
        {approvals.length ? (
          <div className="space-y-3">
            {approvals.map((approval) => {
              const interaction = interactions.find((item) => item.id === approval.interaction_id);
              const output = approval.output;
              const preview =
                (typeof output["summary"] === "string" && output["summary"]) ||
                (typeof output["title"] === "string" && output["title"]) ||
                (typeof output["description"] === "string" && output["description"]) ||
                "AI suggestion";
              return (
                <article
                  key={approval.id}
                  className="rounded-lg border border-border bg-background p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">
                      {approval.feature || interaction?.feature || approval.output_type}
                    </h3>
                    <span className="rounded-full border border-border px-3 py-1 text-xs font-semibold">
                      {approval.status}
                    </span>
                  </div>
                  <p className="mt-2 line-clamp-3 text-sm text-muted-foreground">{preview}</p>
                  <details className="mt-3 rounded-lg border border-border bg-card p-3">
                    <summary className="cursor-pointer text-sm font-semibold">
                      View full AI output and original request
                    </summary>
                    <p className="mt-3 text-xs text-muted-foreground">
                      Original request: {interaction?.input_summary || "Not recorded"}
                    </p>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-xs">
                      {JSON.stringify(output, null, 2)}
                    </pre>
                  </details>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Submitted {new Date(approval.submitted_at).toLocaleString()}
                    {approval.reviewer_id
                      ? ` · Reviewed by ${approval.reviewer_id}${approval.reviewed_at ? ` on ${new Date(approval.reviewed_at).toLocaleString()}` : ""}`
                      : ""}
                  </p>
                  {approval.review_comment && (
                    <p className="mt-2 text-sm">Reviewer: {approval.review_comment}</p>
                  )}
                  {(session.role === "ngo" || session.role === "admin") &&
                    approval.status === "PENDING" && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {(["approved", "revision_requested", "rejected"] as const).map((status) => (
                          <button
                            key={status}
                            type="button"
                            disabled={busy}
                            onClick={() => void reviewAiOutput(approval.id, status)}
                            className="rounded-lg border border-input px-3 py-2 text-sm font-semibold disabled:opacity-60"
                          >
                            {status === "revision_requested"
                              ? "Request revision"
                              : status === "approved"
                                ? "Approve AI output"
                                : "Reject"}
                          </button>
                        ))}
                      </div>
                    )}
                </article>
              );
            })}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No AI outputs have been submitted for review.
          </p>
        )}
        {interactions.some(
          (interaction) =>
            !approvals.some((approval) => approval.interaction_id === interaction.id),
        ) && (
          <div className="space-y-2 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">Request review for an AI interaction</h3>
            {interactions
              .filter(
                (interaction) =>
                  !approvals.some((approval) => approval.interaction_id === interaction.id),
              )
              .map((interaction) => (
                <div
                  key={interaction.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-background p-3"
                >
                  <span className="text-sm">
                    {interaction.feature} · {interaction.created_at}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void requestAiReview(interaction.id, interaction.feature)}
                    className="rounded-lg border border-input px-3 py-2 text-sm font-semibold disabled:opacity-60"
                  >
                    Submit for review
                  </button>
                </div>
              ))}
          </div>
        )}
      </section>

      <section className="space-y-4 rounded-xl border border-border bg-card p-5">
        <h2 className="font-heading text-2xl">Account MFA</h2>
        <p className="text-sm text-muted-foreground">
          Enroll a TOTP authenticator. Recovery codes are shown only once and require secure
          storage.
        </p>
        <button
          type="button"
          onClick={() => void startMfaEnrollment()}
          disabled={busy}
          className="rounded-lg border border-input px-4 py-2 text-sm font-semibold disabled:opacity-60"
        >
          Start MFA enrollment
        </button>
        {mfaEnrollment && (
          <form
            onSubmit={(event) => void confirmMfaEnrollment(event)}
            className="grid gap-3 rounded-lg border border-border bg-background p-4 sm:grid-cols-[1fr_auto]"
          >
            <div>
              <p className="text-sm font-medium">Authenticator provisioning URI</p>
              <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                {mfaEnrollment.provisioning_uri}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">{mfaEnrollment.message}</p>
            </div>
            <div className="space-y-2">
              <label htmlFor="mfa-confirm-code" className="block text-sm font-medium">
                TOTP code
              </label>
              <input
                id="mfa-confirm-code"
                inputMode="numeric"
                minLength={6}
                maxLength={6}
                value={mfaCode}
                onChange={(event) => setMfaCode(event.target.value)}
                className="w-full rounded-lg border border-input bg-background px-3 py-2"
              />
              <button
                type="submit"
                disabled={busy || mfaCode.length !== 6}
                className="w-full rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60"
              >
                Confirm MFA
              </button>
            </div>
          </form>
        )}
        {recoveryCodes.length > 0 && (
          <div className="rounded-lg border border-border bg-background p-4">
            <p className="font-semibold">Recovery codes</p>
            <code className="mt-2 block whitespace-pre-wrap text-sm">
              {recoveryCodes.join("\n")}
            </code>
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-card p-5">
        <h2 className="font-heading text-2xl">AI interaction history</h2>
        {interactions.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="border-b border-border">
                <tr>
                  <th className="p-3">Type</th>
                  <th className="p-3">Role</th>
                  <th className="p-3">Provider</th>
                  <th className="p-3">Fallback</th>
                  <th className="p-3">Human approval</th>
                  <th className="p-3">Time</th>
                </tr>
              </thead>
              <tbody>
                {interactions.map((row) => (
                  <tr key={row.id} className="border-b border-border/60">
                    <td className="p-3">{row.feature}</td>
                    <td className="p-3">{row.role}</td>
                    <td className="p-3">{row.provider}</td>
                    <td className="p-3">{row.fallback_used ? "Yes" : "No"}</td>
                    <td className="p-3">{row.human_approved ? "Approved" : "Pending"}</td>
                    <td className="p-3">{row.created_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            No AI interactions are available to this account.
          </p>
        )}
      </section>
    </div>
  );
}
