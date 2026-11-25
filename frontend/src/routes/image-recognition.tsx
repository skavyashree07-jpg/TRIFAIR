import { createFileRoute, Link } from "@tanstack/react-router";
import ImageRecognition from "@/components/ai/ImageRecognition";

export const Route = createFileRoute("/image-recognition")({
  head: () => ({ meta: [{ title: "AI Image Recognition | TRIFAIR" }] }),
  component: () => (
    <div className="space-y-8">
      <header>
        <p className="text-sm font-semibold text-primary">Recognition support</p>
        <h1 className="mt-2 font-heading text-4xl">Craft image recognition</h1>
        <p className="mt-3 max-w-2xl text-muted-foreground">
          Upload and analyze an image with the configured authenticated vision provider. Predictions
          support human review and are not proof of origin.
        </p>
        <Link
          to="/operations"
          className="mt-4 inline-block rounded-lg border border-input px-4 py-2 text-sm font-semibold"
        >
          Sign in to the operations portal
        </Link>
      </header>
      <ImageRecognition />
    </div>
  ),
});
