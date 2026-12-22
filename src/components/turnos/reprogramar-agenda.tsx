"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Ventana } from "@/components/ui/ventana";
import { useVocabulario } from "@/components/vocabulario";
import { nombreConApodo } from "@/lib/vocabulario";
import { AgendaDia } from "./agenda-dia";
import { aHora, conMayuscula, enZona, fechaLarga, instante, mensajeDe, sumarDias, type Dia } from "./agenda-comun";

/**
 * v2 — Reprogramar desde el cierre (Cancela → ¿Reprograma? → Sí): una ventana
 * grande con la agenda del día, los libres y los bloqueados a la vista. Se toca
 * un hueco, se confirma, y el turno se mueve ahí sin cambiar de etapa.
 */
export function VentanaReprogramar({
  turno,
  onCerrar,
  onListo,
}: {
  turno: { id: string; nombre: string; inicio: string; profesionalId: string };
  onCerrar: () => void;
  onListo: () => void;
}) {
  const [fecha, setFecha] = useState<string | null>(null);
  const voc = useVocabulario();
  const [dia, setDia] = useState<Dia | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elegido, setElegido] = useState<{ profesionalId: string; desde: number } | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let vivo = true;
    void (async () => {
      const res = await fetch(`/api/turnos/dia${fecha ? `?fecha=${fecha}` : ""}`).catch(() => null);
      if (!vivo) return;
      if (!res?.ok) {
        setError(await mensajeDe(res, "No se pudo cargar la agenda"));
        return;
      }
      const d = (await res.json()) as Dia;
      // La primera vez abre en el día del turno (o hoy, si ya pasó).
      if (!fecha) {
        const delTurno = enZona(turno.inicio, d.zonaHoraria).fecha;
        if (delTurno > d.hoy) {
          setFecha(delTurno);
          return;
        }
        setFecha(d.fecha);
      }
      setDia(d);
      setError(null);
    })();
    return () => {
      vivo = false;
    };
  }, [fecha, turno.inicio]);

  function ir(n: number) {
    if (!dia) return;
    const nueva = sumarDias(dia.fecha, n);
    if (nueva < dia.hoy) return;
    setElegido(null);
    setFecha(nueva);
  }

  async function guardar() {
    if (!dia || !elegido) return;
    setGuardando(true);
    setError(null);
    const res = await fetch(`/api/turnos/${turno.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inicio: instante(dia.fecha, elegido.desde, dia.zonaHoraria), profesionalId: elegido.profesionalId }),
    }).catch(() => null);
    setGuardando(false);
    if (!res?.ok) {
      setError(await mensajeDe(res, "No se pudo reprogramar"));
      return;
    }
    onListo();
  }

  const doctor = dia?.profesionales.find((p) => p.id === elegido?.profesionalId);
  return (
    <Ventana titulo={`Reprogramar el turno de ${turno.nombre}`} detalle="Tocá un horario libre para moverlo ahí." onCerrar={onCerrar} className="sm:max-w-5xl">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-full border bg-card p-1">
            <Button variant="ghost" size="icon" aria-label="Día anterior" onClick={() => ir(-1)} disabled={!dia || dia.fecha <= dia.hoy}>
              <ChevronLeft className="size-4" />
            </Button>
            <strong className="min-w-[13rem] text-center text-[15px]">{dia ? conMayuscula(fechaLarga(dia.fecha)) : "…"}</strong>
            <Button variant="ghost" size="icon" aria-label="Día siguiente" onClick={() => ir(1)} disabled={!dia}>
              <ChevronRight className="size-4" />
            </Button>
          </div>
          <Input
            type="date"
            aria-label="Ir a un día"
            className="w-auto"
            min={dia?.hoy}
            value={dia?.fecha ?? ""}
            onChange={(e) => {
              if (e.target.value) {
                setElegido(null);
                setFecha(e.target.value);
              }
            }}
          />
        </div>

        <div className="max-h-[60vh] overflow-auto rounded-xl border">
          {dia ? (
            dia.profesionales.some((p) => p.activo) ? (
              <AgendaDia
                dia={dia}
                visibles={dia.profesionales
                  .filter((p) => p.activo)
                  .map((p) => ({ ...p, nombre: nombreConApodo(p.nombre, voc.aliasProfesionales) }))}
                elegido={turno.id}
                onTurno={() => undefined}
                onBloqueo={() => undefined}
                onNuevo={(p) => setElegido({ profesionalId: p.profesionalId, desde: p.desde })}
              />
            ) : (
              <p className="p-6 text-sm text-text-3">No hay doctores activos.</p>
            )
          ) : (
            <p className="p-6 text-sm text-text-3">Cargando…</p>
          )}
        </div>

        <p className="text-[12.5px] text-text-3">Se puede mover fuera del horario de atención, pero nunca encima de otro turno o de un bloqueo.</p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">
            {elegido && dia && doctor ? (
              <>
                Pasa al <strong>{fechaLarga(dia.fecha)}</strong> a las <strong>{aHora(elegido.desde)}</strong> con <strong>{nombreConApodo(doctor.nombre, voc.aliasProfesionales)}</strong>.
              </>
            ) : (
              <span className="text-text-3">Todavía no elegiste un horario.</span>
            )}
          </p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onCerrar}>
              Volver
            </Button>
            <Button onClick={() => void guardar()} disabled={!elegido || guardando}>
              {guardando ? "Guardando…" : "Reprogramar"}
            </Button>
          </div>
        </div>
      </div>
    </Ventana>
  );
}
