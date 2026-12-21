import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { ArrowRight, QrCode, ShieldCheck } from "lucide-react";
import { generateProductQrSvg } from "@/components/shop/CraftQrTag";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { Product } from "@/types";

export interface QrPassportPanelProps {
  product: Product;
  className?: string;
}

export function QrPassportPanel({ product, className = "" }: QrPassportPanelProps) {
  const { t } = useTranslation();
  const [qrSvg, setQrSvg] = useState("");
  const [qrError, setQrError] = useState(false);
  const hasQrToken = typeof product.qr_token === "string" && product.qr_token.trim().length > 0;

  useEffect(() => {
    let active = true;
    setQrSvg("");
    setQrError(false);
    if (!hasQrToken)
      return () => {
        active = false;
      };

    void generateProductQrSvg(product.qr_token)
      .then((svg) => {
        if (active) setQrSvg(svg);
      })
      .catch((error: unknown) => {
        console.error("Could not generate product QR code:", error);
        if (active) setQrError(true);
      });

    return () => {
      active = false;
    };
  }, [hasQrToken, product.qr_token]);

  return (
    <aside
      aria-labelledby="qr-passport-heading"
      className={`village-wall-card uneven-corners p-6 space-y-5 border-2 border-primary/20 bg-card ${className}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <QrCode className="size-5 text-primary" aria-hidden="true" />
            <h3 id="qr-passport-heading" className="font-heading text-xl text-foreground">
              {t("product.qrPassportHeading")}
            </h3>
          </div>
          <p className="text-xs text-muted-foreground">{t("product.qrPassportDesc")}</p>
        </div>
        <StatusBadge status={product.status} />
      </div>

      <section
        aria-labelledby="product-authenticity-qr-heading"
        className="space-y-3 border-t border-border/60 pt-4"
      >
        <h4 id="product-authenticity-qr-heading" className="font-heading text-lg text-foreground">
          Product Authenticity QR
        </h4>
        <p className="text-sm text-muted-foreground">
          Scan this QR code to verify the product&apos;s origin and authenticity.
        </p>
        {!hasQrToken ? (
          <p
            role="alert"
            className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground"
          >
            QR verification is not available for this product yet.
          </p>
        ) : qrError ? (
          <p
            role="alert"
            className="rounded-lg border border-dashed border-border p-4 text-sm text-danger-text"
          >
            {t("product.qrError")}
          </p>
        ) : qrSvg ? (
          <div
            className="mx-auto flex max-w-56 items-center justify-center rounded-xl border border-border bg-white p-3"
            role="img"
            aria-label={`Product authenticity QR for ${product.title}`}
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
        ) : (
          <div
            className="mx-auto h-56 w-56 animate-pulse rounded-xl border border-border bg-muted"
            aria-busy="true"
            aria-label="Generating product QR code"
          />
        )}
        <p className="text-xs text-muted-foreground text-center">{t("product.qrScanHint")}</p>
      </section>

      {hasQrToken && (
        <div className="rounded-xl border border-dashed border-primary/40 bg-background/80 p-4 space-y-2">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block">
            {t("product.tokenCode")}
          </span>
          <div className="flex items-center justify-between gap-2 font-mono text-lg font-bold text-foreground">
            <span>{product.qr_token}</span>
            <span
              aria-hidden="true"
              className="flex size-7 items-center justify-center rounded-md bg-primary/10 text-primary"
            >
              <ShieldCheck className="size-4" />
            </span>
          </div>
        </div>
      )}

      {product.verified_by && (
        <div className="text-xs text-muted-foreground space-y-1 border-t border-border/60 pt-3">
          <div className="flex justify-between">
            <span>{t("verify.ngoLabel")}:</span>
            <span className="font-medium text-foreground">{product.verified_by}</span>
          </div>
          {product.verified_on && (
            <div className="flex justify-between">
              <span>{t("verify.dateLabel")}:</span>
              <span className="font-medium text-foreground">{product.verified_on}</span>
            </div>
          )}
        </div>
      )}

      {hasQrToken && (
        <Link
          to="/verify/$token"
          params={{ token: product.qr_token }}
          className="tap w-full inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground uneven-corners-sm transition-all hover:bg-primary/90 shadow-sm"
        >
          <span>{t("product.verifyButton")}</span>
          <ArrowRight className="size-4" aria-hidden="true" />
        </Link>
      )}
    </aside>
  );
}
