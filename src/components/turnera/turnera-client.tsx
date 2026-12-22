"use client";

import { ChevronLeft, ChevronRight, MessageSquareText } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAvisoGuardado } from "@/components/ui/aviso-guardado";
import { Input } from "@/components/ui/input";
import type { Dia, TurnoDia } from "@/components/turnos/agenda-comun";
import { sumarDias } from "@/components/turnos/agenda-comun";
import { fechaLarga } from "@/lib/reservas-agente";
import { cn } from "@/lib/utils";
import { useVocabulario } from "@/components/vocabulario";
import { nombreConApodo } from "@/lib/vocabulario";

/** Cada cuánto se refresca: la miran a la vez la recepción y los consultorios. */
const REFRESCO_MS = 15_000;

const conMayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const esPrimera = (t: { tipoNombre: string }) => /primera/i.test(t.tipoNombre);
const hora = (t: TurnoDia) => `${Math.floor(t.desde / 60)}:${String(t.desde % 60).padStart(2, "0")}`;

function hoyEnBA(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
}

export function TurneraClient() {
  const avisar = useAvisoGuardado();
  const voc = useVocabulario();
  const [fecha, setFecha] = useState(hoyEnBA);
  const [dia, setDia] = useState<Dia | null>(null);
  const [error, setError] = useState(false);
  // Mientras alguien escribe una nota no se refresca, para no pisarle el texto.
  const escribiendo = useRef(false);

  const cargar = useCallback(async () => {
    const r = await fetch(`/api/turnos/dia?fecha=${fecha}`, { cache: "no-store" }).catch(() => null);
    if (!r?.ok) return setError(true);
    setError(false);
    setDia((await r.json()) as Dia);
  }, [fecha]);

  useEffect(() => {
    setDia(null);
    void cargar();
    const id = setInterval(() => {
      if (!escribiendo.current && document.visibilityState === "visible") void cargar();
    }, REFRESCO_MS);
    const alVolver = () => document.visibilityState === "visible" && !escribiendo.current && void cargar();
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [cargar]);

  async function datos(t: TurnoDia, cambio: Record<string, unknown>, aviso: string) {
    const r = await fetch(`/api/turnos/${t.id}/datos`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(cambio),
    }).catch(() => null);
    if (!r?.ok) return avisar("No se pudo guardar", "error");
    avisar(aviso);
    await cargar();
  }

  async function llegada(t: TurnoDia) {
    const accion = t.estado === "compro" ? "deshacer" : "asistio";
    const r = await fetch(`/api/turnos/${t.id}/estado`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accion }),
    }).catch(() => null);
    if (!r?.ok) return avisar("No se pudo guardar", "error");
    avisar(accion === "asistio" ? `${t.nombre}: llegó` : `${t.nombre}: sin llegada`);
    await cargar();
  }

  function cambiarTipo(t: TurnoDia) {
    if (!dia) return;
    const otro = dia.tipos.find((x) => (esPrimera(t) ? !/primera/i.test(x.nombre) : /primera/i.test(x.nombre)));
    if (otro) void datos(t, { tipoId: otro.id }, `${t.nombre}: ${otro.nombre}`);
  }

  const columnas = (dia?.profesionales ?? [])
    .map((p) => ({
      ...p,
      lista: p.turnos.filter((t) => t.estado !== "perdido" || t.ausente).sort((a, b) => a.desde - b.desde),
    }))
    .map((p) => ({
      ...p,
      // «S/» solo si de verdad va encima de otro turno de ese doctor (no por un bloqueo o fuera de horario).
      encima: new Set(
        p.lista
          .filter((t) => t.sobreturno && p.lista.some((o) => o.id !== t.id && !o.ausente && o.desde < t.desde + t.duracionMinutos && t.desde < o.desde + o.duracionMinutos))
          .map((t) => t.id)
      ),
    }))
    .filter((p) => p.lista.length || p.atencion.length);
  const todos = columnas.flatMap((p) => p.lista);
  const sinResponder = todos.filter((t) => t.notaInterna && !t.notaRespuesta).length;

  return (
    <div className="mx-auto max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => setFecha(sumarDias(fecha, -1))} aria-label="Día anterior">
          <ChevronLeft className="size-4" />
        </Button>
        <Input type="date" value={fecha} onChange={(e) => e.target.value && setFecha(e.target.value)} className="w-40" />
        <Button variant="outline" size="sm" onClick={() => setFecha(sumarDias(fecha, 1))} aria-label="Día siguiente">
          <ChevronRight className="size-4" />
        </Button>
        {fecha !== hoyEnBA() && (
          <Button variant="ghost" size="sm" onClick={() => setFecha(hoyEnBA())}>
            Hoy
          </Button>
        )}
        <span className="ml-1 font-semibold">{conMayuscula(fechaLarga(fecha))}</span>
        <span className="ml-auto flex flex-wrap gap-3 text-[13px] text-text-2">
          <span>{todos.length} pacientes</span>
          <span>{todos.filter((t) => t.estado === "compro").length} llegaron</span>
          {sinResponder > 0 && <span className="font-semibold text-danger-text">{sinResponder === 1 ? "1 nota sin responder" : `${sinResponder} notas sin responder`}</span>}
        </span>
      </div>

      <div className="flex flex-wrap gap-3 text-[12.5px] text-text-3">
        <Muestra className="bg-[#c9f2c7]">Primera consulta</Muestra>
        <Muestra className="bg-[#c4f1f4]">Paciente ya atendido</Muestra>
        <Muestra className="bg-[#e6c200]">Llegó</Muestra>
        <Muestra className="bg-[#ffd6e0]">Nota sin responder</Muestra>
      </div>

      {error && <p className="text-sm text-danger-text">No se pudo cargar la turnera. Se vuelve a intentar sola.</p>}
      {!dia && !error && <p className="text-sm text-text-3">Cargando…</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        {columnas.map((p) => (
          <section key={p.id} className="rounded-xl border bg-card">
            <header className="flex items-baseline justify-between gap-2 border-b px-4 py-3">
              <h3 className="font-semibold">{nombreConApodo(p.nombre, voc.aliasProfesionales)}</h3>
              <span className="text-[12.5px] text-text-3">{p.horarioTexto}</span>
            </header>
            {p.lista.length === 0 ? (
              <p className="px-4 py-6 text-sm text-text-3">Sin turnos.</p>
            ) : (
              <ul className="divide-y">
                {p.lista.map((t) => (
                  <Fila
                    key={t.id}
                    t={t}
                    encima={p.encima.has(t.id)}
                    onLlegada={() => void llegada(t)}
                    onTipo={() => cambiarTipo(t)}
                    onPago={(m) => void datos(t, { medioPago: t.medioPago === m ? null : m }, m === "transferencia" ? "Transferencia" : "Efectivo")}
                    onNota={(texto) => datos(t, { notaInterna: texto }, texto ? "Nota guardada" : "Nota borrada")}
                    onRespuesta={(texto) => datos(t, { notaRespuesta: texto }, "Respuesta guardada")}
                    escribiendo={escribiendo}
                  />
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}

function Muestra({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("inline-block size-3 rounded-sm", className)} />
      {children}
    </span>
  );
}

function Fila({
  t,
  encima,
  onLlegada,
  onTipo,
  onPago,
  onNota,
  onRespuesta,
  escribiendo,
}: {
  t: TurnoDia;
  encima: boolean;
  onLlegada: () => void;
  onTipo: () => void;
  onPago: (m: "efectivo" | "transferencia") => void;
  onNota: (texto: string | null) => Promise<void>;
  onRespuesta: (texto: string | null) => Promise<void>;
  escribiendo: React.MutableRefObject<boolean>;
}) {
  const [editando, setEditando] = useState<"nota" | "respuesta" | null>(null);
  const [texto, setTexto] = useState("");
  const llego = t.estado === "compro";
  const primera = esPrimera(t);

  function abrir(cual: "nota" | "respuesta") {
    setTexto(cual === "nota" ? (t.notaInterna ?? "") : (t.notaRespuesta ?? ""));
    setEditando(cual);
    escribiendo.current = true;
  }
  async function guardar() {
    const valor = texto.trim() || null;
    if (editando === "nota") await onNota(valor);
    else await onRespuesta(valor);
    setEditando(null);
    escribiendo.current = false;
  }
  function cerrar() {
    setEditando(null);
    escribiendo.current = false;
  }

  return (
    <li className={cn("space-y-2 px-4 py-2.5", llego && "border-l-4 border-l-[#e6c200] bg-[#e6c200]/15", t.ausente && "opacity-50")}>
      <div className="flex items-start gap-2">
        <span className="w-12 shrink-0 pt-1 font-mono text-sm tabular-nums">{hora(t)}</span>
        <button
          type="button"
          onClick={onTipo}
          title="Tocá para cambiar entre Primera consulta y Paciente ya atendido"
          className={cn(
            "min-w-0 flex-1 rounded-md px-2 py-1 text-left font-semibold",
            primera ? "bg-[#c9f2c7] text-[#123d17]" : "bg-[#c4f1f4] text-[#0b3a3e]"
          )}
        >
          {encima ? "S/ " : ""}
          {t.nombre}
          <span className="ml-2 whitespace-nowrap text-[12px] font-normal opacity-75">{primera ? "Primera consulta" : "Ya atendido"}</span>
        </button>
      </div>
      <div className="ml-14 flex flex-wrap items-center gap-1">
        <Button size="sm" variant={llego ? "default" : "outline"} onClick={onLlegada} disabled={t.ausente}>
          {llego ? "Llegó ✓" : "Llegó"}
        </Button>
        <Button size="sm" variant={t.medioPago === "efectivo" ? "default" : "outline"} onClick={() => onPago("efectivo")}>
          Efectivo
        </Button>
        <Button size="sm" variant={t.medioPago === "transferencia" ? "default" : "outline"} onClick={() => onPago("transferencia")}>
          Transferencia
        </Button>
        <Button size="sm" variant="ghost" onClick={() => abrir("nota")} title="Nota para el doctor">
          <MessageSquareText className="mr-1 size-4" />
          {t.notaInterna ? "Editar nota" : "Nota"}
        </Button>
        <span className="ml-auto text-[12.5px] text-text-3">
          {t.telefono && <span>{t.telefono} · </span>}
          <Link href={`/inbox?contact=${t.contactId}`} className="underline">
            Ver chat
          </Link>
        </span>
      </div>

      {t.notaInterna && editando !== "nota" && (
        <div
          className={cn(
            "ml-14 rounded-md px-3 py-2 text-sm",
            t.notaRespuesta ? "bg-muted" : "bg-[#ffd6e0] text-[#4a1020]"
          )}
        >
          <p>
            <span className="font-semibold">Nota:</span> {t.notaInterna}
          </p>
          {t.notaRespuesta ? (
            <p className="mt-1 font-medium">
              <span className="font-semibold">Respuesta:</span> {t.notaRespuesta}{" "}
              <button type="button" className="text-[12px] text-text-3 underline" onClick={() => abrir("respuesta")}>
                editar
              </button>
            </p>
          ) : (
            editando !== "respuesta" && (
              <button type="button" className="mt-1 text-[13px] font-semibold underline" onClick={() => abrir("respuesta")}>
                Responder
              </button>
            )
          )}
        </div>
      )}

      {editando && (
        <div className="ml-14 space-y-2">
          <textarea
            autoFocus
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            rows={2}
            maxLength={1000}
            placeholder={editando === "nota" ? "Nota para el doctor (no le llega al paciente)" : "Respuesta"}
            className="w-full rounded-md border bg-background px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void guardar()}>
              Guardar
            </Button>
            <Button size="sm" variant="ghost" onClick={cerrar}>
              Cancelar
            </Button>
            {editando === "nota" && t.notaInterna && (
              <Button size="sm" variant="ghost" className="ml-auto text-danger-text" onClick={() => void onNota(null).then(cerrar)}>
                Borrar nota
              </Button>
            )}
          </div>
        </div>
      )}

    </li>
  );
}
