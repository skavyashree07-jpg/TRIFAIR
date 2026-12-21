import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Printer } from "lucide-react";
import type { ProductStatus } from "@/types";

export interface CraftQrTagProps {
  productId: string;
  productName: string;
  craftName?: string | null;
  artisanName?: string | null;
  qrToken?: string | null;
  status: ProductStatus;
  className?: string;
}

export function getProductVerificationUrl(
  qrToken: string,
  frontendBaseUrl: string | null = null,
) {
  const path = `verify/${encodeURIComponent(qrToken)}`;
  if (!frontendBaseUrl) return `/${path}`;
  return new URL(`${frontendBaseUrl.replace(/\/?$/, "/")}${path}`).toString();
}

export function getPublicFrontendBaseUrl(
  origin: string | null = null,
): string | null {
  const configured =
    (import.meta.env["VITE_PUBLIC_FRONTEND_URL"] as string | undefined)?.trim()
    || (import.meta.env["VITE_PUBLIC_SITE_URL"] as string | undefined)?.trim();
  if (configured) return configured.replace(/\/$/, "");
  const appBasePath = import.meta.env.BASE_URL || "/";
  if (!origin) return null;
  return new URL(appBasePath.replace(/^\//, ""), `${origin.replace(/\/$/, "")}/`).toString().replace(/\/$/, "");
}

export async function generateProductQrSvg(qrToken: string): Promise<string> {
  const origin =
    typeof window === "undefined" ? null : window.location.origin;
  const publicBaseUrl = getPublicFrontendBaseUrl(origin);
  const url = getProductVerificationUrl(qrToken, publicBaseUrl);
  return QRCode.toString(url, {
    type: "svg",
    width: 320,
    margin: 1,
    errorCorrectionLevel: "M",
  });
}

export function CraftQrTag({
  productId,
  productName,
  craftName,
  artisanName,
  qrToken,
  status,
  className = "",
}: CraftQrTagProps) {
  const [qrSvg, setQrSvg] = useState("");
  const [error, setError] = useState<string | null>(null);
  const normalizedCraftName =
    craftName?.trim() || "Not available";
  const normalizedArtisanName =
    artisanName?.trim() || "Not available";
  const normalizedProductName =
    productName?.trim() || "Not available";

  const statusLabel =
    status === "VERIFIED"
      ? "Verified"
      : status === "REVOKED"
        ? "Revoked"
        : "Pending";

  useEffect(() => {
    let active = true;
    setError(null);
    setQrSvg("");

    if (!qrToken) return () => {
      active = false;
    };

    void generateProductQrSvg(qrToken)
      .then((svg) => {
        if (active) setQrSvg(svg);
      })
      .catch(() => {
        if (active) setError("The QR code could not be generated.");
      });

    return () => {
      active = false;
    };
  }, [qrToken]);

  const printDisabled = !qrToken || !qrSvg;

  return (
    <section
      className={`craft-qr-tag-shell village-wall-card uneven-corners p-5 space-y-4 ${className}`}
      aria-label={`Printable craft tag for ${normalizedProductName}`}
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Craft verification tag
          </p>
          <p className="text-sm text-muted-foreground">
            Status: <strong>{statusLabel}</strong>
          </p>
        </div>
        <button
          type="button"
          className="btn primary craft-qr-print-button"
          disabled={printDisabled}
          onClick={() => window.print()}
        >
          <Printer aria-hidden className="size-4" />
          Print QR Tag
        </button>
      </div>

      {!qrToken ? (
        <p role="alert" className="notice">
          This product does not have a QR token yet. It cannot receive a verification tag.
        </p>
      ) : error ? (
        <p role="alert" className="notice">
          {error}
        </p>
      ) : (
        <article
          className="craft-qr-tag-print-area mx-auto max-w-sm border border-black bg-white p-5 text-black"
          data-status={status}
        >
          <div className="border-b border-black pb-3 text-center">
            <strong className="block text-xl">TRIFAIR</strong>
            <span className="text-xs">
              {status === "VERIFIED"
                ? "Verified authenticity provenance"
                : status === "REVOKED"
                  ? "Verification revoked - authenticity cannot be relied upon"
                  : "Verification pending - authenticity not yet confirmed"}
            </span>
          </div>
          <div className="craft-qr-tag-content grid items-center gap-4 py-4">
            <div
              className="craft-qr-tag-code aspect-square"
              role="img"
              aria-label={`QR code for ${normalizedProductName}`}
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
            <div className="space-y-1 text-sm">
              <strong className="block text-base">{normalizedProductName}</strong>
              <span className="block">Craft: {normalizedCraftName}</span>
              <span className="block">Artisan: {normalizedArtisanName}</span>
              <span className="block text-xs">Product ID: {productId || "Not available"}</span>
              <span className="block text-xs font-semibold">Verification status: {statusLabel}</span>
            </div>
          </div>
          <p className="border-t border-black pt-3 text-xs text-center">
            Scan to check product origin and verification status.
          </p>
        </article>
      )}
    </section>
  );
}
