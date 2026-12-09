import { SettingsNav } from "@/components/settings/settings-nav";
import { soloGestionEnPagina } from "@/server/auth/solo-admin";
import { agendaEnabled } from "@/server/agenda/flag";
import { reservasEnabled } from "@/server/reservas/flag";
import { turnosEnabled } from "@/server/turnos/flag";
import { atribucionEnabled } from "@/server/attribution/flag";
import { leadsWebEnabled } from "@/server/leads-web/flag";
import { isChannelEnabled } from "@/server/channels/enabled";

// La bandera se lee en cada petición: si esto se resolviera al construir, la
// imagen quedaría con la agenda apagada para siempre y encenderla en la
// plataforma no haría nada.
export const dynamic = "force-dynamic";

export default async function SettingsLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // Visibilidad por rol: Configuración es del admin; v11, el rol de gestión ve
  // solo lo operativo (cada página de lo demás lo devuelve a la Bandeja).
  const role = await soloGestionEnPagina();
  return (
    <div className="flex h-full flex-col">
      <header className="border-b px-4 py-3 sm:px-6 sm:py-4">
        <h2 className="text-[17px] font-bold tracking-tight">Configuración</h2>
      </header>
      {/* En móvil las pestañas van arriba (en fila), no como columna lateral. */}
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <SettingsNav
          role={role}
          agenda={agendaEnabled()}
          reservas={reservasEnabled()}
          turnos={turnosEnabled()}
          atribucion={atribucionEnabled()}
          leadsWeb={leadsWebEnabled()}
          instagram={isChannelEnabled("instagram")}
          messenger={isChannelEnabled("messenger")}
          tiktok={isChannelEnabled("tiktok")}
        />
        <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">{children}</div>
      </div>
    </div>
  );
}
