import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import type { Craft } from "@/types";

const markerPositions: Record<string, { x: number; y: number; label: string }> = {
  "craft-warli": { x: 126, y: 242, label: "W" },
  "craft-gond": { x: 194, y: 201, label: "G" },
  "craft-dokra": { x: 247, y: 247, label: "D" },
  "craft-bodo": { x: 373, y: 129, label: "B" },
};

export function CraftRegionMap({ crafts }: { crafts: Craft[] }) {
  const { t } = useTranslation();

  return (
    <section
      aria-labelledby="craft-region-map-heading"
      className="village-wall-card grid gap-6 p-5 sm:p-7 lg:grid-cols-[1.1fr_1fr]"
    >
      <div className="space-y-2">
        <h2 id="craft-region-map-heading" className="font-heading text-2xl text-foreground">
          {t("culture.regionMapTitle")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("culture.regionMapNote")}</p>
        <svg
          viewBox="0 0 460 400"
          className="mx-auto max-h-96 w-full"
          role="img"
          aria-label={t("culture.regionMapAlt")}
        >
          <path
            d="m193 32 41 13 27 23 14 31 36 8 25 29-8 26 29 20-12 30 18 29-24 23-8 39-27 21-19 42-23 23-18-27-13-41-22-21-9-33-29-21-13-30-28-18-17-31-18-19 14-27 19-9 12-24 21-13 22-6 15-24Z"
            fill="var(--secondary)"
            stroke="var(--primary)"
            strokeWidth="4"
            strokeLinejoin="round"
          />
          <path
            d="m343 153 38-18 25 8-12 18-31 6"
            fill="var(--secondary)"
            stroke="var(--primary)"
            strokeWidth="4"
          />
          {crafts.map((craft) => {
            const marker =
              markerPositions[craft.id] ?? markerPositions[craft.id.replace(/_/g, "-")];
            if (!marker) return null;
            return (
              <g key={craft.id} transform={`translate(${marker.x} ${marker.y})`}>
                <circle r="17" fill="var(--accent)" stroke="var(--foreground)" strokeWidth="3" />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="var(--foreground)"
                  fontSize="16"
                  fontWeight="700"
                >
                  {marker.label}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <ul className="grid content-center gap-2 sm:grid-cols-2 lg:grid-cols-1">
        {crafts.map((craft) => (
          <li key={craft.id}>
            <Link
              to="/culture/$id"
              params={{ id: craft.id }}
              className="tap flex items-center gap-3 rounded-lg border border-border px-3 py-3 hover:bg-muted"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-accent-foreground">
                {(markerPositions[craft.id] ?? markerPositions[craft.id.replace(/_/g, "-")])
                  ?.label ?? "•"}
              </span>
              <span>
                <span className="block font-semibold text-foreground">{craft.name}</span>
                <span className="block text-xs text-muted-foreground">{craft.region}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
