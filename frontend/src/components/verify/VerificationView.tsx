import { useState, useEffect, useCallback, useRef } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { Search, QrCode, ArrowRight, Share2 } from "lucide-react";
import {
  verifyToken,
  getProduct,
  getArtisan,
  getProducts,
  getCraft,
  USE_REAL_API,
  type DemoStoryVerification,
  type VerifyResult,
  type Product,
  type Artisan,
} from "@/api";
import { VerificationStamp } from "@/components/verify/VerificationStamp";
import { QrScanner } from "@/components/verify/QrScanner";
import { TriangleMotifBand } from "@/components/art/TriangleMotifBand";

const DEMO_STORY_VIDEOS = {
  dokra: {
    src: "/videos/lakshmi-dokra.mp4",
    titleKey: "verify.demoStory.videoDokra",
  },
  "mysore-silk": {
    src: "/videos/lakshmi-mysore-silk.mp4",
    titleKey: "verify.demoStory.videoSilk",
    captions: "/videos/lakshmi-mysore-silk.en.vtt",
  },
} as const;

function DemoStorySection({ story }: { story: DemoStoryVerification }) {
  const { t } = useTranslation();
  const [videoFailed, setVideoFailed] = useState(false);
  const video = DEMO_STORY_VIDEOS[story.video_id];
  const videoTitle = t(video.titleKey);
  const { product, artisan } = story;
  const pricingRows = [
    ["materials", product.calculation.components.materials],
    ["labour", product.calculation.components.labour],
    ["ngoCosts", product.calculation.components.ngo],
    ["transportation", product.calculation.components.shipping],
    ["platformFee", product.calculation.components.fee],
  ] as const;
  const money = (amount: number) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);

  return (
    <section
      aria-labelledby="demo-story-heading"
      className="village-wall-card uneven-corners p-6 sm:p-8 space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="demo-story-heading" className="font-heading text-2xl text-foreground">
          {t("verify.demoStory.heading")}
        </h2>
        <span className="rounded-full border border-accent/50 bg-accent/10 px-3 py-1 text-sm font-semibold text-foreground">
          {t("verify.demoStory.label")}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{t("verify.demoStory.caution")}</p>

      <div className="grid gap-6 md:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
        <div className="space-y-4">
          {product.image ? (
            <img
              src={product.image}
              alt={product.title}
              className="aspect-video w-full rounded-xl border border-border object-cover"
            />
          ) : (
            <div
              role="img"
              aria-label={t("verify.demoStory.noImageAlt")}
              className="flex aspect-video items-center justify-center rounded-xl border border-border bg-muted px-6 text-center text-sm text-muted-foreground"
            >
              {t("verify.demoStory.noImage")}
            </div>
          )}
          <div>
            <h3 className="font-heading text-xl font-semibold text-foreground">{product.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {product.description}
            </p>
          </div>
          <dl className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-border/80 bg-background/60 p-3">
              <dt className="text-xs font-medium text-muted-foreground">
                {t("verify.demoStory.craft")}
              </dt>
              <dd className="mt-1 font-semibold text-foreground">{product.craft_name}</dd>
            </div>
            <div className="rounded-lg border border-border/80 bg-background/60 p-3">
              <dt className="text-xs font-medium text-muted-foreground">
                {t("verify.demoStory.origin")}
              </dt>
              <dd className="mt-1 font-semibold text-foreground">{product.origin}</dd>
            </div>
            <div className="rounded-lg border border-border/80 bg-background/60 p-3 sm:col-span-2">
              <dt className="text-xs font-medium text-muted-foreground">
                {t("verify.demoStory.materials")}
              </dt>
              <dd className="mt-1 font-semibold text-foreground">
                {product.materials.length
                  ? product.materials.join(", ")
                  : t("verify.demoStory.notProvided")}
              </dd>
            </div>
            <div className="rounded-lg border border-border/80 bg-background/60 p-3 sm:col-span-2">
              <dt className="text-xs font-medium text-muted-foreground">
                {t("verify.demoStory.techniques")}
              </dt>
              <dd className="mt-1 font-semibold text-foreground">
                {product.techniques.length
                  ? product.techniques.join(", ")
                  : t("verify.demoStory.notProvided")}
              </dd>
            </div>
          </dl>
        </div>

        <div className="space-y-5">
          <div className="space-y-3">
            <h3 className="font-heading text-lg font-semibold text-foreground">
              {t("verify.demoStory.priceHeading")}
            </h3>
            <p className="text-xs text-muted-foreground">{t("verify.demoStory.priceDisclaimer")}</p>
            <dl className="space-y-2">
              {pricingRows.map(([label, amount]) => (
                <div key={label} className="flex justify-between gap-4 text-sm">
                  <dt className="text-muted-foreground">{t(`verify.demoStory.${label}`)}</dt>
                  <dd className="font-medium tabular-nums text-foreground">{money(amount)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-4 border-t border-border pt-3 font-semibold">
                <dt className="text-foreground">{t("verify.demoStory.calculatedPrice")}</dt>
                <dd className="tabular-nums text-foreground">{money(product.calculation.total)}</dd>
              </div>
            </dl>
            <p className="text-xs text-muted-foreground">
              {t("verify.demoStory.labourInput", {
                hours: product.pricing_inputs.hours,
                rate: money(product.pricing_inputs.rate),
                share: money(product.calculation.artisan_share),
              })}
            </p>
            <p className="text-xs text-muted-foreground">{t("verify.demoStory.packagingNote")}</p>
          </div>

          <div className="space-y-2 border-t border-border pt-4">
            <h3 className="font-heading text-lg font-semibold text-foreground">{artisan.name}</h3>
            <p className="text-sm text-muted-foreground">{artisan.location}</p>
            <p className="text-sm leading-relaxed text-foreground">{artisan.story}</p>
          </div>

          <div className="space-y-2 border-t border-border pt-4">
            <h3 className="font-heading text-lg font-semibold text-foreground">{videoTitle}</h3>
            {videoFailed ? (
              <p
                role="alert"
                className="rounded-lg border border-border bg-muted p-4 text-sm text-muted-foreground"
              >
                {t("verify.demoStory.videoError")}
              </p>
            ) : (
              <>
                <video
                  className="aspect-video w-full rounded-xl border border-border bg-muted"
                  controls
                  playsInline
                  preload="metadata"
                  poster="/videos/demo-story-poster.svg"
                  aria-label={videoTitle}
                  onError={() => setVideoFailed(true)}
                >
                  <source src={video.src} type="video/mp4" />
                  {"captions" in video && (
                    <track
                      kind="captions"
                      src={video.captions}
                      srcLang="en"
                      label="English"
                      default
                    />
                  )}
                  Your browser does not support MP4 video playback.
                </video>
                <p className="text-xs text-muted-foreground">
                  {"captions" in video
                    ? t("verify.demoStory.captionsAvailable")
                    : t("verify.demoStory.captionsUnavailable")}
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export interface VerificationViewProps {
  initialToken?: string;
}

export function VerificationView({ initialToken }: VerificationViewProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [inputCode, setInputCode] = useState(initialToken ?? "");
  const [activeToken, setActiveToken] = useState<string | null>(initialToken ?? null);
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [matchingProduct, setMatchingProduct] = useState<Product | null>(null);
  const [matchingArtisan, setMatchingArtisan] = useState<Artisan | null>(null);
  const [matchingCraftName, setMatchingCraftName] = useState<string | null>(null);
  const [networkError, setNetworkError] = useState(false);
  const [detailsError, setDetailsError] = useState(false);
  const [showWakeMessage, setShowWakeMessage] = useState(false);
  const requestId = useRef(0);

  const sampleTestTokens = [
    ...(USE_REAL_API
      ? [
          {
            code: "Yl9nzfSzRnQI9WNPjuGgiQ.tKG9d1DVmMwjSuToLeKlMb",
            label: t("verify.samplePillVerified"),
          },
        ]
      : [
          { code: "TF-SAMPLE-101", label: t("verify.samplePillVerified") },
          { code: "TF-SAMPLE-104", label: t("verify.samplePillPending") },
          { code: "TF-SAMPLE-111", label: t("verify.samplePillRevoked") },
        ]),
    { code: "TF-EXPIRED-001", label: t("verify.samplePillExpired") },
    { code: "TF-UNKNOWN-999", label: t("verify.samplePillUnknown") },
  ];

  const performVerification = useCallback(async (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;

    const currentRequest = ++requestId.current;
    setLoading(true);
    setResult(null);
    setMatchingProduct(null);
    setMatchingArtisan(null);
    setMatchingCraftName(null);
    setNetworkError(false);
    setDetailsError(false);
    setActiveToken(trimmed);

    try {
      const res = await verifyToken(trimmed);
      if (currentRequest !== requestId.current) return;
      setResult(res);

      if (res.demo_story) {
        setMatchingCraftName(res.demo_story.product.craft_name);
      } else if (res.product_id) {
        try {
          const product = await getProduct(res.product_id);
          if (currentRequest !== requestId.current) return;
          setMatchingProduct(product);
          if (product) {
            const [artisan, craft] = await Promise.all([
              getArtisan(product.artisan_id),
              getCraft(product.craft_id),
            ]);
            if (currentRequest !== requestId.current) return;
            setMatchingArtisan(artisan);
            setMatchingCraftName(craft?.name ?? null);
          }
        } catch (error) {
          console.error("Failed to load verified product details:", error);
          setDetailsError(true);
        }
      } else {
        try {
          const products = await getProducts();
          const product = products.find((candidate) => candidate.qr_token === trimmed);
          if (currentRequest !== requestId.current) return;
          setMatchingProduct(product ?? null);
          if (product) {
            const [artisan, craft] = await Promise.all([
              getArtisan(product.artisan_id),
              getCraft(product.craft_id),
            ]);
            if (currentRequest !== requestId.current) return;
            setMatchingArtisan(artisan);
            setMatchingCraftName(craft?.name ?? null);
          }
        } catch (error) {
          console.error("Failed to load verified product details:", error);
          setDetailsError(true);
        }
      }
    } catch (error) {
      console.error("Verification request failed:", error);
      if (currentRequest === requestId.current) setNetworkError(true);
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!loading || !USE_REAL_API) {
      setShowWakeMessage(false);
      return;
    }
    const timer = window.setTimeout(() => setShowWakeMessage(true), 1200);
    return () => window.clearTimeout(timer);
  }, [loading]);

  useEffect(() => {
    if (initialToken) {
      setInputCode(initialToken);
      performVerification(initialToken);
    }
  }, [initialToken, performVerification]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputCode.trim()) return;
    navigate({ to: "/verify/$token", params: { token: inputCode.trim() } });
  };

  const handleSelectSample = (code: string) => {
    setInputCode(code);
    navigate({ to: "/verify/$token", params: { token: code } });
  };

  const handleScan = useCallback(
    (code: string) => {
      setInputCode(code);
      navigate({ to: "/verify/$token", params: { token: code } });
    },
    [navigate],
  );

  return (
    <div className="space-y-10 max-w-4xl mx-auto">
      {/* Header section */}
      <section className="village-wall-card uneven-corners-lg p-6 sm:p-10 space-y-4 text-center">
        <div className="mx-auto size-12 rounded-xl bg-primary/10 text-primary flex items-center justify-center uneven-corners-sm">
          <QrCode className="size-6" aria-hidden="true" />
        </div>

        <h1 className="font-heading text-4xl sm:text-5xl text-foreground">{t("verify.title")}</h1>

        <p className="text-base sm:text-lg text-muted-foreground max-w-xl mx-auto">
          {t("verify.subtitle")}
        </p>
      </section>

      {/* Verification Input Form */}
      <section
        aria-label={t("verify.formLabel")}
        className="village-wall-card uneven-corners p-6 sm:p-8 space-y-6"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <label
            htmlFor="token-input"
            className="block font-heading text-lg text-foreground font-semibold"
          >
            {t("verify.inputLabel")}
          </label>

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <input
                id="token-input"
                type="text"
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value)}
                placeholder={t("verify.placeholder")}
                className="tap w-full rounded-xl border-2 border-input bg-background px-4 py-3 font-mono text-base uppercase text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:border-primary"
                required
              />
            </div>

            <button
              type="submit"
              className="tap inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3 font-semibold text-primary-foreground uneven-corners-sm shadow transition-all hover:bg-primary/90"
            >
              <Search className="size-4" aria-hidden="true" />
              <span>{t("verify.submit")}</span>
            </button>
          </div>
        </form>

        <QrScanner onDetected={handleScan} />

        {/* Test tokens section for evaluation and demo convenience */}
        <div className="border-t border-border/80 pt-4 space-y-2">
          <span className="text-xs font-semibold text-muted-foreground block">
            {t("verify.trySamples")}
          </span>
          <div className="flex flex-wrap gap-2">
            {sampleTestTokens.map((item) => (
              <button
                key={item.code}
                type="button"
                onClick={() => handleSelectSample(item.code)}
                className={`tap inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-mono font-medium transition-all hover:border-primary ${
                  activeToken === item.code
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-background text-foreground border-border hover:bg-muted"
                }`}
              >
                <span>{item.code}</span>
                <span className="opacity-75 font-sans">({item.label})</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Verification result area */}
      {loading && (
        <div
          className="village-wall-card uneven-corners p-8 text-center animate-pulse"
          aria-busy="true"
        >
          <p className="text-muted-foreground">{t("verify.resultHeading")}...</p>
          <p className="text-sm text-muted-foreground">
            {showWakeMessage ? t("verify.wakingServer") : t("verify.loading")}
          </p>
        </div>
      )}

      {!loading && networkError && (
        <div
          role="alert"
          className="village-wall-card uneven-corners border border-destructive/40 p-5 text-danger-text"
        >
          {t("verify.networkError")}
        </div>
      )}

      {!loading && result && activeToken && (
        <div className="space-y-6">
          <VerificationStamp
            result={
              result.demo_story ? { ...result, message: t("verify.demoStory.caution") } : result
            }
            token={activeToken}
            craftName={matchingCraftName}
          />
          <button
            type="button"
            onClick={() => {
              const title = matchingProduct?.title ?? activeToken;
              const text = t("verify.shareText", { title, url: window.location.href });
              window.open(
                `https://wa.me/?text=${encodeURIComponent(text)}`,
                "_blank",
                "noopener,noreferrer",
              );
            }}
            className="tap inline-flex items-center gap-2 rounded-md border border-input px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
          >
            <Share2 className="size-4" aria-hidden="true" />
            {t("verify.shareWhatsApp")}
          </button>
          {result.demo_story && (
            <DemoStorySection key={result.demo_story.video_id} story={result.demo_story} />
          )}
          {detailsError && (
            <p
              role="alert"
              className="rounded-lg border border-destructive/40 p-4 text-danger-text"
            >
              {t("verify.detailsError")}
            </p>
          )}

          {/* Link to associated product in shop if found */}
          {matchingProduct && (
            <div className="village-wall-card uneven-corners p-5 flex flex-col sm:flex-row items-center justify-between gap-4 bg-primary/5 border border-primary/20">
              <div className="flex items-center gap-3">
                <span
                  className="flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground font-heading text-lg font-bold"
                  aria-hidden="true"
                >
                  {(matchingArtisan?.display_name ?? result.artisan ?? "?")
                    .trim()
                    .charAt(0)
                    .toLocaleUpperCase()}
                </span>
                <div>
                  <span className="text-xs font-semibold text-muted-foreground">
                    {result.artisan ?? matchingArtisan?.display_name}
                  </span>
                  <p className="font-heading text-lg text-foreground font-semibold">
                    {matchingProduct.title}
                  </p>
                </div>
              </div>

              <Link
                to="/shop/$id"
                params={{ id: matchingProduct.id }}
                className="tap inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground uneven-corners-sm hover:bg-primary/90"
              >
                <span>{t("verify.viewProduct")}</span>
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
          )}
        </div>
      )}

      <TriangleMotifBand height={14} variant="serrated" className="opacity-75" />
    </div>
  );
}
