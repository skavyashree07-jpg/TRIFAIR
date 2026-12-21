import { createFileRoute } from "@tanstack/react-router";
import { DataManagementStudio } from "@/components/portal/DataManagementStudio";

export const Route = createFileRoute("/ngo/studio")({
  head: () => ({ meta: [{ title: "Data Management | TRIFAIR NGO" }] }),
  component: () => <DataManagementStudio role="ngo" />,
});
