import { QuickRepliesClient } from "@/components/settings/quick-replies-client";
import { turnosEnabled } from "@/server/turnos/flag";

export const dynamic = "force-dynamic";

export default function QuickRepliesSettingsPage() {
  return <QuickRepliesClient turnos={turnosEnabled()} />;
}
