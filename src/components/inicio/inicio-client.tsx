"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarDays, Flame, ListTodo, Plus, Sparkles, UserPlus, type LucideIcon } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Pagina } from "@/components/ventas/ui";
import { cn } from "@/lib/utils";
import { useEvents } from "@/components/use-events";
import { Derivadas } from "./derivadas";
import { LeadsCalientes, NuevasParaVos, useIconosDeOrigen } from "./oportunidades-de-inicio";
import { TuDia } from "./tu-dia";
import { TuSemana } from "./tu-semana";
import { VentanasPorCerrar, VisitasDeHoy } from "./visitas-de-hoy";
import { useVocabulario } from "@/components/vocabulario";
import { enFrase, estadoVisible, nombreEstado } from "@/lib/vocabulario";
import { colorDeEtapa } from "@/lib/colores-etapa";
import { TareasWidget } from "./tareas-widget";
import { DERIVADA_URGENTE_MIN, fechaLarga, hace, linksPara, saludo, type InicioDto } from "@/lib/inicio";

/** La hora (0–23) en la zona del negocio. */
function horaEn(zona: string): number {
  try {
    const h = new Intl.DateTimeFormat("es-AR", { hour: "numeric", hourCycle: "h23", timeZone: zona }).format(new Date());
    return Number.parseInt(h, 10);
  } catch {
    return new Date().getHours();
  }
}

function horaCorta(iso: string, zona: string): string {
  try {
    return new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zona }).format(
      new Date(iso)
    );
  } catch {
    return iso.slice(11, 16);
  }
}

type Tono = "brand" | "info" | "success" | "warning" | "danger";
const TONO: Record<Tono, string> = {
  brand: "bg-brand-tint text-brand-ink",
  info: "bg-info-tint text-info-text",
  success: "bg-success-tint text-success-text",
  warning: "bg-warning-tint text-warning-text",
  danger: "bg-danger-tint text-danger-text",
};

function Tarjeta({
  titulo,
  icono: Icono,
  tono,
  numero,
  contexto,
  contextoUrgente,
  boton,
}: {
  titulo: string;
  icono: LucideIcon;
  tono: Tono;
  numero: number;
  contexto: React.ReactNode;
  contextoUrgente?: boolean;
  boton?: { texto: string; href: string; filtro: string };
}) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
      <header className="flex items-center justify-between gap-2">
        <h3 className="text-[13.5px] font-semibold text-text-2">{titulo}</h3>
        <span className={cn("grid size-8 place-items-center rounded-lg", TONO[tono])}>
          <Icono className="size-4" strokeWidth={1.9} />
        </span>
      </header>
      <p className="font-mono text-[34px] font-bold leading-none tracking-tight">{numero}</p>
      <p className={cn("min-h-[2.5em] text-[12.5px]", contextoUrgente ? "font-medium text-danger-text" : "text-text-3")}>
        {contexto}
      </p>
      {boton && (
        <div className="mt-auto space-y-1">
          <Link href={boton.href} className={cn(buttonVariants({ size: "sm", variant: "secondary" }), "w-full")}>
            {boton.texto}
          </Link>
          <p className="truncate text-[11px] text-text-3" title={`Se abre filtrado: ${boton.filtro}`}>
            Se abre filtrado: {boton.filtro}
          </p>
        </div>
      )}
    </section>
  );
}

/**
 * Inicio del vendedor: qué tiene que atender hoy quien entra. Se refresca al
 * volver a la pestaña y cada minuto.
 */
