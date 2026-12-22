import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  BookOpen,
  Gift,
  Heart,
  Share2,
  ShoppingCart,
  Sparkles,
  User,
} from "lucide-react";
import {
  getProduct,
  getArtisan,
  getCraft,
  priceCalc,
  type Product,
  type Artisan,
  type Craft,
} from "@/api";
import { PriceBar } from "@/components/PriceBar";
import { CraftArtwork } from "@/components/art/CraftArtwork";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { QrPassportPanel } from "@/components/shop/QrPassportPanel";
import { TriangleMotifBand } from "@/components/art/TriangleMotifBand";
import { ServerWakeNotice } from "@/components/ui/ServerWakeNotice";
import { recordProductView } from "@/lib/saved-products";
import { RecentlyViewed } from "@/components/shop/ProductShelf";
import { addToCart, toggleSavedProduct, useSavedProducts } from "@/lib/commerce-store";

export const Route = createFileRoute("/shop/$id")({
  head: () => ({
    meta: [
      { title: "Craft Details | TRIFAIR" },
      {
        name: "description",
        content: "Sample tribal craft with transparent price breakdown and verified provenance.",
      },
      { property: "og:title", content: "Craft Details | TRIFAIR" },
      {
        property: "og:description",
        content: "Sample tribal craft with transparent price breakdown and verified provenance.",
      },
    ],
  }),
  component: ProductPage,
});

export function CraftSymbolChips({ symbols }: { symbols: Craft["symbols"] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {symbols.map((symbol) =>
        typeof symbol === "string" ? (
          <span
            key={symbol}
            className="px-2.5 py-1 text-xs rounded bg-muted text-muted-foreground font-medium"
          >
            {symbol}
          </span>
        ) : (
          <span
            key={symbol.name}
            title={symbol.meaning}
            className="px-2.5 py-1 text-xs rounded bg-muted text-muted-foreground font-medium"
          >
            {symbol.name}
          </span>
        ),
      )}
    </div>
  );
}

