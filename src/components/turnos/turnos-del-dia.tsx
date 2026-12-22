"use client";

import { Ban, CalendarClock, ChevronLeft, ChevronRight, ExternalLink, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useAvisoGuardado } from "@/components/ui/aviso-guardado";
import { Ventana } from "@/components/ui/ventana";
import { ElegirContacto, type ContactoElegido } from "@/components/reservas/elegir-contacto";
import { useVocabulario } from "@/components/vocabulario";
import { Campo, EstadoPill } from "@/components/ventas/ui";
import { formatearTelefono } from "@/lib/telefono-formato";
import { nombreConApodo, nombreEstado, opcionesEstado } from "@/lib/vocabulario";
import { cn } from "@/lib/utils";

/**
 * 072 — Turnos del día: una columna por profesional con sus franjas, sus
 * bloqueos y sus turnos en orden de hora. Tocar un turno lo abre con Asistió,
 * Ausente, Canceló y Reprogramar. Desde acá se carga un turno a mano (los que
 * entran por teléfono) y se bloquea un rato.
 */

type Turno = {
  id: string;
  oportunidadId: string;
  contactId: string;
  profesionalId: string;
  nombre: string;
  contactoNombre: string;
  telefono: string | null;
  tipoNombre: string;
  inicio: string;
  hora: string;
  duracionMinutos: number;
  estado: string;
  canal: string;
  notas: string | null;
  visitasAntes: number;
  /** v11 — Lo que agrega la agenda en grilla. */
  desde: number;
  sobreturno: boolean;
  origen: string | null;
  ausente: boolean;
};
type Bloqueo = { id: string; profesionalId: string | null; desde: string; hasta: string; motivo: string | null; desdeHora: string; hastaHora: string };
type Profesional = { id: string; nombre: string; activo: boolean; franjas: { start: string; end: string }[]; turnos: Turno[]; bloqueos: Bloqueo[] };
type Tipo = { id: string; nombre: string; duracionMinutos: number; porDefecto: boolean; profesionales: string[] };
type Dia = { fecha: string; hoy: string; zonaHoraria: string; tipos: Tipo[]; profesionales: Profesional[] };

/** Ocupan horario: los confirmados (abiertos) y los que asistieron. */
const ABIERTOS = new Set(["recibido", "en_charlas", "conoce_informacion", "visito", "reservo"]);

function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

/** «lunes 7 de diciembre». */
function fechaEnPalabras(fecha: string): string {
  return new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(
    new Date(`${fecha}T12:00:00Z`)
  );
}

/** Solo la primera letra en mayúscula: «Lunes 7 de diciembre» (no «De Diciembre»). */
const conMayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Instante UTC de una hora de pared en la zona del consultorio. */
function instante(fecha: string, hora: string, zona: string): string | null {
  const [h, m] = hora.split(":").map(Number);
  if (h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m)) return null;
  // Un primer intento en UTC y se corrige por la diferencia que la zona tiene ese día.
  const guess = Date.UTC(Number(fecha.slice(0, 4)), Number(fecha.slice(5, 7)) - 1, Number(fecha.slice(8, 10)), h, m);
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: zona,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(guess));
  const p = (t: string) => Number(partes.find((x) => x.type === t)?.value);
  const comoSeVe = Date.UTC(p("year"), p("month") - 1, p("day"), p("hour"), p("minute"));
  return new Date(guess - (comoSeVe - guess)).toISOString();
}

