"use client";

import { Ban, CalendarSearch, ChevronLeft, ChevronRight, Printer } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { CalendarClock } from "lucide-react";
import { useVocabulario } from "@/components/vocabulario";
import { cn } from "@/lib/utils";
import { nombreConApodo, nombreEstado } from "@/lib/vocabulario";
import {
  aHora,
  colorDe,
  conMayuscula,
  diaCorto,
  diaYMes,
  enZona,
  estiloDeTurno,
  fechaLarga,
  mensajeDe,
  mesEnPalabras,
  sumarDias,
  sumarMeses,
  tinte,
  type BloqueoDia,
  type Dia,
  type Mes,
  type Semana,
  type TurnoDia,
  type Vista,
} from "./agenda-comun";
import { AgendaDia, type PedidoNuevo } from "./agenda-dia";
import { AgendaMes } from "./agenda-mes";
import { AgendaSemana } from "./agenda-semana";
import { ConfirmarMover, DetalleBloqueo, DetalleTurno, NuevoEnAgenda, type Borrador } from "./agenda-ventanas";
import { TurnosDelDia } from "./turnos-del-dia";

/**
 * v11 — La agenda del consultorio: vistas Día, Semana, Mes y Lista, el filtro
 * por doctor, «Próximo turno libre» y «Bloquear horario». La vista y la fecha
 * viven en la dirección (`?vista=semana&fecha=2026-12-03`): recargar no las
 * pierde y se pueden compartir.
 */

const VISTAS: { id: Vista; label: string }[] = [
  { id: "dia", label: "Día" },
  { id: "semana", label: "Semana" },
  { id: "mes", label: "Mes" },
  { id: "lista", label: "Lista" },
];

type Libre = { inicio: string; profesionalId: string; duracionMinutos: number };

