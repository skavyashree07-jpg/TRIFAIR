import { useTranslation } from "react-i18next";

type CraftArtworkProps = {
  craftId: string;
  title: string;
  className?: string;
};

const artworkLabels: Record<string, string> = {
  "craft-warli": "art.warli",
  "craft-gond": "art.gond",
  "craft-dokra": "art.dokra",
  "craft-bodo": "art.bodo",
};

export function CraftArtwork({ craftId, title, className = "" }: CraftArtworkProps) {
  const { t } = useTranslation();
  const normalizedCraftId = craftId.replace(/_/g, "-");
  const labelKey = artworkLabels[normalizedCraftId] ?? "art.label";

  return (
    <svg
      viewBox="0 0 640 400"
      className={`block h-full w-full ${className}`}
      role="img"
      aria-label={t(labelKey, { title })}
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width="640" height="400" fill="var(--background)" />
      {normalizedCraftId === "craft-warli" && (
        <g fill="none" stroke="var(--foreground)" strokeWidth="5" strokeLinecap="round">
          <circle cx="320" cy="185" r="95" stroke="var(--accent)" strokeWidth="3" />
          <circle cx="320" cy="185" r="38" fill="var(--accent)" stroke="none" />
          <path d="M75 328H565M110 350l25-22 25 22 25-22 25 22M430 350l25-22 25 22 25-22 25 22" />
          {[0, 1, 2, 3, 4].map((person) => {
            const x = 170 + person * 75;
            const y = person % 2 === 0 ? 188 : 205;
            return (
              <g key={person}>
                <circle cx={x} cy={y} r="12" fill="var(--foreground)" />
                <path d={`M${x} ${y + 13}v43m0-31-22 15m22-15 22 15m-22 16-17 25m17-25 17 25`} />
              </g>
            );
          })}
        </g>
      )}
      {normalizedCraftId === "craft-gond" && (
        <g>
          <path d="M0 315Q160 250 320 315T640 300v100H0Z" fill="var(--secondary)" />
          <path
            d="M115 315V130m0 45-52-43m52 18 55-55m-55 92 65-19"
            fill="none"
            stroke="var(--primary)"
            strokeWidth="12"
            strokeLinecap="round"
          />
          <circle cx="115" cy="124" r="64" fill="var(--accent)" />
          <g fill="var(--primary)">
            {Array.from({ length: 28 }, (_, index) => {
              const angle = (index / 28) * Math.PI * 2;
              return (
                <circle
                  key={index}
                  cx={115 + Math.cos(angle) * 52}
                  cy={124 + Math.sin(angle) * 52}
                  r="4"
                />
              );
            })}
          </g>
          <path
            d="M340 270c28-68 100-82 149-39-33 0-48 21-55 43 31-13 68 3 82 31-48-13-102-6-176 16Z"
            fill="var(--primary)"
          />
          <circle cx="456" cy="225" r="6" fill="var(--foreground)" />
          <path
            d="m501 238 33 8-29 12m-82 17 21 41m31-46 36 36m-62-46 14 48"
            fill="none"
            stroke="var(--primary)"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <g fill="var(--accent)">
            {Array.from({ length: 22 }, (_, index) => (
              <circle
                key={index}
                cx={344 + (index % 6) * 22}
                cy={276 + Math.floor(index / 6) * 10}
                r="3"
              />
            ))}
          </g>
        </g>
      )}
      {normalizedCraftId === "craft-dokra" && (
        <g stroke="var(--primary)" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round">
          <path
            d="M150 280 178 215l50-18 25-42 38 13 19 43 75 13 40 56-17 30-45-9-33-39-63 7-51 49-46-5-20-33Z"
            fill="var(--accent)"
          />
          <path
            d="m220 197 8-54 32-29 27 9-5 45m100 55 18-61 35-27 21 13-27 36-6 69m-204 5-10 79m72-60 12 60m86-57 14 57m-99-186-8-28m54 86 31 16"
            fill="none"
          />
          <circle cx="244" cy="158" r="7" fill="var(--foreground)" stroke="none" />
          <path d="M183 315h38m-4 0h32m54 0h40m80 0h38" fill="none" strokeWidth="13" />
        </g>
      )}
      {normalizedCraftId === "craft-bodo" && (
        <g>
          <rect x="92" y="58" width="456" height="284" rx="8" fill="var(--secondary)" />
          {Array.from({ length: 9 }, (_, row) => (
            <path
              key={`row-${row}`}
              d={`M108 ${86 + row * 30}H532`}
              stroke={row % 2 === 0 ? "var(--primary)" : "var(--accent)"}
              strokeWidth="9"
            />
          ))}
          {Array.from({ length: 12 }, (_, column) => (
            <path
              key={`column-${column}`}
              d={`M${128 + column * 34} 72v254`}
              stroke={column % 3 === 0 ? "var(--accent)" : "var(--primary)"}
              strokeWidth={column % 3 === 0 ? "7" : "3"}
              opacity=".8"
            />
          ))}
          <path d="m320 95 25 25-25 25-25-25Zm0 105 25 25-25 25-25-25Z" fill="var(--background)" />
        </g>
      )}
      {!artworkLabels[normalizedCraftId] && (
        <g fill="var(--primary)" opacity=".8">
          <circle cx="320" cy="200" r="92" />
          <path d="m320 120 62 80-62 80-62-80Z" fill="var(--accent)" />
        </g>
      )}
    </svg>
  );
}