function horaEnZona(iso: string, zona: string): string {
  return new Intl.DateTimeFormat("es-AR", { timeZone: zona, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

const quitarCero = (h: string) => h.replace(/^0/, "");

async function mensajeDe(res: Response | null, porDefecto: string): Promise<string> {
  const d = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
  return d?.error?.message ?? porDefecto;
}

type FormTurno = {
  contacto: ContactoElegido | null;
  profesionalId: string;
  tipoId: string;
  fecha: string;
  hora: string;
  forzar: boolean;
  notas: string;
};
type FormBloqueo = { profesionalId: string; desdeFecha: string; desdeHora: string; hastaFecha: string; hastaHora: string; motivo: string };

/**
 * v11 — También es la vista Lista de la agenda: con `embebido`, la fecha la
 * manda la agenda y la navegación y los botones de arriba son los de ella.
 */
export function TurnosDelDia({
  fecha: fechaDeAfuera,
  embebido = false,
  visibles,
  onTurno,
}: {
  fecha?: string;
  embebido?: boolean;
  visibles?: ReadonlySet<string>;
  /** v11 — Dentro de la agenda, el detalle lo abre ella (el mismo de la vista Día). */
  onTurno?: (t: Turno) => void;
} = {}) {
  const voc = useVocabulario();
  const avisar = useAvisoGuardado();
  const [dia, setDia] = useState<Dia | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elegido, setElegido] = useState<Turno | null>(null);
  const [reprogramar, setReprogramar] = useState<{ fecha: string; hora: string; profesionalId: string } | null>(null);
  const [form, setForm] = useState<FormTurno | null>(null);
  const [libres, setLibres] = useState<string[] | null>(null);
  const [bloqueo, setBloqueo] = useState<FormBloqueo | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [errorForm, setErrorForm] = useState<string | null>(null);

  const cargar = useCallback(async (fecha: string | null) => {
    const res = await fetch(`/api/turnos/dia${fecha ? `?fecha=${fecha}` : ""}`).catch(() => null);
    if (!res?.ok) {
      setError(await mensajeDe(res, "No se pudieron cargar los turnos"));
      return;
    }
    setError(null);
    setDia((await res.json()) as Dia);
  }, []);

  useEffect(() => {
    void cargar(fechaDeAfuera ?? null);
  }, [cargar, fechaDeAfuera]);

  // Al cargar un turno a mano: los horarios libres de ese profesional, para ese tipo, ese día.
  useEffect(() => {
    if (!form?.profesionalId || !form.tipoId || !form.fecha) {
      setLibres(null);
      return;
    }
    let vivo = true;
    void (async () => {
      const q = new URLSearchParams({ profesionalId: form.profesionalId, tipoId: form.tipoId, fecha: form.fecha });
      const res = await fetch(`/api/turnos/disponibilidad?${q}`).catch(() => null);
      const d = res?.ok ? ((await res.json()) as { inicios: string[] }) : { inicios: [] };
      if (vivo) setLibres(d.inicios);
    })();
    return () => {
      vivo = false;
    };
  }, [form?.profesionalId, form?.tipoId, form?.fecha]);

  const todos = useMemo(() => dia?.profesionales.flatMap((p) => p.turnos) ?? [], [dia]);
  if (error) return <p className="text-sm text-danger-text">{error}</p>;
  if (!dia) return <p className="text-sm text-text-3">Cargando…</p>;
  const d: Dia = {
    ...dia,
    profesionales: dia.profesionales.map((p) => ({ ...p, nombre: nombreConApodo(p.nombre, voc.aliasProfesionales) })),
  };
  const zona = d.zonaHoraria;
  const estados = opcionesEstado(voc);
  const nombreDe = (id: string) => d.profesionales.find((p) => p.id === id)?.nombre ?? "—";

  const contadores = [
    { titulo: voc.plural, valor: todos.filter((t) => ABIERTOS.has(t.estado) || t.estado === "compro").length },
    { titulo: nombreEstado(voc, "compro"), valor: todos.filter((t) => t.estado === "compro").length, tono: "text-success-text" },
    { titulo: "Por atender", valor: todos.filter((t) => ABIERTOS.has(t.estado)).length },
    { titulo: "Ausente", valor: todos.filter((t) => t.ausente || t.estado === "no_calificado").length },
  ];

  // v2 — Las mismas acciones que la agenda: Ausente es «Cancela» con su nota y
  // libera el importe; Asistió guarda lo que pagó.
  async function accionTurno(t: Turno, accion: "asistio" | "ausente" | "cancelar", etiqueta: string) {
    const res = await fetch(`/api/turnos/${t.id}/estado`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accion }),
    }).catch(() => null);
    if (!res?.ok) {
      avisar(await mensajeDe(res, "No se pudo cambiar"), "error");
      return;
    }
    setElegido(null);
    avisar(`${t.nombre}: ${etiqueta}`);
    await cargar(d.fecha);
  }

  async function guardarReprogramacion(t: Turno) {
    if (!reprogramar) return;
    const inicio = instante(reprogramar.fecha, reprogramar.hora, zona);
    if (!inicio) return;
    setEnviando(true);
    const res = await fetch(`/api/turnos/${t.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inicio, profesionalId: reprogramar.profesionalId }),
    }).catch(() => null);
    setEnviando(false);
    if (!res?.ok) {
      avisar(await mensajeDe(res, "No se pudo reprogramar"), "error");
      return;
    }
    setElegido(null);
    setReprogramar(null);
    avisar(`${t.nombre}: reprogramado`);
    await cargar(d.fecha);
  }

  function abrirNuevo(profesionalId?: string) {
    const p = profesionalId ?? d.profesionales.find((x) => x.activo)?.id ?? "";
    const tipo = d.tipos.find((t) => t.porDefecto) ?? d.tipos[0];
    setErrorForm(null);
    setForm({ contacto: null, profesionalId: p, tipoId: tipo?.id ?? "", fecha: d.fecha, hora: "", forzar: false, notas: "" });
  }

  async function crearTurno(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    setErrorForm(null);
    if (!form.contacto) return setErrorForm("Elegí el paciente o creá uno nuevo");
    if (!form.hora) return setErrorForm("Elegí el horario");
    const inicio = form.forzar ? instante(form.fecha, form.hora, zona) : form.hora;
    if (!inicio) return setErrorForm("Horario inválido");
    setEnviando(true);
    const res = await fetch("/api/turnos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contactId: form.contacto.id,
        nombre: form.contacto.name,
        profesionalId: form.profesionalId,
        tipoId: form.tipoId,
        inicio,
        notas: form.notas.trim() || null,
        forzarHorario: form.forzar,
      }),
    }).catch(() => null);
    setEnviando(false);
    if (!res?.ok) return setErrorForm(await mensajeDe(res, "No se pudo dar el turno"));
    avisar(`Turno para ${form.contacto.name}`);
    setForm(null);
    await cargar(form.fecha === d.fecha ? d.fecha : form.fecha);
  }

  async function crearBloqueo(e: React.FormEvent) {
    e.preventDefault();
    if (!bloqueo) return;
    setErrorForm(null);
    setEnviando(true);
    const res = await fetch("/api/turnos/bloqueos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        profesionalId: bloqueo.profesionalId || null,
        desdeFecha: bloqueo.desdeFecha,
        desdeHora: bloqueo.desdeHora || null,
        hastaFecha: bloqueo.hastaFecha,
        hastaHora: bloqueo.hastaHora || null,
        motivo: bloqueo.motivo.trim() || null,
      }),
    }).catch(() => null);
    setEnviando(false);
    if (!res?.ok) return setErrorForm(await mensajeDe(res, "No se pudo bloquear"));
    avisar("Horario bloqueado");
    setBloqueo(null);
    await cargar(d.fecha);
  }

  async function quitarBloqueo(b: Bloqueo) {
    const res = await fetch(`/api/turnos/bloqueos/${b.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      avisar(await mensajeDe(res, "No se pudo quitar el bloqueo"), "error");
      return;
    }
    avisar("Bloqueo quitado");
    await cargar(d.fecha);
  }

  const tiposDe = (profesionalId: string) => d.tipos.filter((t) => t.profesionales.length === 0 || t.profesionales.includes(profesionalId));

  return (
    <div className="space-y-4">
      <div className={cn("flex flex-wrap items-center justify-between gap-3", embebido && "hidden")}>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label="Día anterior" onClick={() => void cargar(sumarDias(d.fecha, -1))}>
            <ChevronLeft className="size-4" />
          </Button>
          <h3 className="min-w-48 text-center text-[15px] font-semibold">
            {d.fecha === d.hoy ? `Hoy, ${fechaEnPalabras(d.fecha)}` : conMayuscula(fechaEnPalabras(d.fecha))}
          </h3>
          <Button variant="ghost" size="icon" aria-label="Día siguiente" onClick={() => void cargar(sumarDias(d.fecha, 1))}>
            <ChevronRight className="size-4" />
          </Button>
          {d.fecha !== d.hoy && (
            <Button variant="outline" size="sm" onClick={() => void cargar(d.hoy)}>
              Hoy
            </Button>
          )}
          <Input
            type="date"
            aria-label="Ir a una fecha"
            value={d.fecha}
            onChange={(e) => e.target.value && void cargar(e.target.value)}
            className="ml-2 w-40"
          />
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setErrorForm(null);
              setBloqueo({ profesionalId: "", desdeFecha: d.fecha, desdeHora: "", hastaFecha: d.fecha, hastaHora: "", motivo: "" });
            }}
          >
            <Ban className="size-4" /> Bloquear horario
          </Button>
          <Button onClick={() => abrirNuevo()} disabled={!d.profesionales.some((p) => p.activo) || !d.tipos.length}>
            <Plus className="size-4" /> Nuevo turno
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {contadores.map((c) => (
          <div key={c.titulo} className="rounded-lg border bg-card px-3 py-2">
            <p className="text-[12px] text-text-3">{c.titulo}</p>
            <p className={cn("text-xl font-bold tabular-nums", c.tono)}>{c.valor}</p>
          </div>
        ))}
      </div>

      {!d.profesionales.length ? (
        <EmptyState
          icon={CalendarClock}
          title="Todavía no hay profesionales"
          description="Cargá los profesionales, sus horarios y los tipos de consulta en Configuración → Turnos."
        />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))] gap-3">
          {d.profesionales.filter((p) => !visibles || visibles.has(p.id)).map((p) => (
            <section key={p.id} className="flex flex-col gap-2 rounded-xl border bg-card p-3">
              <header className="flex items-start justify-between gap-2">
                <div>
                  <h4 className="font-semibold">{p.nombre}</h4>
                  <p className="text-[12.5px] text-text-3">
                    {p.franjas.length
                      ? p.franjas.map((f) => `${quitarCero(f.start)} a ${quitarCero(f.end)}`).join(" y ")
                      : "No atiende este día"}
                    {!p.activo && " · no da turnos"}
                  </p>
                </div>
                {p.activo && (
                  <Button variant="ghost" size="sm" onClick={() => abrirNuevo(p.id)} aria-label={`Nuevo turno con ${p.nombre}`}>
                    <Plus className="size-4" />
                  </Button>
                )}
              </header>
              {p.bloqueos.map((b) => (
                <div key={b.id} className="flex items-center justify-between rounded-md bg-warning-tint px-2.5 py-1.5 text-[12.5px] text-warning-text">
                  <span>
                    Bloqueado {b.desdeHora === "00:00" && b.hastaHora === "00:00" ? "todo el día" : `${b.desdeHora} a ${b.hastaHora}`}
                    {b.profesionalId === null && " (todo el consultorio)"}
                    {b.motivo && ` · ${b.motivo}`}
                  </span>
                  <button type="button" aria-label="Quitar el bloqueo" onClick={() => void quitarBloqueo(b)} className="hover:text-danger-text">
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              ))}
              {p.turnos.length === 0 ? (
                <p className="py-4 text-center text-[13px] text-text-3">Sin turnos</p>
              ) : (
                <ul className="space-y-1.5">
                  {p.turnos.map((t) => (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => {
                          if (onTurno) return onTurno(t);
                          setElegido(t);
                          setReprogramar(null);
                        }}
                        className={cn(
                          "flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors hover:border-foreground",
                          !ABIERTOS.has(t.estado) && t.estado !== "compro" && "opacity-60"
                        )}
                      >
                        <span className="w-12 shrink-0 font-semibold tabular-nums">{t.hora}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{t.nombre}</span>
                          <span className="block truncate text-[12px] text-text-3">
                            {t.tipoNombre} · {t.duracionMinutos} min · {t.visitasAntes ? `${t.visitasAntes} visita${t.visitasAntes === 1 ? "" : "s"}` : "Paciente nuevo"}
                          </span>
                        </span>
                        {t.ausente ? <EstadoPillAusente /> : <EstadoPill opciones={estados} value={t.estado} />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}

      {elegido && (
        <Ventana
          titulo={`${elegido.hora} · ${elegido.nombre}`}
          detalle={`${nombreDe(elegido.profesionalId)} · ${elegido.tipoNombre} (${elegido.duracionMinutos} min)`}
          onCerrar={() => setElegido(null)}
        >
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
              <dt className="text-text-3">Estado</dt>
              <dd>
                {elegido.ausente ? <EstadoPillAusente /> : <EstadoPill opciones={estados} value={elegido.estado} />}
              </dd>
              <dt className="text-text-3">Contacto</dt>
              <dd>{elegido.contactoNombre}</dd>
              <dt className="text-text-3">Teléfono</dt>
              <dd>{elegido.telefono ? formatearTelefono(elegido.telefono) : "—"}</dd>
              <dt className="text-text-3">Cómo llegó</dt>
              <dd>{elegido.canal === "whatsapp" ? "WhatsApp" : elegido.canal === "telefono" ? "Teléfono" : "Cargado a mano"}</dd>
              {elegido.notas && (
                <>
                  <dt className="text-text-3">Notas</dt>
                  <dd>{elegido.notas}</dd>
                </>
              )}
            </dl>
            {ABIERTOS.has(elegido.estado) && !reprogramar && (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void accionTurno(elegido, "asistio", "asistió")}>Asistió</Button>
                <Button variant="outline" onClick={() => void accionTurno(elegido, "ausente", "ausente")}>
                  Ausente
                </Button>
                <Button variant="outline" className="text-danger-text" onClick={() => void accionTurno(elegido, "cancelar", "turno cancelado")}>
                  Cancelar turno
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => setReprogramar({ fecha: d.fecha, hora: horaEnZona(elegido.inicio, zona), profesionalId: elegido.profesionalId })}
                >
                  Reprogramar
                </Button>
              </div>
            )}
            {reprogramar && (
              <div className="space-y-3 rounded-lg border p-3">
                <div className="grid grid-cols-2 gap-2">
                  <Campo label="Fecha">
                    <Input type="date" value={reprogramar.fecha} onChange={(e) => setReprogramar({ ...reprogramar, fecha: e.target.value })} />
                  </Campo>
                  <Campo label="Hora">
                    <Input type="time" value={reprogramar.hora} onChange={(e) => setReprogramar({ ...reprogramar, hora: e.target.value })} />
                  </Campo>
                </div>
                <Campo label="Profesional">
                  <Select value={reprogramar.profesionalId} onValueChange={(v) => setReprogramar({ ...reprogramar, profesionalId: v })}>
                    {d.profesionales.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre}
                      </option>
                    ))}
                  </Select>
                </Campo>
                <p className="text-[12.5px] text-text-3">Se puede mover fuera del horario de atención, pero nunca encima de otro turno o de un bloqueo.</p>
                <div className="flex gap-2">
                  <Button onClick={() => void guardarReprogramacion(elegido)} disabled={enviando}>
                    {enviando ? "Guardando…" : "Guardar"}
                  </Button>
                  <Button variant="ghost" onClick={() => setReprogramar(null)}>
                    Volver
                  </Button>
                </div>
              </div>
            )}
            <Link href={`/oportunidades/${elegido.oportunidadId}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              <ExternalLink className="size-4" /> Ver {voc.singular.toLowerCase()} completo
            </Link>
          </div>
        </Ventana>
      )}

      {form && (
        <Ventana titulo="Nuevo turno" onCerrar={() => setForm(null)}>
          <form onSubmit={(e) => void crearTurno(e)} className="space-y-3">
            <Campo label="Paciente">
              <ElegirContacto value={form.contacto} onChange={(c) => setForm({ ...form, contacto: c })} />
            </Campo>
            <div className="grid grid-cols-2 gap-2">
              <Campo label="Profesional">
                <Select
                  value={form.profesionalId}
                  onValueChange={(v) => {
                    const tipos = tiposDe(v);
                    setForm({ ...form, profesionalId: v, tipoId: tipos.some((t) => t.id === form.tipoId) ? form.tipoId : (tipos[0]?.id ?? ""), hora: "" });
                  }}
                >
                  {d.profesionales
                    .filter((p) => p.activo)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nombre}
                      </option>
                    ))}
                </Select>
              </Campo>
              <Campo label="Tipo de consulta">
                <Select value={form.tipoId} onValueChange={(v) => setForm({ ...form, tipoId: v, hora: "" })}>
                  {tiposDe(form.profesionalId).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.nombre} ({t.duracionMinutos} min)
                    </option>
                  ))}
                </Select>
              </Campo>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Campo label="Fecha">
                <Input type="date" value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value, hora: "" })} />
              </Campo>
              <Campo label="Horario">
                {form.forzar ? (
                  <Input type="time" value={form.hora} onChange={(e) => setForm({ ...form, hora: e.target.value })} />
                ) : (
                  <Select value={form.hora} onValueChange={(v) => setForm({ ...form, hora: v })} placeholder={libres === null ? "Cargando…" : libres.length ? "Elegí" : "Sin horarios libres"}>
                    {(libres ?? []).map((i) => (
                      <option key={i} value={i}>
                        {horaEnZona(i, zona)}
                      </option>
                    ))}
                  </Select>
                )}
              </Campo>
            </div>
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" checked={form.forzar} onChange={(e) => setForm({ ...form, forzar: e.target.checked, hora: "" })} />
              Darlo fuera del horario de atención (nunca encima de otro turno)
            </label>
            <Campo label="Notas (solo administrativas, sin datos clínicos)">
              <Input value={form.notas} onChange={(e) => setForm({ ...form, notas: e.target.value })} maxLength={500} />
            </Campo>
            {errorForm && <p className="text-sm text-danger-text">{errorForm}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setForm(null)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={enviando}>
                {enviando ? "Guardando…" : "Dar turno"}
              </Button>
            </div>
          </form>
        </Ventana>
      )}

      {bloqueo && (
        <Ventana titulo="Bloquear horario" detalle="Vacaciones, un congreso, un feriado: en ese rato no se dan turnos." onCerrar={() => setBloqueo(null)}>
          <form onSubmit={(e) => void crearBloqueo(e)} className="space-y-3">
            <Campo label="A quién">
              <Select value={bloqueo.profesionalId} onValueChange={(v) => setBloqueo({ ...bloqueo, profesionalId: v })}>
                <option value="">Todo el consultorio</option>
                {d.profesionales.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
              </Select>
            </Campo>
            <div className="grid grid-cols-2 gap-2">
              <Campo label="Desde (día)">
                <Input type="date" value={bloqueo.desdeFecha} onChange={(e) => setBloqueo({ ...bloqueo, desdeFecha: e.target.value })} />
              </Campo>
              <Campo label="Desde (hora, opcional)">
                <Input type="time" value={bloqueo.desdeHora} onChange={(e) => setBloqueo({ ...bloqueo, desdeHora: e.target.value })} />
              </Campo>
              <Campo label="Hasta (día)">
                <Input type="date" value={bloqueo.hastaFecha} onChange={(e) => setBloqueo({ ...bloqueo, hastaFecha: e.target.value })} />
              </Campo>
              <Campo label="Hasta (hora, opcional)">
                <Input type="time" value={bloqueo.hastaHora} onChange={(e) => setBloqueo({ ...bloqueo, hastaHora: e.target.value })} />
              </Campo>
            </div>
            <p className="text-[12.5px] text-text-3">Sin horas, se bloquean los días enteros.</p>
            <Campo label="Motivo (opcional)">
              <Input value={bloqueo.motivo} onChange={(e) => setBloqueo({ ...bloqueo, motivo: e.target.value })} maxLength={120} />
            </Campo>
            {errorForm && <p className="text-sm text-danger-text">{errorForm}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setBloqueo(null)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={enviando}>
                {enviando ? "Guardando…" : "Bloquear"}
              </Button>
            </div>
          </form>
        </Ventana>
      )}
    </div>
  );
}

/** v2 — Ausente es «Cancela» con su nota: se muestra como Ausente, igual que en la agenda. */
function EstadoPillAusente() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-full border border-warning-soft bg-warning-tint px-2.5 py-0.5 text-[12px] font-medium text-warning-text">
      Ausente
    </span>
  );
}