export function Agenda() {
  const voc = useVocabulario();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const vista = (VISTAS.some((v) => v.id === params.get("vista")) ? params.get("vista") : "dia") as Vista;
  const fechaPedida = /^\d{4}-\d{2}-\d{2}$/.test(params.get("fecha") ?? "") ? params.get("fecha") : null;

  const [dia, setDia] = useState<Dia | null>(null);
  const [semana, setSemana] = useState<Semana | null>(null);
  const [mes, setMes] = useState<Mes | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [origenes, setOrigenes] = useState<string[]>([]);
  // v2 — Los doctores apagados en los círculos (los demás se ven).
  const [ocultos, setOcultos] = useState<Set<string>>(() => new Set());
  const [turno, setTurno] = useState<TurnoDia | null>(null);
  const [mover, setMover] = useState<{ turno: TurnoDia; desde: number; profesionalId: string } | null>(null);
  const [bloqueo, setBloqueo] = useState<BloqueoDia | null>(null);
  const [borrador, setBorrador] = useState<(Borrador & { soloBloqueo?: boolean }) | null>(null);
  const [proximo, setProximo] = useState(false);
  const [proxDoctor, setProxDoctor] = useState("");
  const [proxTipo, setProxTipo] = useState("");
  const [libres, setLibres] = useState<Libre[] | null>(null);

  const fecha = fechaPedida ?? dia?.hoy ?? null;

  const ir = useCallback(
    (cambio: { vista?: Vista; fecha?: string }) => {
      const q = new URLSearchParams(params.toString());
      if (cambio.vista) q.set("vista", cambio.vista);
      if (cambio.fecha) q.set("fecha", cambio.fecha);
      router.replace(`${pathname}?${q.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );

  const cargar = useCallback(async () => {
    const f = fechaPedida;
    const pedirDia = fetch(`/api/turnos/dia${f ? `?fecha=${f}` : ""}`).catch(() => null);
    const pedirOtra =
      vista === "semana"
        ? fetch(`/api/turnos/semana${f ? `?fecha=${f}` : ""}`).catch(() => null)
        : vista === "mes"
          ? fetch(`/api/turnos/mes${f ? `?mes=${f.slice(0, 7)}` : ""}`).catch(() => null)
          : null;
    const [rDia, rOtra] = await Promise.all([pedirDia, pedirOtra]);
    if (!rDia?.ok) {
      setError(await mensajeDe(rDia, "No se pudo cargar la agenda"));
      return;
    }
    setError(null);
    setDia((await rDia.json()) as Dia);
    if (vista === "semana" && rOtra?.ok) setSemana((await rOtra.json()) as Semana);
    if (vista === "mes" && rOtra?.ok) setMes((await rOtra.json()) as Mes);
  }, [fechaPedida, vista]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/origenes").catch(() => null);
      if (!res?.ok) return;
      const d = (await res.json()) as { origenes: { nombre: string }[] };
      setOrigenes(d.origenes.map((o) => o.nombre));
    })();
  }, []);

  // Próximo turno libre: tres huecos del tipo elegido, con un doctor o con cualquiera.
  const tipoProx = proxTipo || dia?.tipos.find((t) => t.porDefecto)?.id || dia?.tipos[0]?.id || "";
  useEffect(() => {
    if (!proximo || !tipoProx) return;
    let vivo = true;
    setLibres(null);
    void (async () => {
      const q = new URLSearchParams({ tipoId: tipoProx, cuantos: "3" });
      if (proxDoctor) q.set("profesionalId", proxDoctor);
      const res = await fetch(`/api/turnos/proximos?${q}`).catch(() => null);
      const d = res?.ok ? ((await res.json()) as { libres: Libre[] }) : { libres: [] };
      if (vivo) setLibres(d.libres);
    })();
    return () => {
      vivo = false;
    };
  }, [proximo, tipoProx, proxDoctor, dia]);

  const profesionales = useMemo(
    () => (dia?.profesionales ?? []).map((p) => ({ ...p, nombre: nombreConApodo(p.nombre, voc.aliasProfesionales) })),
    [dia, voc.aliasProfesionales],
  );
  const cortos = profesionales.map((p) => ({
    id: p.id,
    nombre: p.nombre,
    activo: p.activo,
    orden: p.orden,
  }));
  const visibles = useMemo(
    () => new Set(profesionales.filter((p) => !ocultos.has(p.id)).map((p) => p.id)),
    [profesionales, ocultos],
  );

  if (error) return <p className="p-6 text-sm text-danger-text">{error}</p>;
  if (!dia || !fecha) return <p className="p-6 text-sm text-text-3">Cargando…</p>;
  const d = dia;
  const zona = d.zonaHoraria;

  const paso = (n: number) => {
    if (vista === "semana") return ir({ fecha: sumarDias(fecha, 7 * n) });
    if (vista === "mes") return ir({ fecha: `${sumarMeses(fecha.slice(0, 7), n)}-01` });
    return ir({ fecha: sumarDias(fecha, n) });
  };
  const titulo =
    vista === "semana" && semana
      ? `Semana del ${diaYMes(semana.desde)} al ${diaYMes(semana.hasta)}`
      : vista === "mes"
        ? mesEnPalabras(fecha.slice(0, 7))
        : fecha === d.hoy
          ? `Hoy, ${fechaLarga(fecha)}`
          : conMayuscula(fechaLarga(fecha));
  const enHoy =
    vista === "semana"
      ? Boolean(semana && d.hoy >= semana.desde && d.hoy <= sumarDias(semana.desde, 6))
      : vista === "mes"
        ? fecha.slice(0, 7) === d.hoy.slice(0, 7)
        : fecha === d.hoy;

  function nuevoDesdeGrilla(p: PedidoNuevo) {
    setBorrador({
      modo: "turno",
      fecha: d.fecha,
      profesionalId: p.profesionalId,
      desde: p.desde,
      hasta: p.hasta,
      tipos: p.tipos,
      sobreturno: p.pisa,
    });
  }

  function nuevoDesdeLibre(l: Libre) {
    const { fecha: f, minutos } = enZona(l.inicio, zona);
    setBorrador({
      modo: "turno",
      fecha: f,
      profesionalId: l.profesionalId,
      desde: minutos,
      hasta: null,
      tipos: [],
      sobreturno: false,
      tipoId: tipoProx,
    });
  }

  const cuandoLibre = (l: Libre) => {
    const { fecha: f, minutos } = enZona(l.inicio, zona);
    const dia =
      f === d.hoy
        ? `Hoy, ${fechaLarga(f).replace(/ de \S+$/, "")}`
        : f === sumarDias(d.hoy, 1)
          ? `Mañana, ${fechaLarga(f).replace(/ de \S+$/, "")}`
          : diaCorto(f);
    return `${dia} · ${aHora(minutos)}`;
  };

  const pildora = (on: boolean) =>
    cn(
      "inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-sm transition-colors",
      on ? "border-foreground bg-foreground text-background" : "border-border-strong bg-card hover:border-foreground",
    );

  // La inicial del doctor, sin el «Dr.» ni la «Dra.». Si dos empiezan igual
  // (Leandro J. y Leandro), dos letras: la del nombre y la que sigue (LJ, LA).
  const palabras = (nombre: string) => nombre.replace(/^Dra?\.\s*/, "").split(/\s+/).filter(Boolean);
  const repetida = (letra: string) => profesionales.filter((p) => palabras(p.nombre)[0]?.charAt(0) === letra).length > 1;
  const inicialDe = (nombre: string) => {
    const [a = "", b = ""] = palabras(nombre);
    return repetida(a.charAt(0)) ? `${a.charAt(0)}${b.charAt(0)}` : a.charAt(0);
  };
  // v2 — El link de la agenda de mañana: si se ve un solo doctor, la de él.
  const soloUno = profesionales.filter((p) => visibles.has(p.id));

  return (
    <div className="flex h-full flex-col">
      {/* v2 — Una sola barra: navegación, vistas y doctores a la izquierda; acciones a la derecha. */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 sm:px-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-full border bg-card p-1">
            <Button variant="ghost" size="icon" aria-label="Anterior" onClick={() => paso(-1)}>
              <ChevronLeft className="size-4" />
            </Button>
            <strong className="min-w-[13rem] text-center text-[15px]">{titulo}</strong>
            <Button variant="ghost" size="icon" aria-label="Siguiente" onClick={() => paso(1)}>
              <ChevronRight className="size-4" />
            </Button>
          </div>
          {!enHoy && (
            <Button variant="outline" size="sm" onClick={() => ir({ fecha: d.hoy })}>
              Hoy
            </Button>
          )}
          <div role="tablist" aria-label="Vista" className="flex gap-0.5 rounded-full border bg-card p-1">
            {VISTAS.map((v) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={vista === v.id}
                onClick={() => ir({ vista: v.id })}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-sm font-semibold",
                  vista === v.id ? "bg-foreground text-background" : "hover:bg-accent",
                )}
              >
                {v.label}
              </button>
            ))}
          </div>
          {profesionales.length > 1 && (
            // Un círculo por doctor con su inicial y su color: prendido se ve su agenda; apagado, gris y fuera de la vista.
            <div role="group" aria-label="Doctores" className="flex items-center gap-1.5">
              {profesionales.map((p) => {
                const on = visibles.has(p.id);
                const color = colorDe(p.orden);
                return (
                  <button
                    key={p.id}
                    type="button"
                    title={`${p.nombre} · ${on ? "se ve" : "oculto"}`}
                    aria-label={`${p.nombre} · ${on ? "se ve" : "oculto"}`}
                    aria-pressed={on}
                    onClick={() =>
                      setOcultos((prev) => {
                        const n = new Set(prev);
                        if (n.has(p.id)) n.delete(p.id);
                        else n.add(p.id);
                        return n;
                      })
                    }
                    className="doc-pl inline-flex h-7 min-w-7 items-center rounded-full text-[12px] font-bold leading-none"
                    style={
                      on
                        ? { background: tinte(color, 16), color, border: `1.5px solid ${color}` }
                        : { background: "var(--bg-subtle)", color: "var(--text-4)", border: "1.5px solid var(--border-strong)" }
                    }
                  >
                    <span>{inicialDe(p.nombre)}</span>
                    <span className="pl-txt">{p.nombre}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            className="plegable"
            aria-label="Próximo turno libre"
            title="Próximo turno libre"
            onClick={() => {
              if (vista !== "dia") ir({ vista: "dia" });
              setProximo((x) => (vista !== "dia" ? true : !x));
            }}
            disabled={!d.tipos.length}
          >
            <CalendarSearch className="size-4 shrink-0" />
            <span className="pl-txt">Próximo turno libre</span>
          </Button>
          <Button
            variant="outline"
            className="plegable"
            aria-label="Bloquear horario"
            title="Bloquear horario"
            onClick={() =>
              setBorrador({
                modo: "bloqueo",
                fecha,
                profesionalId: "",
                desde: 8 * 60,
                hasta: null,
                tipos: [],
                sobreturno: false,
                soloBloqueo: true,
              })
            }
          >
            <Ban className="size-4 shrink-0" />
            <span className="pl-txt">Bloquear horario</span>
          </Button>
          <Link
            href={`/turnos/imprimir?fecha=${sumarDias(d.hoy, 1)}${soloUno.length === 1 ? `&doctor=${soloUno[0]!.id}` : ""}`}
            className={cn(buttonVariants({ variant: "outline" }), "plegable")}
            aria-label="Agenda de mañana"
            title="Agenda de mañana"
          >
            <Printer className="size-4 shrink-0" />
            <span className="pl-txt">Agenda de mañana</span>
          </Link>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
      {proximo && vista === "dia" && (
        <section aria-label="Próximo turno libre" className="space-y-3 rounded-xl border-[1.5px] border-foreground bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <strong className="text-[17px]">Próximo turno libre</strong>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={pildora(proxDoctor === "")} onClick={() => setProxDoctor("")}>
                Cualquiera
              </button>
              {profesionales
                .filter((p) => p.activo)
                .map((p) => (
                  <button key={p.id} type="button" className={pildora(proxDoctor === p.id)} onClick={() => setProxDoctor(p.id)}>
                    {p.nombre}
                  </button>
                ))}
              <span className="mx-1 w-px bg-border" aria-hidden />
              {d.tipos.map((t) => (
                <button key={t.id} type="button" className={pildora(tipoProx === t.id)} onClick={() => setProxTipo(t.id)}>
                  {t.nombre}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-2.5">
            {libres === null ? (
              <p className="text-sm text-text-3">Buscando…</p>
            ) : libres.length === 0 ? (
              <p className="text-sm text-text-3">No hay lugar en los próximos tres meses.</p>
            ) : (
              libres.map((l) => {
                const p = profesionales.find((x) => x.id === l.profesionalId);
                return (
                  <button
                    key={`${l.inicio}-${l.profesionalId}`}
                    type="button"
                    onClick={() => nuevoDesdeLibre(l)}
                    className="flex min-h-16 flex-col items-start gap-1 rounded-xl border bg-subtle px-3.5 py-3 text-left hover:border-foreground"
                  >
                    <strong className="text-base">{cuandoLibre(l)}</strong>
                    <span className="text-[13.5px] text-text-3">
                      {p?.nombre} · {l.duracionMinutos} min · Dar este turno
                    </span>
                  </button>
                );
              })
            )}
          </div>
          <p className="text-[13px] text-text-3">
            Respeta el horario de cada doctor, los bloqueos y que el turno entero entre antes del cierre.
          </p>
        </section>
      )}

      {!profesionales.length ? (
        <EmptyState
          icon={CalendarClock}
          title="Todavía no hay profesionales"
          description="Cargá los profesionales, sus horarios y los tipos de consulta en Configuración → Turnos."
        />
      ) : visibles.size === 0 ? (
        <p className="rounded-xl border border-dashed border-border-strong p-6 text-center text-sm text-text-3">
          No hay doctores elegidos. Tocá un círculo para ver su agenda.
        </p>
      ) : vista === "dia" ? (
        <AgendaDia
          dia={d}
          visibles={profesionales.filter((p) => visibles.has(p.id))}
          elegido={turno?.id ?? null}
          onTurno={setTurno}
          onBloqueo={setBloqueo}
          onNuevo={nuevoDesdeGrilla}
          onMover={(t, desde, profesionalId) => setMover({ turno: t, desde, profesionalId })}
        />
      ) : vista === "semana" ? (
        semana ? (
          <AgendaSemana semana={semana} visibles={visibles} onDia={(f) => ir({ vista: "dia", fecha: f })} />
        ) : (
          <p className="text-sm text-text-3">Cargando…</p>
        )
      ) : vista === "mes" ? (
        mes ? (
          <AgendaMes mes={mes} visibles={visibles} onDia={(f) => ir({ vista: "dia", fecha: f })} />
        ) : (
          <p className="text-sm text-text-3">Cargando…</p>
        )
      ) : (
        <TurnosDelDia fecha={fecha} embebido visibles={visibles} onTurno={setTurno} />
      )}

      {vista === "dia" && visibles.size > 0 && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border bg-card px-4 py-3 text-[13.5px]">
          <strong>Referencias</strong>
          <span className="text-text-3">
            Tocá un turno para ver su detalle y arrastralo para cambiarle el horario. Para un sobreturno o un bloqueo, arrastrá desde un hueco o desde la franja libre a la derecha.
          </span>
          {[
            { estado: "visito", texto: nombreEstado(voc, "visito"), orden: 0 },
            ...profesionales.map((p) => ({
              estado: "reservo",
              texto: `${nombreEstado(voc, "reservo")} · ${p.nombre}`,
              orden: p.orden,
            })),
            { estado: "compro", texto: nombreEstado(voc, "compro"), orden: 0 },
            {
              estado: "no_calificado",
              texto: "Ausente",
              orden: 0,
            },
          ].map((r) => (
            <span key={r.texto} className="flex items-center gap-2">
              <span className="h-3.5 w-[18px] rounded" style={estiloDeTurno(r.estado, colorDe(r.orden))} />
              {r.texto}
            </span>
          ))}
          <span className="text-text-3">{nombreEstado(voc, "perdido")} libera el horario y no se ve en la grilla.</span>
        </div>
      )}

      {turno && (
        <DetalleTurno turno={turno} fecha={d.fecha} zona={zona} profesionales={cortos} tipos={d.tipos} onCerrar={() => setTurno(null)} onCambio={cargar} />
      )}
      {mover && (
        <ConfirmarMover
          turno={mover.turno}
          desde={mover.desde}
          profesional={profesionales.find((p) => p.id === mover.profesionalId && p.id !== mover.turno.profesionalId) ?? null}
          fecha={d.fecha}
          zona={zona}
          onCerrar={() => setMover(null)}
          onCambio={cargar}
        />
      )}
      {bloqueo && <DetalleBloqueo bloqueo={bloqueo} zona={zona} onCerrar={() => setBloqueo(null)} onCambio={cargar} />}
      {borrador && (
        <NuevoEnAgenda
          borrador={borrador}
          soloBloqueo={borrador.soloBloqueo}
          zona={zona}
          tipos={d.tipos}
          profesionales={cortos}
          origenes={origenes}
          onCerrar={() => setBorrador(null)}
          onListo={async (f) => {
            setProximo(false);
            if (vista === "dia" && f !== fecha) ir({ fecha: f });
            else await cargar();
          }}
        />
      )}
      </div>
    </div>
  );
}
