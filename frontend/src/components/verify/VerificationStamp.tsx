import { useTranslation } from "react-i18next";
import { ShieldCheck, Clock, AlertTriangle, MapPin, Building2, Calendar, Tag } from "lucide-react";
import { Link } from "@tanstack/react-router";
import type { VerifyResult, VerifyState } from "@/types";
import { CraftArtwork } from "@/components/art/CraftArtwork";

export interface VerificationStampProps {
  result: VerifyResult;
  token: string;
  craftName?: string | null;
  className?: string;
}

export function VerificationStamp({
  result,
  token,
  craftName,
  className = "",
}: VerificationStampProps) {
  const { t, i18n } = useTranslation();
  const {
    state,
    artisan,
    village,
    ngo,
    verified_on,
    labels,
    product_id,
    product_name,
    product_images,
    product_media,
    product_craft_id,
    made_on,
    hours_worked,
  } = result;

  const stampConfigs: Record<
    VerifyState,
    {
      icon: typeof ShieldCheck;
      stampBorder: string;
      stampBg: string;
      stampText: string;
      titleKey: string;
      descKey: string;
    }
  > = {
    DRAFT: {
      icon: Clock,
      stampBorder: "border-4 border-border border-dashed",
      stampBg: "bg-muted",
      stampText: "text-muted-foreground",
      titleKey: "status.stampDRAFT",
      descKey: "status.descDRAFT",
    },
    VERIFIED: {
      icon: ShieldCheck,
      stampBorder: "border-4 border-success/80 border-double",
      stampBg: "bg-success/10",
      stampText: "text-success-text",
      titleKey: "status.stampVERIFIED",
      descKey: "status.descVERIFIED",
    },
    PENDING: {
      icon: Clock,
      stampBorder: "border-4 border-accent/90 border-dashed",
      stampBg: "bg-accent/10",
      stampText: "text-foreground",
      titleKey: "status.stampPENDING",
      descKey: "status.descPENDING",
    },
    REVOKED: {
      icon: AlertTriangle,
      stampBorder: "border-4 border-destructive/90 border-solid",
      stampBg: "bg-destructive/10",
      stampText: "text-danger-text",
      titleKey: "status.stampREVOKED",
      descKey: "status.descREVOKED",
    },
    REPORTED: {
      icon: AlertTriangle,
      stampBorder: "border-4 border-destructive/90 border-dashed",
      stampBg: "bg-destructive/10",
      stampText: "text-danger-text",
      titleKey: "status.stampREPORTED",
      descKey: "status.descREPORTED",
    },
    NOT_FOUND: {
      icon: AlertTriangle,
      stampBorder: "border-4 border-destructive/90 border-solid",
      stampBg: "bg-destructive/10",
      stampText: "text-danger-text",
      titleKey: "status.stampNOT_FOUND",
      descKey: "status.descNOT_FOUND",
    },
    EXPIRED: {
      icon: AlertTriangle,
      stampBorder: "border-4 border-destructive/90 border-solid",
      stampBg: "bg-destructive/10",
      stampText: "text-danger-text",
      titleKey: "status.stampEXPIRED",
      descKey: "status.descEXPIRED",
    },
  };

  const config = stampConfigs[state] ?? stampConfigs.NOT_FOUND;
  const Icon = config.icon;
  const stampTitle = t(config.titleKey);
  const oneLineExplanation = result.reported_fake
    ? t("status.descCONFIRMED_FAKE")
    : result.message || t(config.descKey);

  return (
    <div
      role="region"
      aria-labelledby="stamp-result-heading"
      className={`village-wall-card uneven-corners p-6 md:p-8 space-y-6 ${className}`}
    >
      {/* Screen reader live announcement */}
      <div className="sr-only" aria-live="polite" role="status">
        {t("verify.srResultAnnounce", {
          state: stampTitle,
          explanation: oneLineExplanation,
        })}
      </div>

      <div className="flex flex-col sm:flex-row items-center sm:items-start justify-between gap-4 border-b border-border pb-4">
        <div>
          <h3 id="stamp-result-heading" className="font-heading text-2xl text-foreground">
            {t("verify.resultHeading")}
          </h3>
          <p className="font-mono text-sm text-muted-foreground mt-0.5">
            {t("verify.inputLabel")}: <span className="font-bold text-foreground">{token}</span>
          </p>
        </div>

        {/* The Official Verification Stamp Element */}
        <div
          role="img"
          aria-label={`${stampTitle}: ${oneLineExplanation}`}
          className={`px-5 py-2.5 rounded-xl uppercase tracking-wider font-heading text-xl sm:text-2xl font-black flex items-center gap-2 transform -rotate-1 select-none ${config.stampBorder} ${config.stampBg} ${config.stampText}`}
        >
          <Icon className="size-6 shrink-0" aria-hidden="true" />
          <span>{stampTitle}</span>
        </div>
      </div>

      {/* One-line explanation (required wording for VERIFIED: "Traced to a verified artisan and NGO.") */}
      <div className="p-4 rounded-xl bg-background/80 border border-border/70 flex items-start gap-3">
        <Icon className={`size-5 shrink-0 mt-0.5 ${config.stampText}`} aria-hidden="true" />
        <p className="font-semibold text-foreground text-base">{oneLineExplanation}</p>
      </div>

      {/* Provenance Record Details (shown when verified/artisan data exists) */}
      {(artisan ||
        village ||
        ngo ||
        verified_on ||
        product_id ||
        craftName ||
        (labels && labels.length > 0)) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
          {craftName && (
            <div className="flex items-start gap-3 p-3.5 rounded-lg border border-border/80 bg-background/50">
              <Tag className="size-5 text-primary shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="text-xs text-muted-foreground block font-medium">Craft</span>
                <span className="font-semibold text-foreground text-sm sm:text-base">
                  {craftName}
                </span>
              </div>
            </div>
          )}
          {artisan && (
            <div className="flex items-start gap-3 p-3.5 rounded-lg border border-border/80 bg-background/50">
              <span
                aria-hidden="true"
                className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground font-heading text-lg font-bold"
              >
                {artisan.trim().charAt(0).toLocaleUpperCase()}
              </span>
              <div>
                <span className="text-xs text-muted-foreground block font-medium">
                  {t("verify.artisanLabel")}
                </span>
                <span className="font-semibold text-foreground text-sm sm:text-base">
                  {artisan}
                </span>
              </div>
            </div>
          )}

          {village && (
            <div className="flex items-start gap-3 p-3.5 rounded-lg border border-border/80 bg-background/50">
              <MapPin className="size-5 text-primary shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="text-xs text-muted-foreground block font-medium">
                  {t("verify.villageLabel")}
                </span>
                <span className="font-semibold text-foreground text-sm sm:text-base">
                  {village}
                </span>
              </div>
            </div>
          )}

          {ngo && (
            <div className="flex items-start gap-3 p-3.5 rounded-lg border border-border/80 bg-background/50">
              <Building2 className="size-5 text-primary shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="text-xs text-muted-foreground block font-medium">
                  {t("verify.ngoLabel")}
                </span>
                <span className="font-semibold text-foreground text-sm sm:text-base">{ngo}</span>
              </div>
            </div>
          )}

          {verified_on && (
            <div className="flex items-start gap-3 p-3.5 rounded-lg border border-border/80 bg-background/50">
              <Calendar className="size-5 text-primary shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="text-xs text-muted-foreground block font-medium">
                  {t("verify.dateLabel")}
                </span>
                <span className="font-semibold text-foreground text-sm sm:text-base">
                  {verified_on}
                </span>
              </div>
            </div>
          )}

          {product_id && (
            <section className="sm:col-span-2 overflow-hidden rounded-lg border border-border/80 bg-background/50">
              <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_1.2fr]">
                <div className="aspect-[4/3] min-h-40 bg-muted/50 sm:aspect-auto">
                  {product_images?.[0] ? (
                    <img
                      src={product_images[0]}
                      alt={product_name ?? t("verify.productImageAlt")}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <CraftArtwork
                      craftId={product_craft_id ?? ""}
                      title={product_name ?? t("verify.productImageAlt")}
                    />
                  )}
                </div>
                <div className="flex flex-col justify-between gap-5 p-4 sm:p-5">
                  <div className="space-y-4">
                    <div>
                      <span className="text-xs text-muted-foreground block font-medium">
                        {t("verify.productLabel")}
                      </span>
                      <span className="font-heading text-xl font-semibold text-foreground">
                        {product_name ?? t("verify.productUnavailable")}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <span className="text-xs text-muted-foreground block font-medium">
                          {t("verify.madeOnLabel")}
                        </span>
                        <span className="font-semibold text-sm text-foreground">
                          {made_on
                            ? new Intl.DateTimeFormat(i18n.language === "hi" ? "hi-IN" : "en-IN", {
                                dateStyle: "medium",
                                timeZone: "UTC",
                              }).format(new Date(`${made_on}T00:00:00Z`))
                            : t("verify.dateUnavailable")}
                        </span>
                      </div>
                      <div>
                        <span className="text-xs text-muted-foreground block font-medium">
                          {t("verify.hoursWorkedLabel")}
                        </span>
                        <span className="font-semibold text-sm text-foreground">
                          {hours_worked != null
                            ? t("verify.hoursWorkedValue", { count: hours_worked })
                            : t("verify.hoursUnavailable")}
                        </span>
                      </div>
                    </div>
                  </div>
                  <Link
                    to="/shop/$id"
                    params={{ id: product_id }}
                    hash="product-price-breakdown-heading"
                    className="tap inline-flex w-fit items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    {t("verify.priceBreakdownLink")}
                  </Link>
                </div>
              </div>
              {product_media
                ?.filter(
                  (item) => item.media_type === "video" && item.consent_status === "consented",
                )
                .map((item) => (
                  <video
                    key={item.id}
                    aria-label={item.alt_text}
                    className="max-h-[32rem] w-full bg-muted"
                    controls
                    preload="metadata"
                    src={item.url}
                  >
                    {item.alt_text}
                  </video>
                ))}
            </section>
          )}

          {labels && labels.length > 0 && (
            <div className="sm:col-span-2 flex items-center gap-2 p-3 rounded-lg border border-border/80 bg-background/50 flex-wrap">
              <Tag className="size-4 text-muted-foreground" aria-hidden="true" />
              <span className="text-xs text-muted-foreground font-medium">
                {t("verify.labelsLabel")}:
              </span>
              {labels.map((lbl) => (
                <span
                  key={lbl}
                  className="px-2 py-0.5 text-xs rounded bg-secondary text-secondary-foreground font-medium"
                >
                  {lbl}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
