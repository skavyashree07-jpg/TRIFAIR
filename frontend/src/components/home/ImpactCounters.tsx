import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatPrice, getImpactSummary, type ImpactSummary } from "@/api";

export function ImpactCounters() {
  const { t, i18n } = useTranslation();
  const [impact, setImpact] = useState<ImpactSummary | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    getImpactSummary()
      .then((summary) => {
        if (active) setImpact(summary);
      })
      .catch((reason: unknown) => {
        console.error("Could not load aggregate impact:", reason);
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section aria-labelledby="impact-title" className="village-wall-card uneven-corners p-6 sm:p-8">
      <h2 id="impact-title" className="font-heading text-2xl text-foreground">
        {t("pages.home.impactTitle")}
      </h2>
      {impact ? (
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <article className="rounded-lg border border-border bg-background p-4">
            <p className="text-sm text-muted-foreground">{t("pages.home.paidImpact")}</p>
            <strong className="mt-1 block text-2xl">
              {formatPrice(impact.artisan_earnings_paid, i18n.language)}
            </strong>
          </article>
          <article className="rounded-lg border border-border bg-background p-4">
            <p className="text-sm text-muted-foreground">{t("pages.home.artisanImpact")}</p>
            <strong className="mt-1 block text-2xl">{impact.artisans_supported}</strong>
          </article>
        </div>
      ) : (
        <p role="status" aria-busy={!error} className="mt-3 text-sm text-muted-foreground">
          {error ? t("pages.home.impactUnavailable") : t("pages.home.impactLoading")}
        </p>
      )}
      <p className="mt-3 text-xs text-muted-foreground">{t("pages.home.impactDisclaimer")}</p>
    </section>
  );
}
