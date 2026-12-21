import { createFileRoute } from "@tanstack/react-router";
import { DataManagementStudio } from "@/components/portal/DataManagementStudio";

export const Route = createFileRoute("/artisan/studio")({
  head: () => ({ meta: [{ title: "Product and Media Studio | TRIFAIR Artisan" }] }),
  component: () => <DataManagementStudio role="artisan" />,
});
