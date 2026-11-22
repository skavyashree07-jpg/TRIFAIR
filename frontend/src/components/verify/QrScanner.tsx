import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Camera, CameraOff } from "lucide-react";

type NativeBarcodeDetector = {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
};
type NativeBarcodeDetectorConstructor = new (options: {
  formats: string[];
}) => NativeBarcodeDetector;

function tokenFromValue(value: string) {
  try {
    const url = new URL(value);
    const match = url.pathname.match(/\/verify\/([^/]+)\/?$/);
    if (match?.[1]) return decodeURIComponent(match[1]);
  } catch {
    return value.trim();
  }
  return value.trim();
}

export function QrScanner({ onDetected }: { onDetected: (token: string) => void }) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!active) return;
    const video = videoRef.current;
    const Detector = (window as Window & { BarcodeDetector?: NativeBarcodeDetectorConstructor })
      .BarcodeDetector;
    if (!Detector) {
      setError(t("verify.cameraUnsupported"));
      setActive(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(t("verify.cameraUnsupported"));
      setActive(false);
      return;
    }

    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let scanning = false;
    let disposed = false;

    navigator.mediaDevices
      .getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" } } })
      .then(async (cameraStream) => {
        if (disposed) {
          cameraStream.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = cameraStream;
        if (!video) throw new Error("Camera preview is unavailable");
        video.srcObject = cameraStream;
        await video.play();
        const detector = new Detector({ formats: ["qr_code"] });
        timer = window.setInterval(async () => {
          if (scanning || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
          scanning = true;
          try {
            const codes = await detector.detect(video);
            const rawValue = codes[0]?.rawValue;
            if (rawValue) {
              onDetected(tokenFromValue(rawValue));
              setActive(false);
            }
          } catch (scanError) {
            console.error("Could not read QR code from camera frame:", scanError);
            setError(t("verify.cameraScanError"));
            setActive(false);
          } finally {
            scanning = false;
          }
        }, 300);
      })
      .catch((cameraError: unknown) => {
        if (disposed) return;
        console.error("Could not start QR scanner:", cameraError);
        setError(t("verify.cameraError"));
        setActive(false);
      });

    return () => {
      disposed = true;
      if (timer !== undefined) window.clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
      if (video) video.srcObject = null;
    };
  }, [active, onDetected, t]);

  return (
    <div className="space-y-3">
      {active ? (
        <div className="space-y-3">
          <video
            ref={videoRef}
            className="aspect-video w-full rounded-lg bg-muted object-cover"
            autoPlay
            muted
            playsInline
            aria-label={t("verify.cameraPreview")}
          />
          <button
            type="button"
            onClick={() => setActive(false)}
            className="tap inline-flex items-center gap-2 rounded-md border border-input px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
          >
            <CameraOff className="size-4" aria-hidden="true" />
            {t("verify.stopCamera")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setError("");
            setActive(true);
          }}
          className="tap inline-flex items-center gap-2 rounded-md border border-input px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
        >
          <Camera className="size-4" aria-hidden="true" />
          {t("verify.scanWithCamera")}
        </button>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger-text">
          {error}
        </p>
      )}
    </div>
  );
}