export function InicioClient() {
  const voc = useVocabulario();
  // 071 — «Leads calientes» es la etapa Visitó: si esta instancia no la usa, no hay bloque.
  const conCalientes = estadoVisible(voc, "visito");
  const [datos, setDatos] = useState<InicioDto | null>(null);
  const [error, setError] = useState(false);

  /** «Ver como» (solo admin): de quién es el Inicio que se ve; null = el propio. */
  const [verComo, setVerComo] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    const res = await fetch(`/api/inicio?usuario=${encodeURIComponent(verComo ?? "me")}`).catch(() => null);
    if (!res?.ok) {
      setError(true);
      return;
    }
    setError(false);
    setDatos((await res.json()) as InicioDto);
  }, [verComo]);

  useEffect(() => {
    void cargar();
    const cada = window.setInterval(() => void cargar(), 60_000);
    const alVolver = () => {
      if (document.visibilityState === "visible") void cargar();
    };
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      window.clearInterval(cada);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [cargar]);

  // Derivaciones nuevas o tomadas por otra persona entran por el bus en vivo
  // (agrupadas: una ráfaga de eventos es una sola recarga).
  const espera = useRef<number | null>(null);
  const recargarPronto = useCallback(() => {
    if (espera.current) window.clearTimeout(espera.current);
    espera.current = window.setTimeout(() => void cargar(), 1500);
  }, [cargar]);
  useEvents({ onConversationUpdated: recargarPronto, onBookingUpdated: recargarPronto });

  const iconos = useIconosDeOrigen();
  const c = datos?.contadores;
  const nombre = datos?.usuario.nombre.trim().split(/\s+/)[0] ?? "";
  const titulo = !c
    ? "Inicio"
    : verComo
      ? `Inicio de ${datos?.usuario.nombre ?? ""}`
      : `${saludo(horaEn(c.zona))}${nombre ? `, ${nombre}` : ""}`;
  const links = linksPara(verComo);
  const yo = datos?.usuario.nombre ?? "vos";
  const esperaMin = c?.derivadaMasViejaAt ? (Date.now() - Date.parse(c.derivadaMasViejaAt)) / 60_000 : 0;

  // Cambios 23/11, punto 7 — Un cliente que eligió sus bloques ve el Inicio nuevo.
  const bloques = voc.inicio.bloques;
  if (bloques) {
    const verComoSelect = datos?.admin && datos.equipo.length > 1 && (
      <Select
        aria-label="Ver el Inicio de"
        value={verComo ?? ""}
        onValueChange={(v) => setVerComo(v || null)}
        className="h-8 w-auto min-w-[170px] text-[13px]"
      >
        <option value="">Ver como: yo</option>
        {datos.equipo
          .filter((m) => m.userId !== datos.sesion)
          .map((m) => (
            <option key={m.userId} value={m.userId}>
              Ver como: {m.nombre}
            </option>
          ))}
      </Select>
    );
    const responsable = verComo ? encodeURIComponent(verComo) : "me";
    return (
      <div className="h-full overflow-y-auto px-4 py-5 sm:px-8 sm:py-7">
        <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[14px] text-text-3">{c ? fechaLarga(c.hoy) : " "}</p>
            <h1 className="text-[36px] font-[750] leading-tight tracking-tight">{titulo}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {bloques.includes("etapas") && datos?.etapas && (
              <div className="flex divide-x divide-border rounded-xl border border-border bg-card">
                {(["recibido", "en_charlas", "conoce_informacion", "visito"] as const)
                  .filter((e) => estadoVisible(voc, e))
                  .map((e) => (
                    <Link
                      key={e}
                      href={`/oportunidades?responsable=${responsable}&estado=${e}`}
                      className="px-4 py-2 text-center hover:bg-subtle"
                    >
                      <span className="block text-[22px] font-bold leading-tight tabular-nums">{datos.etapas?.[e] ?? 0}</span>
                      <span className="inline-flex items-center gap-1 text-[11.5px] text-text-3">
                        <span className="size-1.5 rounded-full" style={{ background: colorDeEtapa(e).solido }} />
                        {nombreEstado(voc, e)}
                      </span>
                    </Link>
                  ))}
              </div>
            )}
            {verComoSelect}
            <Link href="/oportunidades?nueva=1" className={buttonVariants({ size: "sm" })}>
              <Plus className="h-4 w-4" strokeWidth={1.8} />
              Agregar {enFrase(voc.singular)}
            </Link>
          </div>
        </header>
        {error && !datos && <p className="text-sm text-text-3">No se pudo cargar el Inicio. Probá de nuevo en un rato.</p>}
        {!error && !c && <p className="text-sm text-text-3">Cargando…</p>}
        {c && datos && (
          <div className="space-y-[var(--hueco)]">
            {bloques.map((b) => {
              switch (b) {
                case "tareas":
                  return datos.widget && datos.hoy ? (
                    <TareasWidget key={b} items={datos.widget} hoy={datos.hoy} zona={c.zona} agente={datos.agente} onCambio={() => void cargar()} />
                  ) : null;
                case "derivadas":
                  return <Derivadas key={b} derivadas={datos.derivadas} total={c.derivadas} agente={datos.agente} onCambio={() => void cargar()} />;
                case "nuevas":
                  return <NuevasParaVos key={b} lista={datos.nuevas} total={c.nuevas} href={links.nuevas} iconos={iconos} />;
                case "calientes":
                  return conCalientes ? (
                    <LeadsCalientes key={b} lista={datos.calientes} total={c.calientes} href={links.calientes} iconos={iconos} zona={c.zona} />
                  ) : null;
                case "visitas":
                  return <VisitasDeHoy key={b} visitas={datos.visitas} agente={datos.agente} zona={c.zona} onCambio={() => void cargar()} />;
                case "tu_dia":
                  return <TuDia key={b} items={datos.tuDia} zona={c.zona} onCambio={() => void cargar()} />;
                case "ventanas":
                  return <VentanasPorCerrar key={b} ventanas={datos.ventanas} />;
                case "semana":
                  return <TuSemana key={b} semana={datos.semana} />;
                default:
                  return null;
              }
            })}
          </div>
        )}
      </div>
    );
  }

  return (
    <Pagina
      titulo={titulo}
      detalle={c ? fechaLarga(c.hoy) : undefined}
      accion={
        <div className="flex flex-wrap items-center gap-2">
          {datos?.admin && datos.equipo.length > 1 && (
            <Select
              aria-label="Ver el Inicio de"
              value={verComo ?? ""}
              onValueChange={(v) => setVerComo(v || null)}
              className="h-8 w-auto min-w-[170px] text-[13px]"
            >
              <option value="">Ver como: yo</option>
              {datos.equipo
                .filter((m) => m.userId !== datos.sesion)
                .map((m) => (
                  <option key={m.userId} value={m.userId}>
                    Ver como: {m.nombre}
                  </option>
                ))}
            </Select>
          )}
          <Link href="/oportunidades?nueva=1" className={buttonVariants({ size: "sm" })}>
            <Plus className="h-4 w-4" strokeWidth={1.8} />
            Agregar {enFrase(voc.singular)}
          </Link>
        </div>
      }
    >
      {error && !datos && <p className="text-sm text-text-3">No se pudo cargar el Inicio. Probá de nuevo en un rato.</p>}
      {!error && !c && <p className="text-sm text-text-3">Cargando…</p>}
      {c && datos && (
        <div className="grid gap-[var(--hueco)] [grid-template-columns:repeat(auto-fit,minmax(210px,1fr))]">
          <Tarjeta
            titulo="Nuevas para vos"
            icono={UserPlus}
            tono="brand"
            numero={c.nuevas}
            contexto="Asignadas a vos y sin primer contacto"
            boton={{
              texto: `Revisar en ${voc.plural}`,
              href: links.nuevas,
              filtro: `Responsable ${yo} · Sin primer contacto`,
            }}
          />
          <Tarjeta
            titulo="Tareas de hoy"
            icono={ListTodo}
            tono="info"
            numero={c.tareasHoy}
            contexto={
              c.tareasVencidas > 0
                ? `${c.tareasVencidas} ${c.tareasVencidas === 1 ? "vencida" : "vencidas"} de días anteriores`
                : "Ninguna vencida"
            }
            contextoUrgente={c.tareasVencidas > 0}
            boton={{
              texto: "Revisar en Tareas",
              href: links.tareas,
              filtro: `Responsable ${yo} · Realizar · hasta hoy`,
            }}
          />
          <Tarjeta
            titulo="Visitas de hoy"
            icono={CalendarDays}
            tono="success"
            numero={c.visitasHoy}
            contexto={
              [
                c.proximaVisita
                  ? `Próxima: ${horaCorta(c.proximaVisita.at, c.zona)}${c.proximaVisita.contacto ? ` · ${c.proximaVisita.contacto}` : ""}`
                  : c.visitasHoy > 0
                    ? "No quedan más por hoy"
                    : "Sin visitas para hoy",
                c.visitasSinConfirmar > 0 ? `${c.visitasSinConfirmar} sin confirmar` : null,
              ]
                .filter(Boolean)
                .join(" · ")
            }
            boton={{
              texto: "Ver la agenda",
              href: links.visitas,
              filtro: "Citas · hoy",
            }}
          />
          <Tarjeta
            titulo={`Derivadas por ${datos.agente}`}
            icono={Sparkles}
            tono="warning"
            numero={c.derivadas}
            contexto={
              c.derivadaMasViejaAt
                ? `Del equipo · la más vieja espera hace ${hace(c.derivadaMasViejaAt)}`
                : "Del equipo · ninguna esperando"
            }
            contextoUrgente={esperaMin > DERIVADA_URGENTE_MIN}
            boton={{
              texto: "Revisar en la Bandeja",
              href: links.derivadas,
              filtro: "Derivadas sin tomar",
            }}
          />
          {conCalientes && (
          <Tarjeta
            titulo="Leads calientes"
            icono={Flame}
            tono="danger"
            numero={c.calientes}
            contexto="Ya visitaron y siguen abiertas"
            boton={{
              texto: `Revisar en ${voc.plural}`,
              href: links.calientes,
              filtro: `Responsable ${yo} · Estado: Visitó`,
            }}
          />
          )}
        </div>
      )}
      {c && datos && (
        <div className="mt-[var(--hueco)] grid items-start gap-[var(--hueco)] lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-[var(--hueco)]">
            <Derivadas
              derivadas={datos.derivadas}
              total={c.derivadas}
              agente={datos.agente}
              onCambio={() => void cargar()}
            />
            <NuevasParaVos lista={datos.nuevas} total={c.nuevas} href={links.nuevas} iconos={iconos} />
            {conCalientes && (
              <LeadsCalientes
                lista={datos.calientes}
                total={c.calientes}
                href={links.calientes}
                iconos={iconos}
                zona={c.zona}
              />
            )}
          </div>
          <div className="space-y-[var(--hueco)]">
            <VisitasDeHoy visitas={datos.visitas} agente={datos.agente} zona={c.zona} onCambio={() => void cargar()} />
            <TuDia items={datos.tuDia} zona={c.zona} onCambio={() => void cargar()} />
            <VentanasPorCerrar ventanas={datos.ventanas} />
            <TuSemana semana={datos.semana} />
          </div>
        </div>
      )}
    </Pagina>
  );
}