export function ProductPage() {
  const { id } = Route.useParams();
  const { t } = useTranslation();
  const saved = useSavedProducts();

  const [product, setProduct] = useState<Product | null>(null);
  const [artisan, setArtisan] = useState<Artisan | null>(null);
  const [craft, setCraft] = useState<Craft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [hours, setHours] = useState(1);
  const [rate, setRate] = useState(100);
  const [addedToCart, setAddedToCart] = useState(false);
  const isSample = product
    ? (product.sample ?? product.labels?.includes("sample") ?? false)
    : false;

  useEffect(() => {
    let active = true;
    getProduct(id)
      .then(async (prod) => {
        if (!active) return;
        if (!prod) {
          setLoading(false);
          return;
        }
        setProduct(prod);
        setLoadError(false);
        recordProductView(prod.id);
        setHours(prod.hours);
        setRate(prod.rate);

        const [art, crf] = await Promise.all([
          getArtisan(prod.artisan_id),
          getCraft(prod.craft_id),
        ]);

        if (active) {
          setArtisan(art);
          setCraft(crf);
          setLoading(false);
        }
      })
      .catch((err) => {
        console.error("Failed to load product details:", err);
        if (active) {
          setLoadError(true);
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [id]);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse" aria-busy="true">
        <ServerWakeNotice />
        <div className="h-6 w-32 bg-muted rounded" />
        <div className="h-64 bg-muted/50 rounded-2xl uneven-corners" />
        <div className="h-48 bg-muted/40 rounded-2xl uneven-corners" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        role="alert"
        className="village-wall-card uneven-corners text-center p-12 space-y-4 max-w-xl mx-auto"
      >
        <h1 className="font-heading text-3xl text-foreground">{t("pages.error.title")}</h1>
        <p className="text-muted-foreground">{t("shop.loadError")}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="tap inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground uneven-corners-sm"
        >
          {t("shop.tryAgain")}
        </button>
      </div>
    );
  }

  if (!product) {
    return (
      <div className="village-wall-card uneven-corners text-center p-12 space-y-4 max-w-xl mx-auto">
        <h1 className="font-heading text-3xl text-foreground">{t("product.notFoundTitle")}</h1>
        <p className="text-muted-foreground">{t("product.notFoundDesc")}</p>
        <Link
          to="/shop"
          className="tap inline-flex items-center gap-2 rounded-xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground uneven-corners-sm"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>{t("product.backToShop")}</span>
        </Link>
      </div>
    );
  }

  const priceResult = priceCalc({
    materials: product.materials,
    hours,
    rate,
    ngo: product.ngo_cost,
    shipping: product.shipping,
    fee: product.platform_fee,
  });
  const publicVideos = (product.media ?? []).filter(
    (item) =>
      item.media_type === "video" &&
      item.status === "ACTIVE" &&
      item.consent_status === "consented",
  );

  return (
    <div className="space-y-10">
      {/* Back button */}
      <div>
        <Link
          to="/shop"
          className="tap inline-flex items-center gap-2 text-sm font-semibold text-foreground hover:text-accent-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>{t("product.backToShop")}</span>
        </Link>
      </div>

      {/* Main product header layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left column: Visual + Details */}
        <div className="lg:col-span-7 space-y-6">
          <div className="aspect-[4/3] overflow-hidden rounded-xl border border-border/80 bg-muted/40">
            {product.images?.[0] ? (
              <img
                src={product.images[0]}
                alt={product.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <CraftArtwork craftId={product.craft_id} title={product.title} />
            )}
          </div>
          <div className="village-wall-card uneven-corners p-6 sm:p-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 pb-4">
              {craft && (
                <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                  {craft.name} &bull; {craft.region}
                </span>
              )}
              <StatusBadge status={product.status} />
              {isSample && (
                <span className="rounded-md border border-border bg-secondary/80 px-2 py-0.5 text-xs font-semibold text-secondary-foreground">
                  {t("shop.sampleBadge")}
                </span>
              )}
            </div>

            <h1 className="font-heading text-3xl sm:text-4xl text-foreground">{product.title}</h1>

            {product.images?.[0] && (
              <img
                src={product.images[0]}
                alt={product.title}
                className="max-h-[28rem] w-full rounded-lg object-cover"
                loading="lazy"
                decoding="async"
              />
            )}

            <p className="text-base sm:text-lg text-muted-foreground leading-relaxed">
              {product.description}
            </p>

            {publicVideos.map((item) => (
              <video
                key={item.id}
                aria-label={item.alt_text}
                className="max-h-[32rem] w-full rounded-lg bg-muted"
                controls
                preload="metadata"
                src={item.url}
              >
                {item.alt_text}
              </video>
            ))}

            <div className="flex flex-wrap gap-3 pt-2">
              {product.status === "VERIFIED" && (
                <button
                  type="button"
                  onClick={() => {
                    addToCart(product.id);
                    setAddedToCart(true);
                  }}
                  className="tap inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground"
                >
                  <ShoppingCart aria-hidden className="size-4" />
                  {addedToCart ? t("product.addedToCart") : t("product.addToDemoCart")}
                </button>
              )}
              {addedToCart && (
                <Link
                  to="/cart"
                  className="tap inline-flex items-center rounded-md text-sm font-semibold text-primary underline underline-offset-4"
                >
                  {t("product.reviewCart")}
                </Link>
              )}
              <button
                type="button"
                onClick={() => toggleSavedProduct(product.id)}
                aria-pressed={saved.includes(product.id)}
                className={`tap inline-flex items-center gap-2 rounded-lg border px-5 py-2.5 text-sm font-semibold ${saved.includes(product.id) ? "border-primary bg-primary/10 text-primary" : "border-input bg-background text-foreground hover:bg-muted"}`}
              >
                <Heart
                  aria-hidden
                  className="size-4"
                  fill={saved.includes(product.id) ? "currentColor" : "none"}
                />
                {saved.includes(product.id) ? "Saved" : "Save craft"}
              </button>
            </div>

            {/* Labels / Tags */}
            {product.labels && product.labels.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <span className="text-xs font-semibold text-muted-foreground">
                  {t("product.labelsHeading")}:
                </span>
                {product.labels.map((lbl) => (
                  <span
                    key={lbl}
                    className="px-2.5 py-1 text-xs rounded-md bg-secondary text-secondary-foreground font-medium"
                  >
                    #{lbl}
                  </span>
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => {
                  const text = `${product.title} on TRIFAIR: ${window.location.href}`;
                  window.open(
                    `https://wa.me/?text=${encodeURIComponent(text)}`,
                    "_blank",
                    "noopener,noreferrer",
                  );
                }}
                className="tap inline-flex items-center gap-2 rounded-md border border-input px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
              >
                <Share2 className="size-4" aria-hidden="true" />
                {t("product.shareWhatsApp")}
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="tap inline-flex items-center gap-2 rounded-md border border-input px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-muted"
              >
                <Gift className="size-4" aria-hidden="true" />
                {t("product.printGiftCard")}
              </button>
            </div>
            <aside className="gift-story-card hidden rounded-lg border border-border bg-background p-6">
              <p className="text-sm font-semibold text-muted-foreground">
                {t("product.giftCardLabel")}
              </p>
              <h2 className="mt-2 font-heading text-2xl">{product.title}</h2>
              <p className="mt-2">
                {artisan?.display_name} {artisan?.village ? `(${artisan.village})` : ""}
              </p>
              <p className="mt-4 text-sm">{artisan?.story || product.description}</p>
              <p className="mt-4 text-xs text-muted-foreground">
                {t("product.giftCardDisclaimer")}
              </p>
            </aside>
          </div>

          {/* Artisan & Community Story Section */}
          {artisan && (
            <section
              aria-labelledby="artisan-story-heading"
              className="village-wall-card uneven-corners p-6 sm:p-8 space-y-4 border-l-4 border-l-accent"
            >
              <div className="flex items-center gap-2">
                <div
                  aria-hidden="true"
                  className="size-9 rounded-lg bg-accent/20 text-accent-foreground flex items-center justify-center font-bold"
                >
                  <User className="size-5" />
                </div>
                <div>
                  <h2 id="artisan-story-heading" className="font-heading text-2xl text-foreground">
                    {t("product.artisanHeading")}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {artisan.display_name} &bull; {artisan.village} ({t("product.endorsedBy")}:{" "}
                    {artisan.endorsed_by})
                  </p>
                </div>
              </div>

              <blockquote className="text-base text-foreground/90 italic leading-relaxed border-l-2 border-border pl-4">
                "{artisan.story}"
              </blockquote>
            </section>
          )}

          {/* Heritage & Craft Context */}
          {craft && (
            <section
              aria-labelledby="craft-heritage-heading"
              className="village-wall-card uneven-corners p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <BookOpen className="size-5 text-primary" aria-hidden="true" />
                <h2 id="craft-heritage-heading" className="font-heading text-xl text-foreground">
                  {t("product.craftHeading")}: {craft.name}
                </h2>
              </div>

              <p className="text-sm text-muted-foreground leading-relaxed">{craft.history}</p>

              {craft.symbols && craft.symbols.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-border/60">
                  <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                    <Sparkles className="size-3.5 text-accent" aria-hidden="true" />
                    <span>{t("product.symbolsHeading")}</span>
                  </span>
                  <CraftSymbolChips symbols={craft.symbols} />
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right column: QR Passport Panel */}
        <div className="lg:col-span-5 space-y-6">
          <QrPassportPanel product={product} />
        </div>
      </div>

      <TriangleMotifBand height={16} variant="alternating" />

      {/* "Where every rupee goes" PriceBar Section */}
      <section aria-labelledby="product-price-breakdown-heading" className="space-y-4">
        <h2 id="product-price-breakdown-heading" className="font-heading text-3xl text-foreground">
          {t("product.priceHeading")}
        </h2>
        <p className="rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
          {product.labels.includes("sample")
            ? "Illustrative demonstration breakdown. The values use recorded sample product fields and the TRIFAIR price calculation; they are not a claim of real artisan wages or real-world sales."
            : "Recorded product price breakdown calculated by TRIFAIR. Review provenance before purchase."}
        </p>
        <div className="village-wall-card grid gap-5 p-5 sm:grid-cols-2">
          <div className="space-y-2">
            <label
              htmlFor="product-hours"
              className="flex justify-between gap-3 text-sm font-semibold text-foreground"
            >
              <span>{t("product.hoursSlider")}</span>
              <span>{hours}</span>
            </label>
            <input
              id="product-hours"
              type="range"
              min="1"
              max="40"
              step="1"
              value={hours}
              onChange={(event) => setHours(Number(event.target.value))}
              className="w-full accent-primary"
            />
          </div>
          <div className="space-y-2">
            <label
              htmlFor="product-rate"
              className="flex justify-between gap-3 text-sm font-semibold text-foreground"
            >
              <span>{t("product.rateSlider")}</span>
              <span>{rate}</span>
            </label>
            <input
              id="product-rate"
              type="range"
              min="50"
              max="300"
              step="10"
              value={rate}
              onChange={(event) => setRate(Number(event.target.value))}
              className="w-full accent-primary"
            />
          </div>
          <p className="text-xs text-muted-foreground sm:col-span-2">
            {t("product.sliderDemoNote")}
          </p>
        </div>
        <PriceBar price={priceResult} hours={hours} rate={rate} />
      </section>
      <RecentlyViewed currentProductId={product.id} />
    </div>
  );
}
