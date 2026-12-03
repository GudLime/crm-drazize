"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  CalendarDays,
  ChevronDown,
  ListTodo,
  Mail,
  Phone,
  Plus,
  Rows3,
  Send,
  Users,
  X,
  ClipboardList,
  Lock,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAvisoGuardado } from "@/components/ui/aviso-guardado";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";
import { WhatsAppLogo } from "@/components/whatsapp-logo";
import { VentanaTarea } from "./ventana-tarea";
import type { FormaDeVer } from "@/lib/oportunidades-lista";
import { agruparTareas, fechaPropuesta, grupoConAlta, type GrupoTarea } from "@/lib/tareas-grupos";
import { cn } from "@/lib/utils";
import { enCincoMinutos } from "@/components/ui/calendario";
import { TIPOS_TAREA, estadosDeTipo, etiqueta } from "@/lib/ventas";
import { ResultadoLlamada } from "./resultado-llamada";
import { BookingsClient } from "@/components/bookings/bookings-client";
import { SelectorColumnasTabla, TablaConfigurable, usePrefTabla, type ColumnaTabla } from "@/components/ui/tabla-configurable";
import type { CalendarView } from "@/lib/time/calendar";
import type { WeeklyHours } from "@/server/agenda/settings";
import type { OportunidadDto, TareaDto } from "@/server/ventas";
import { SelectorDeForma } from "./oportunidades-vistas";
import { PildoraEdificio } from "./pildora-edificio";
import { Acciones, Campo, EstadoPill, Ficha, Pagina, fechaVisible, grilla, mensajeDe } from "./ui";

/**
 * Tareas (rediseño, PR 6): Lista, Mosaico y Calendario (v3: sin Pipeline,
 * cada tipo tiene sus estados); filtros de estado (Pendientes por defecto ·
 * No atendió · Programadas · Hechas · Todas), responsables con
 * avatares, y agrupación por fecha (Sin fecha arriba, Vencidas, Hoy, Mañana,
 * Esta semana, Más adelante, Anteriores plegado) con «+» para crear una
 * tarea ya fechada.
 */

type Contacto = { id: string; name: string | null; phone: string | null };
type Miembro = { userId: string; nombre: string };

type Formulario = {
  titulo: string;
  tipo: string;
  estado: string;
  fecha: string;
  comentarios: string;
  contactId: string;
  oportunidadId: string;
  responsableId: string;
};

const vacio: Formulario = {
  titulo: "",
  tipo: "llamada",
  estado: "realizar",
  fecha: "",
  comentarios: "",
  contactId: "",
  oportunidadId: "",
  responsableId: "",
};

type FiltroEstado = "realizar" | "no_responde" | "programado" | "todas" | "listo";
/** v3 — Cada tipo nombra sus estados; los filtros usan el nombre común. */
const FILTROS: { value: FiltroEstado; label: string }[] = [
  { value: "realizar", label: "Pendientes" },
  { value: "no_responde", label: "No atendió" },
  { value: "programado", label: "Programadas" },
  { value: "listo", label: "Hechas" },
  { value: "todas", label: "Todas" },
];

const SIN = "sin";
/** 0054 — Los tipos que ahora son citas de la Agenda. */
const ES_CITA = new Set<string>(["visita", "reunion"]);

/**
 * Inicio — Filtros temporales que llegan por el link
 * (`/tareas?responsable=me&estado=realizar&tipo=visita,reunion&desde=hoy&hasta=hoy`).
 * No se guardan: se ven arriba con una ✕ para sacarlos.
 */
type Temporal = { tipos: string[]; desde: string | null; hasta: string | null };

/** «hoy» o AAAA-MM-DD → AAAA-MM-DD (en la hora de quien mira). */
function diaDe(valor: string | null): string | null {
  if (!valor) return null;
  if (valor === "hoy") return diaLocal(new Date());
  return /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : null;
}

function diaLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function leerTemporal(params: URLSearchParams): {
  estado: FiltroEstado | null;
  responsableYo: boolean;
  /** «Ver como» desde Inicio: el id de otra persona (solo lo aplica un admin). */
  responsableId: string | null;
  temporal: Temporal | null;
} {
  const estado = params.get("estado");
  const tipos = (params.get("tipo") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const desde = diaDe(params.get("desde"));
  const hasta = diaDe(params.get("hasta"));
  return {
    estado: FILTROS.some((f) => f.value === estado) ? (estado as FiltroEstado) : null,
    responsableYo: params.get("responsable") === "me" || params.get("responsable") === "yo",
    responsableId:
      params.get("responsable") && !["me", "yo"].includes(params.get("responsable")!) ? params.get("responsable") : null,
    temporal: tipos.length || desde || hasta ? { tipos, desde, hasta } : null,
  };
}

function cumpleTemporal(t: { tipo: string; fecha: string | null }, f: Temporal): boolean {
  if (f.tipos.length && !f.tipos.includes(t.tipo)) return false;
  if (f.desde || f.hasta) {
    if (!t.fecha) return false;
    const dia = diaLocal(new Date(t.fecha));
    if (f.desde && dia < f.desde) return false;
    if (f.hasta && dia > f.hasta) return false;
  }
  return true;
}

function textoTemporal(f: Temporal): string {
  const partes: string[] = [];
  if (f.tipos.length) {
    partes.push(f.tipos.map((x) => TIPOS_TAREA.find((o) => o.value === x)?.label ?? x).join(" y "));
  }
  const hoy = diaLocal(new Date());
  const fecha = (d: string) => (d === hoy ? "hoy" : d.split("-").reverse().join("/"));
  if (f.desde && f.hasta && f.desde === f.hasta) partes.push(fecha(f.desde));
  else if (f.desde && f.hasta) partes.push(`del ${fecha(f.desde)} al ${fecha(f.hasta)}`);
  else if (f.hasta) partes.push(`hasta ${fecha(f.hasta)}`);
  else if (f.desde) partes.push(`desde ${fecha(f.desde)}`);
  return partes.join(" · ");
}
const GUARDADO = "tareas.vista.v1";

/** El ícono de cada tipo, en un cuadradito de color. */
/** 0062 — La tarea la creó la IA al derivar la conversación (dos chispas). */
export function MarcaIa({ agente = "la IA" }: { agente?: string }) {
  return (
    <span
      title={`La creó ${agente} al derivar la conversación`}
      className="grid size-[18px] shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#ede9fe] to-[#e0f2fe] text-[#6d28d9]"
    >
      <Sparkles className="size-2.5" />
    </span>
  );
}

export function IconoTipo({ tipo }: { tipo: string }) {
  const estilo: Record<string, string> = {
    mensaje: "bg-success-tint text-success-text",
    llamada: "bg-info-tint text-info-text",
    visita: "bg-brand-tint text-brand-ink",
    correo: "bg-warning-tint text-warning-text",
    reunion: "bg-muted text-text-2",
    tarea: "bg-muted text-text-2",
  };
  const Icono = { llamada: Phone, visita: CalendarDays, correo: Send, reunion: Users, tarea: ClipboardList }[tipo] ?? Mail;
  return (
    <span className={cn("grid size-7 shrink-0 place-items-center rounded-md", estilo[tipo] ?? "bg-muted text-text-2")}>
      {tipo === "mensaje" ? <WhatsAppLogo className="size-3.5" /> : <Icono className="size-3.5" />}
    </span>
  );
}

function Iniciales({ nombre, className }: { nombre: string; className?: string }) {
  const p = nombre.trim().split(/\s+/);
  return (
    <span
      className={cn(
        "grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-[10px] font-bold text-brand-ink",
        className
      )}
    >
      {((p[0]?.[0] ?? "?") + (p[1]?.[0] ?? "")).toUpperCase()}
    </span>
  );
}

/** Lo que manda /api/tareas: la tarea y si quien mira la puede cambiar. */
type Tarea = TareaDto & { editable?: boolean };

/** Cambios 23/11, punto 2 — Lo que necesita la vista Calendario (lo resuelve el servidor). */
export type CalendarioTareas = {
  agenda: boolean;
  timezone: string;
  weeklyHours: WeeklyHours;
  hoy: string;
  vista: CalendarView | null;
  fecha: string | null;
};

type FormaTareas = FormaDeVer | "calendario";

export function TareasClient({ calendario }: { calendario?: CalendarioTareas }) {
  const avisar = useAvisoGuardado();
  const [filas, setFilas] = useState<Tarea[]>([]);
  const [contactos, setContactos] = useState<Contacto[]>([]);
  const [oportunidades, setOportunidades] = useState<OportunidadDto[]>([]);
  const [equipo, setEquipo] = useState<Miembro[]>([]);
  const [filtro, setFiltro] = useState<FiltroEstado>("realizar");
  const [responsables, setResponsables] = useState<string[]>([]);
  /** Un admin ve las de todos y elige el responsable; un operador, solo lo suyo. */
  const [admin, setAdmin] = useState(false);
  /** Las visitas de otra persona se ven pero no se cambian. */
  const [soloLectura, setSoloLectura] = useState(false);
  /** Inicio — Lo que llegó por el link (se lee una vez, al entrar). */
  const delLink = useRef<ReturnType<typeof leerTemporal> | null>(null);
  const [temporal, setTemporal] = useState<Temporal | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const l = leerTemporal(params);
    delLink.current = l;
    // Inicio — «+ Agregar tarea» llega con `?nueva=1`.
    if (params.get("nueva") === "1") {
      setEditando(null);
      setSoloLectura(false);
      setForm({ ...vacio });
      setError(null);
      setAbierto(true);
      window.history.replaceState(null, "", window.location.pathname);
    }
    if (l.estado) setFiltro(l.estado);
    if (l.temporal) setTemporal(l.temporal);
    if (l.estado || l.temporal || l.responsableYo || l.responsableId) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  const [forma, setForma] = useState<FormaTareas>("lista");
  const [agrupar, setAgrupar] = useState(true);
  const [prefTabla, setPrefTabla] = usePrefTabla("tareas.lista");
  const [plegados, setPlegados] = useState<Partial<Record<GrupoTarea, boolean>>>({});
  const [abierto, setAbierto] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);
  /** v2, punto 2 — La tarea abierta en la ventana de detalle. */
  const [ventana, setVentana] = useState<string | null>(null);
  const [form, setForm] = useState<Formulario>(vacio);
  const [error, setError] = useState<string | null>(null);
  const [listo, setListo] = useState(false);

  // La forma de ver y la agrupación se recuerdan en este navegador.
  useEffect(() => {
    try {
      const g = JSON.parse(window.localStorage.getItem(GUARDADO) ?? "null") as {
        forma?: FormaTareas;
        agrupar?: boolean;
      } | null;
      // `?vista=calendario` (lo que era Citas) manda sobre lo recordado.
      const pedida = new URLSearchParams(window.location.search).get("vista");
      if (pedida === "calendario" && calendario) setForma("calendario");
      // v3 — El Pipeline de Tareas ya no existe: lo recordado vuelve a Lista.
      else if (g?.forma === "pipeline") setForma("lista");
      else if (g?.forma && (g.forma !== "calendario" || calendario)) setForma(g.forma);
      if (typeof g?.agrupar === "boolean") setAgrupar(g.agrupar);
    } catch {
      // sin almacenamiento
    }
  }, []);
  function recordar(cambios: { forma?: FormaTareas; agrupar?: boolean }) {
    try {
      window.localStorage.setItem(GUARDADO, JSON.stringify({ forma, agrupar, ...cambios }));
    } catch {
      // sin almacenamiento
    }
  }

  const cargar = useCallback(async () => {
    const res = await fetch("/api/tareas").catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { tareas: Tarea[] };
    setFilas(data.tareas);
    setListo(true);
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  useEffect(() => {
    void (async () => {
      const [c, o, e] = await Promise.all([
        fetch("/api/contacts").catch(() => null),
        fetch("/api/oportunidades").catch(() => null),
        fetch("/api/equipo").catch(() => null),
      ]);
      if (c?.ok) setContactos(((await c.json()) as { contacts: Contacto[] }).contacts);
      if (o?.ok) setOportunidades(((await o.json()) as { oportunidades: OportunidadDto[] }).oportunidades);
      if (e?.ok) {
        const d = (await e.json()) as { equipo: Miembro[]; yo: string; admin?: boolean };
        setEquipo(d.equipo);
        setAdmin(d.admin === true);
        // El admin arranca viendo lo suyo y lo sin asignar; puede cambiarlo.
        // Desde Inicio («responsable=me»), solo lo suyo.
        if (delLink.current?.responsableYo) setResponsables([d.yo]);
        else if (delLink.current?.responsableId && d.admin === true) setResponsables([delLink.current.responsableId]);
        else if (d.admin === true) setResponsables([d.yo, SIN]);
      }
    })();
  }, []);

  const [pedidoDeBloqueo, setPedidoDeBloqueo] = useState(0);

  function abrirNueva(fecha: string | null = null) {
    setEditando(null);
    setSoloLectura(false);
    // v9 — Sin fecha del calendario, dentro de 5 minutos.
    const cinco = enCincoMinutos();
    setForm({ ...vacio, fecha: fecha ?? `${cinco.fecha}T${cinco.hora}` });
    setError(null);
    setAbierto(true);
  }

  /** v2, punto 2 — Una tarea existente se abre en su ventana de detalle. */
  function abrir(t: Tarea) {
    setAbierto(false);
    setEditando(null);
    setVentana(t.id);
  }

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const oportunidad = oportunidades.find((o) => o.id === form.oportunidadId);
    const res = await fetch(editando ? `/api/tareas/${editando}` : "/api/tareas", {
      method: editando ? "PATCH" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        titulo: form.titulo,
        tipo: form.tipo,
        estado: form.estado,
        fecha: form.fecha || null,
        comentarios: form.comentarios || null,
        contactId: form.contactId || oportunidad?.contactId || null,
        oportunidadId: form.oportunidadId || null,
        ...(admin && equipo.length ? { responsableId: form.responsableId || null } : {}),
      }),
    }).catch(() => null);
    if (!res?.ok) {
      setError(res ? await mensajeDe(res) : "No se pudo guardar");
      return;
    }
    avisar(editando ? "Cambios aplicados" : "Tarea creada");
    setAbierto(false);
    setEditando(null);
    void cargar();
  }

  async function eliminar() {
    if (!editando || !window.confirm("¿Borrar esta tarea?")) return;
    const res = await fetch(`/api/tareas/${editando}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok && res?.status !== 204) {
      setError(res ? await mensajeDe(res) : "No se pudo borrar");
      return;
    }
    avisar("Tarea eliminada");
    setAbierto(false);
    void cargar();
  }

  const ahora = useMemo(() => new Date(), [filas]); // eslint-disable-line react-hooks/exhaustive-deps
  const deResponsable = filas.filter(
    (t) =>
      (!responsables.length || responsables.includes(t.responsableId ?? SIN)) &&
      (!temporal || cumpleTemporal(t, temporal))
  );
  const visibles = filtro === "todas" ? deResponsable : deResponsable.filter((t) => t.estado === filtro);
  const grupos: Grupo[] = agrupar
    ? agruparTareas(visibles, ahora)
    : [{ clave: "todas", titulo: "", plegado: false, tareas: [...visibles].sort((a, b) => (a.fecha ?? "").localeCompare(b.fecha ?? "")) }];
  const plegado = (g: { clave: string; plegado: boolean }) => plegados[g.clave as GrupoTarea] ?? g.plegado;
  const alternar = (clave: string, actual: boolean) => setPlegados((p) => ({ ...p, [clave]: !actual }));

  // v2, punto 5 — La lista como tabla configurable. Con un orden elegido no se agrupa por fecha.
  type FilaTareas = { clase: "grupo"; g: Grupo } | { clase: "tarea"; t: TareaDto };
  const filasTabla: FilaTareas[] =
    agrupar && !prefTabla.orden
      ? grupos.flatMap((g) => [
          { clase: "grupo" as const, g },
          ...(plegado(g) ? [] : g.tareas.map((t) => ({ clase: "tarea" as const, t }))),
        ])
      : grupos.flatMap((g) => g.tareas.map((t) => ({ clase: "tarea" as const, t })));
  const tareaDe = (f: FilaTareas) => (f.clase === "tarea" ? f.t : null);
  const columnasTareas: ColumnaTabla<FilaTareas>[] = [
    {
      clave: "tipo",
      titulo: "Tipo",
      ancho: 140,
      valor: (f) => (tareaDe(f) ? etiqueta(TIPOS_TAREA, tareaDe(f)!.tipo) : null),
      celda: (f) =>
        tareaDe(f) && (
          <span className="inline-flex items-center gap-2">
            <IconoTipo tipo={tareaDe(f)!.tipo} />
            <span className="text-text-2">{etiqueta(TIPOS_TAREA, tareaDe(f)!.tipo)}</span>
          </span>
        ),
    },
    {
      clave: "titulo",
      titulo: "Tarea",
      ancho: 280,
      fija: true,
      valor: (f) => tareaDe(f)?.titulo ?? null,
      celda: (f) =>
        tareaDe(f) && (
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
            {tareaDe(f)!.creadaPor === "ia" && <MarcaIa />}
            <span className="truncate">{tareaDe(f)!.titulo}</span>
          </span>
        ),
    },
    {
      clave: "estado",
      titulo: "Estado",
      ancho: 130,
      valor: (f) => tareaDe(f)?.estado ?? null,
      celda: (f) => tareaDe(f) && <EstadoPill opciones={estadosDeTipo(tareaDe(f)!.tipo)} value={tareaDe(f)!.estado} />,
    },
    {
      clave: "fecha",
      titulo: "Fecha",
      ancho: 170,
      valor: (f) => tareaDe(f)?.fecha ?? null,
      criterioAsc: "más vieja primero",
      criterioDesc: "más nueva primero",
      celda: (f) => tareaDe(f) && <span className="whitespace-nowrap text-text-2">{fechaVisible(tareaDe(f)!.fecha)}</span>,
    },
    { clave: "contacto", titulo: "Contacto", ancho: 170, valor: (f) => tareaDe(f)?.contactoNombre ?? null, celda: (f) => tareaDe(f) && (tareaDe(f)!.contactoNombre || "—") },
    {
      clave: "oportunidad",
      titulo: "Oportunidad",
      ancho: 190,
      valor: (f) => tareaDe(f)?.oportunidadNombre ?? null,
      celda: (f) => {
        const t = tareaDe(f);
        if (!t) return null;
        return t.oportunidadId ? (
          <Link href={`/oportunidades/${t.oportunidadId}`} onClick={(e) => e.stopPropagation()} className="text-brand-ink hover:underline">
            {t.oportunidadNombre ?? "Oportunidad"}
          </Link>
        ) : (
          "—"
        );
      },
    },
    {
      clave: "edificio",
      titulo: "Edificio",
      ancho: 150,
      valor: (f) => tareaDe(f)?.edificio?.nombre ?? null,
      celda: (f) => {
        const t = tareaDe(f);
        if (!t) return null;
        return t.edificio ? <PildoraEdificio nombre={t.edificio.nombre} color={t.edificio.color} /> : "—";
      },
    },
    ...(equipo.length > 0
      ? [
          {
            clave: "responsable",
            titulo: "Responsable",
            ancho: 170,
            valor: (f: FilaTareas) => tareaDe(f)?.responsableNombre ?? null,
            celda: (f: FilaTareas) => {
              const t = tareaDe(f);
              if (!t) return null;
              return t.responsableNombre ? (
                <span className="inline-flex items-center gap-1.5">
                  <Iniciales nombre={t.responsableNombre} />
                  {t.responsableNombre}
                </span>
              ) : (
                <span className="text-text-3">Sin asignar</span>
              );
            },
          },
        ]
      : []),
  ];

  return (
    <Pagina
      titulo="Tareas"
      detalle="Llamadas, visitas y mensajes que hace una persona. La IA no las crea."
      accion={
        <div className="flex flex-wrap items-center gap-2">
          <SelectorDeForma
            forma={forma}
            conCalendario={Boolean(calendario)}
            sinPipeline
            onCambio={(f) => {
              setForma(f);
              recordar({ forma: f });
              const u = new URL(window.location.href);
              if (f === "calendario") u.searchParams.set("vista", "calendario");
              else for (const k of ["vista", "cal", "fecha", "desde", "hasta"]) u.searchParams.delete(k);
              window.history.replaceState(null, "", u.toString());
            }}
          />
          {forma === "calendario" && calendario?.agenda && (
            // v8 — Bloquear es accesorio: al lado de «Nueva tarea», más chico.
            <Button size="sm" variant="ghost" onClick={() => setPedidoDeBloqueo((n) => n + 1)}>
              <Lock className="h-3.5 w-3.5" strokeWidth={1.8} />
              Bloquear horario
            </Button>
          )}
          <Button size="sm" onClick={() => abrirNueva()}>
            <Plus className="h-4 w-4" strokeWidth={1.8} />
            Nueva tarea
          </Button>
        </div>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTROS.map((o) => (
            <Button
              key={o.value}
              type="button"
              size="sm"
              variant={filtro === o.value ? "default" : "secondary"}
              aria-pressed={filtro === o.value}
              onClick={() => setFiltro(o.value)}
            >
              {o.label}
            </Button>
          ))}
        {temporal && (
          <span className="inline-flex items-center rounded-full border border-border bg-card text-[13px]">
            <span className="pl-3 pr-1">
              Filtro: <strong className="font-semibold">{textoTemporal(temporal)}</strong>
            </span>
            <button
              type="button"
              aria-label="Quitar el filtro"
              onClick={() => setTemporal(null)}
              className="grid size-7 place-items-center rounded-r-full text-text-3 hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </span>
        )}
        {admin && equipo.length > 0 && (
          <div role="group" aria-label="Filtrar por responsable" className="ml-1 inline-flex items-center gap-2 border-l border-border pl-3 text-[13px]">
            <span className="text-text-3">Responsable</span>
            <span className="flex -space-x-1">
              {[...equipo.map((m) => ({ id: m.userId, nombre: m.nombre })), { id: SIN, nombre: "Sin asignar" }].map((m) => {
                const on = responsables.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={on}
                    aria-label={m.nombre}
                    title={m.nombre}
                    onClick={() => setResponsables((r) => (on ? r.filter((x) => x !== m.id) : [...r, m.id]))}
                    className={cn(
                      "relative grid size-7 place-items-center rounded-full border-2 border-card transition hover:z-10 hover:-translate-y-0.5",
                      m.id === SIN
                        ? "border-[1.5px] border-dashed border-border-strong bg-card text-text-3"
                        : "bg-brand-soft text-[10.5px] font-bold text-brand-ink",
                      on && "z-10 ring-2 ring-brand",
                      responsables.length > 0 && !on && "opacity-40"
                    )}
                  >
                    {m.id === SIN ? <Users className="size-3.5" /> : <Iniciales nombre={m.nombre} className="size-auto bg-transparent" />}
                  </button>
                );
              })}
            </span>
          </div>
        )}
        <span className="flex-1" />
        {forma === "lista" && (
          <SelectorColumnasTabla columnas={columnasTareas} pref={prefTabla} setPref={setPrefTabla} />
        )}
        {(
          <div role="tablist" aria-label="Agrupar" className="inline-flex gap-0.5 rounded-full bg-muted p-[3px] text-[13px]">
            {(
              [
                [true, "Por fecha", CalendarDays],
                [false, "Sin agrupar", Rows3],
              ] as const
            ).map(([valor, texto, Icono]) => (
              <button
                key={texto}
                type="button"
                role="tab"
                aria-selected={agrupar === valor}
                onClick={() => {
                  setAgrupar(valor);
                  recordar({ agrupar: valor });
                }}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-full px-3 font-medium",
                  agrupar === valor ? "bg-card text-foreground shadow-sm" : "text-text-2 hover:text-foreground"
                )}
              >
                <Icono className="size-3.5" />
                {texto}
              </button>
            ))}
          </div>
        )}
      </div>

      {ventana && <VentanaTarea tareaId={ventana} onCerrar={() => setVentana(null)} onCambio={cargar} />}

      {abierto && (
        <Ficha titulo={soloLectura ? "Visita de otra persona (solo lectura)" : editando ? "Editar tarea" : "Nueva tarea"}>
          {editando && !soloLectura && form.tipo === "llamada" && form.estado === "realizar" && (
            // 0061 — Una llamada se cierra diciendo cómo salió.
            <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg bg-subtle px-3 py-2.5 text-[13px]">
              <span className="font-medium">¿Cómo salió la llamada?</span>
              <ResultadoLlamada
                tareaId={editando}
                oportunidadId={form.oportunidadId || null}
                onListo={async () => {
                  setAbierto(false);
                  await cargar();
                }}
              />
            </div>
          )}
          <form onSubmit={guardar} className={grilla}>
            <fieldset disabled={soloLectura} className="contents">
            <Campo label="Qué hay que hacer" className="sm:col-span-2">
              <Input
                value={form.titulo}
                onChange={(e) => setForm({ ...form, titulo: e.target.value })}
                required
                maxLength={200}
                placeholder="Llamar para coordinar la visita"
              />
            </Campo>
            <Campo label="Tipo">
              <Select value={form.tipo} onValueChange={(tipo) => setForm({ ...form, tipo })}>
                {/* 0054 — Visita y Reunión son citas (Agenda): ya no se crean como tarea. */}
                {TIPOS_TAREA.filter((o) => !ES_CITA.has(o.value) || o.value === form.tipo).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
              {!ES_CITA.has(form.tipo) && (
                <span className="text-[11px] text-text-3">
                  Las visitas y reuniones se agendan en{" "}
                  <Link href="/bookings" className="underline">
                    Citas
                  </Link>
                  .
                </span>
              )}
            </Campo>
            <Campo label="Estado">
              <Select value={form.estado} onValueChange={(estado) => setForm({ ...form, estado })}>
                {estadosDeTipo(form.tipo).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Campo>
            <Campo label="Fecha">
              <Input
                type="datetime-local"
                value={form.fecha}
                onChange={(e) => setForm({ ...form, fecha: e.target.value })}
              />
            </Campo>
            {admin && equipo.length > 0 && (
              <Campo label="Responsable">
                <Select
                  value={form.responsableId}
                  onValueChange={(responsableId) => setForm({ ...form, responsableId })}
                  placeholder={editando ? "Sin asignar" : "Yo"}
                >
                  <option value="">{editando ? "Sin asignar" : "Yo (quien la crea)"}</option>
                  {equipo.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.nombre}
                    </option>
                  ))}
                </Select>
              </Campo>
            )}
            <Campo label="Oportunidad">
              <Select
                value={form.oportunidadId}
                onValueChange={(oportunidadId) => {
                  const op = oportunidades.find((o) => o.id === oportunidadId);
                  setForm({ ...form, oportunidadId, contactId: form.contactId || op?.contactId || "" });
                }}
              >
                <option value="">Sin oportunidad</option>
                {oportunidades.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.nombre}
                  </option>
                ))}
              </Select>
            </Campo>
            <Campo label="Contacto">
              <Select value={form.contactId} onValueChange={(contactId) => setForm({ ...form, contactId })}>
                <option value="">Sin contacto</option>
                {contactos.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name || c.phone || c.id}
                  </option>
                ))}
              </Select>
            </Campo>
            <Campo label="Comentarios" className="sm:col-span-2 lg:col-span-3">
              <Textarea
                value={form.comentarios}
                onChange={(e) => setForm({ ...form, comentarios: e.target.value })}
                maxLength={4000}
                placeholder="Lo que hay que tener a mano cuando se haga"
              />
            </Campo>
            </fieldset>
            <Acciones error={error}>
              {!soloLectura && (
                <Button type="submit" size="sm">
                  Guardar
                </Button>
              )}
              <Button type="button" size="sm" variant="ghost" onClick={() => setAbierto(false)}>
                {soloLectura ? "Cerrar" : "Cancelar"}
              </Button>
              {editando && !soloLectura && (
                <Button type="button" size="sm" variant="outline" onClick={() => void eliminar()}>
                  Eliminar
                </Button>
              )}
            </Acciones>
          </form>
        </Ficha>
      )}

      {forma === "calendario" && calendario ? (
        // Las citas y las tareas juntas (lo que era la página Citas), con los filtros de la página.
        <div className="flex h-[calc(100vh-220px)] min-h-[520px] flex-col">
          <BookingsClient
            initialView={calendario.vista}
            initialDate={calendario.fecha ?? calendario.hoy}
            initialListTo={null}
            timezone={calendario.timezone}
            weeklyHours={calendario.weeklyHours}
            embebido={{
              conCitas: calendario.agenda,
              tareas: visibles
                .filter((t) => t.fecha && (!calendario.agenda || (t.tipo !== "visita" && t.tipo !== "reunion")))
                .map((t) => ({
                  id: t.id,
                  titulo: t.titulo,
                  tipo: t.tipo,
                  estado: t.estado,
                  fecha: t.fecha!,
                  contacto: t.contactoNombre,
                  edificio: t.edificio?.nombre ?? null,
                })),
              onSelectTarea: (tc) => {
                const t = filas.find((x) => x.id === tc.id);
                if (t) abrir(t);
              },
              renderIconoTarea: (tipo) => <IconoTipo tipo={tipo} />,
              // v8 — El calendario es una vista de las tareas: el hueco abre una nueva.
              onNuevaTarea: (day, time) => abrirNueva(`${day}T${time}`),
              pedidoDeBloqueo,
            }}
          />
        </div>
      ) : listo && filas.length === 0 && !abierto ? (
        <EmptyState
          icon={ListTodo}
          title="No hay tareas"
          description="Acá van las acciones de una persona: una llamada, una visita o un mensaje que la IA no manda."
          action={
            <Button size="sm" onClick={() => abrirNueva()}>
              Nueva tarea
            </Button>
          }
        />
      ) : visibles.length === 0 ? (
        <p className="py-10 text-center text-sm text-text-3">Nada en este estado.</p>
      ) : forma === "mosaico" ? (
        <div className="space-y-5">
          {grupos.map((g) => (
            <section key={g.clave}>
              {agrupar && (
                <CabeceraGrupo
                  g={g}
                  abierto={!plegado(g)}
                  onAlternar={() => alternar(g.clave, plegado(g))}
                  onAgregar={
                    g.clave !== "todas" && grupoConAlta(g.clave as GrupoTarea, ahora)
                      ? () => abrirNueva(fechaPropuesta(g.clave as GrupoTarea, ahora))
                      : undefined
                  }
                />
              )}
              {!plegado(g) && (
                <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">
                  {g.tareas.map((t) => (
                    <TarjetaTarea key={t.id} t={t} onAbrir={abrir} conEstado />
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      ) : (
        <TablaConfigurable
          columnas={columnasTareas}
          filas={filasTabla}
          pref={prefTabla}
          setPref={setPrefTabla}
          claveDe={(f) => (f.clase === "grupo" ? `g:${f.g.clave}` : f.t.id)}
          onFila={(f) => f.clase === "tarea" && abrir(f.t)}
          filaCompleta={(f, colSpan) =>
            f.clase === "grupo" ? (
              <tr className="border-b bg-card">
                <td colSpan={colSpan} className="px-3 py-1.5">
                  <CabeceraGrupo
                    g={f.g}
                    abierto={!plegado(f.g)}
                    onAlternar={() => alternar(f.g.clave, plegado(f.g))}
                    onAgregar={
                      f.g.clave !== "todas" && grupoConAlta(f.g.clave as GrupoTarea, ahora)
                        ? () => abrirNueva(fechaPropuesta(f.g.clave as GrupoTarea, ahora))
                        : undefined
                    }
                  />
                </td>
              </tr>
            ) : null
          }
        />
      )}
    </Pagina>
  );
}

type Grupo = { clave: string; titulo: string; plegado: boolean; tareas: TareaDto[] };

function CabeceraGrupo({
  g,
  abierto,
  onAlternar,
  onAgregar,
}: {
  g: Grupo;
  abierto: boolean;
  onAlternar: () => void;
  onAgregar?: () => void;
}) {
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        aria-expanded={abierto}
        onClick={onAlternar}
        className={cn(
          "-ml-1 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[13px] font-semibold hover:bg-accent",
          g.clave === "vencidas" && "text-danger-text"
        )}
      >
        <ChevronDown className={cn("size-3.5 transition-transform", !abierto && "-rotate-90")} />
        {g.titulo}
        <span className="rounded-full bg-muted px-[7px] py-px text-[11px] font-semibold text-text-2">{g.tareas.length}</span>
      </button>
      {onAgregar && (
        <button
          type="button"
          onClick={onAgregar}
          aria-label={`Nueva tarea en ${g.titulo}`}
          title={`Nueva tarea en ${g.titulo}`}
          className="grid size-6 place-items-center rounded-md text-text-3 hover:bg-accent hover:text-foreground"
        >
          <Plus className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function TarjetaTarea({
  t,
  onAbrir,
  conEstado,
  arrastrable,
  onArrastrar,
}: {
  t: TareaDto;
  onAbrir: (t: TareaDto) => void;
  conEstado?: boolean;
  arrastrable?: boolean;
  onArrastrar?: (id: string) => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      draggable={arrastrable}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        onArrastrar?.(t.id);
      }}
      onClick={() => onAbrir(t)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onAbrir(t);
      }}
      className={cn(
        "flex cursor-pointer flex-col gap-2 rounded-[10px] border border-border bg-card p-3 text-[13px] hover:border-border-strong hover:shadow-sm",
        arrastrable && "active:cursor-grabbing"
      )}
    >
      <div className="flex items-start gap-2.5">
        <IconoTipo tipo={t.tipo} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{t.titulo}</p>
          <p className="text-[12px] text-text-3">
            {etiqueta(TIPOS_TAREA, t.tipo)} · {fechaVisible(t.fecha)}
          </p>
        </div>
        {t.responsableNombre && <Iniciales nombre={t.responsableNombre} />}
      </div>
      {(t.edificio || t.oportunidadId) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {t.edificio && <PildoraEdificio nombre={t.edificio.nombre} color={t.edificio.color} />}
          {t.oportunidadId && (
            <Link
              href={`/oportunidades/${t.oportunidadId}`}
              onClick={(e) => e.stopPropagation()}
              className="truncate text-[12.5px] text-brand-ink hover:underline"
            >
              {t.oportunidadNombre ?? "Oportunidad"}
            </Link>
          )}
        </div>
      )}
      {conEstado && (
        <div>
          <EstadoPill opciones={estadosDeTipo(t.tipo)} value={t.estado} />
        </div>
      )}
    </div>
  );
}
