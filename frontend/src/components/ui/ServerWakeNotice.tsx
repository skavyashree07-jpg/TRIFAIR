import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { USE_REAL_API } from "@/api";

export function ServerWakeNotice() {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!USE_REAL_API) return;
    const timer = window.setTimeout(() => setVisible(true), 1200);
    return () => window.clearTimeout(timer);
  }, []);

  return visible ? (
    <p role="status" className="text-center text-sm font-medium text-muted-foreground">
      {t("verify.wakingServer")}
    </p>
  ) : null;
}
