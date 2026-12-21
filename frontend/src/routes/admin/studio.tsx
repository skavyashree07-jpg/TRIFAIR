import { createFileRoute } from "@tanstack/react-router";
import { DataManagementStudio } from "@/components/portal/DataManagementStudio";

export const Route = createFileRoute("/admin/studio")({
  head: () => ({ meta: [{ title: "Data Management | TRIFAIR Admin" }] }),
  component: () => <DataManagementStudio role="admin" />,
});
