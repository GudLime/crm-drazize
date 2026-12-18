"use client";

import { ORIGEN_NO_SABE } from "@/lib/origenes";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ElegirContacto, type ContactoElegido } from "@/components/reservas/elegir-contacto";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAvisoGuardado } from "@/components/ui/aviso-guardado";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Ventana } from "@/components/ui/ventana";
import { Campo } from "@/components/ventas/ui";
import { useVocabulario } from "@/components/vocabulario";
import { formatearTelefono } from "@/lib/telefono-formato";
import { nombreEstado } from "@/lib/vocabulario";
import { cn } from "@/lib/utils";
import {
  aHora,
  aHoraInput,
  conMayuscula,
  duracionCon,
  enZona,
  estiloDeTurno,
  fechaLarga,
  instante,
  mensajeDe,
  PREAGENDA,
  colorDe,
  tiposDe,
  type BloqueoDia,
  type Tipo,
  type TurnoDia,
} from "./agenda-comun";

/**
 * v11 — Las ventanas de la agenda: el detalle de un turno (Confirmar,
 * Asistió, Ausente, Deshacer, Reprogramar y Cancelar), el alta de un turno o
 * de un bloqueo desde la grilla y el detalle de un bloqueo.
 */

export type ProfesionalCorto = {
  id: string;
  nombre: string;
  activo: boolean;
  orden: number;
};

const pildora = (on: boolean) =>
  cn(
    "min-h-10 rounded-full border px-3.5 text-[13.5px] font-medium transition-colors",
    on ? "border-foreground bg-foreground text-background" : "border-border-strong bg-card hover:border-foreground",
  );

// ─── Detalle de un turno ────────────────────────────────────────────────

export function DetalleTurno({
  turno,
  fecha,
  zona,
  profesionales,
  tipos = [],
  onCerrar,
  onCambio,
}: {
  turno: TurnoDia;
  fecha: string;
  zona: string;
  profesionales: readonly ProfesionalCorto[];
  tipos?: readonly { id: string; nombre: string }[];
  onCerrar: () => void;
  onCambio: () => Promise<void> | void;
}) {
  const voc = useVocabulario();
  const avisar = useAvisoGuardado();
  // Corregir los datos sin mover el turno: a nombre de quién, tipo, origen y nota.
  const [editando, setEditando] = useState<{
    nombre: string;
    tipoId: string;
    origen: string;
    notas: string;
    tambienContacto: boolean;
  } | null>(null);
  const [origenes, setOrigenes] = useState<string[]>([]);
  useEffect(() => {
    if (!editando || origenes.length) return;
    void fetch("/api/origenes")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { origenes: { nombre: string }[] } | null) => setOrigenes(d?.origenes.map((o) => o.nombre) ?? []))
      .catch(() => {});
  }, [editando, origenes.length]);

  async function guardarDatos() {
    if (!editando || !editando.nombre.trim()) return;
    setEnviando(true);
    const cambio: Record<string, unknown> = {};
    if (editando.nombre.trim() !== turno.nombre) cambio.nombre = editando.nombre.trim();
    if (editando.tipoId && editando.tipoId !== turno.tipoId) cambio.tipoId = editando.tipoId;
    if (editando.notas.trim() !== (turno.notas ?? "")) cambio.notas = editando.notas.trim() || null;
    const pedidos: Promise<Response | null>[] = [];
    if (Object.keys(cambio).length) {
      pedidos.push(
        fetch(`/api/turnos/${turno.id}/datos`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(cambio) }).catch(() => null)
      );
    }
    if (editando.origen && editando.origen !== (turno.origen ?? "")) {
      pedidos.push(
        fetch(`/api/contacts/${turno.contactId}/oportunidad`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ oportunidadId: turno.oportunidadId, origen: editando.origen }),
        }).catch(() => null)
      );
    }
    if (editando.tambienContacto && editando.nombre.trim() !== turno.contactoNombre) {
      pedidos.push(
        fetch(`/api/contacts/${turno.contactId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: editando.nombre.trim() }),
        }).catch(() => null)
      );
    }
    const res = await Promise.all(pedidos);
    setEnviando(false);
    const mal = res.find((r) => !r?.ok);
    if (mal !== undefined) {
      avisar(await mensajeDe(mal, "No se pudo guardar"), "error");
      return;
    }
    avisar(`${editando.nombre.trim()}: datos guardados`);
    setEditando(null);
    onCerrar();
    await onCambio();
  }
  const [reprogramar, setReprogramar] = useState<{
    fecha: string;
    hora: string;
    profesionalId: string;
  } | null>(null);
  const [cancelando, setCancelando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const p = profesionales.find((x) => x.id === turno.profesionalId);
  const color = colorDe(p?.orden ?? 0);
  const fin = turno.desde + turno.duracionMinutos;
  const abierto = !turno.ausente && (PREAGENDA.has(turno.estado) || turno.estado === "reservo");
  const estadoTexto = turno.ausente ? "Ausente" : nombreEstado(voc, turno.estado);

  async function accion(a: "confirmar" | "asistio" | "ausente" | "cancelar" | "deshacer", hecho: string) {
    setEnviando(true);
    const res = await fetch(`/api/turnos/${turno.id}/estado`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accion: a }),
    }).catch(() => null);
    setEnviando(false);
    if (!res?.ok) {
      avisar(await mensajeDe(res, "No se pudo cambiar el turno"), "error");
      return;
    }
    avisar(`${turno.nombre}: ${hecho}`);
    onCerrar();
    await onCambio();
  }

  async function guardarReprogramacion() {
    if (!reprogramar) return;
    const [h, m] = reprogramar.hora.split(":").map(Number);
    if (h === undefined || m === undefined || Number.isNaN(h) || Number.isNaN(m)) return;
    setEnviando(true);
    const res = await fetch(`/api/turnos/${turno.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        inicio: instante(reprogramar.fecha, h * 60 + m, zona),
        profesionalId: reprogramar.profesionalId,
      }),
    }).catch(() => null);
    setEnviando(false);
    if (!res?.ok) {
      avisar(await mensajeDe(res, "No se pudo reprogramar"), "error");
      return;
    }
    avisar(`${turno.nombre}: reprogramado`);
    onCerrar();
    await onCambio();
  }

  const chip = estiloDeTurno(turno.ausente ? "no_calificado" : turno.estado, color);
  return (
    <Ventana
      titulo={turno.nombre}
      detalle={`${conMayuscula(fechaLarga(fecha))} · ${aHora(turno.desde)} a ${aHora(fin)}`}
      accion={
        <span className="whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-bold" style={chip}>
          {estadoTexto}
        </span>
      }
      onCerrar={onCerrar}
    >
      <div className="space-y-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-text-3">Doctor</dt>
          <dd>{p?.nombre ?? "—"}</dd>
          <dt className="text-text-3">Tipo</dt>
          <dd>
            {turno.tipoNombre}
            {turno.sobreturno ? " · sobreturno" : ""}
          </dd>
          <dt className="text-text-3">Teléfono</dt>
          <dd>{turno.telefono ? formatearTelefono(turno.telefono) : "—"}</dd>
          <dt className="text-text-3">Origen</dt>
          <dd>{turno.origen ?? (turno.canal === "whatsapp" ? "WhatsApp" : "—")}</dd>
          {turno.notas && (
            <>
              <dt className="text-text-3">Nota</dt>
              <dd>{turno.notas}</dd>
            </>
          )}
        </dl>

        {editando ? (
          <div className="space-y-3 rounded-lg border p-3">
            <Campo label="Paciente">
              <Input value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} maxLength={120} />
            </Campo>
            {editando.nombre.trim() !== turno.contactoNombre && (
              <label className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={editando.tambienContacto}
                  onChange={(e) => setEditando({ ...editando, tambienContacto: e.target.checked })}
                />
                Cambiar también el nombre del contacto («{turno.contactoNombre}»)
              </label>
            )}
            {tipos.length > 0 && (
              <Campo label="Tipo">
                <Select value={editando.tipoId} onValueChange={(v) => setEditando({ ...editando, tipoId: v })}>
                  {tipos.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.nombre}
                    </option>
                  ))}
                </Select>
              </Campo>
            )}
            <Campo label="Origen">
              <Select value={editando.origen} onValueChange={(v) => setEditando({ ...editando, origen: v })}>
                <option value="">Sin origen</option>
                {[...new Set([...(turno.origen ? [turno.origen] : []), ...origenes, ORIGEN_NO_SABE])].map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </Select>
            </Campo>
            <Campo label="Nota">
              <Input value={editando.notas} onChange={(e) => setEditando({ ...editando, notas: e.target.value })} maxLength={500} />
            </Campo>
            <div className="flex gap-2">
              <Button onClick={() => void guardarDatos()} disabled={enviando || !editando.nombre.trim()}>
                {enviando ? "Guardando…" : "Guardar"}
              </Button>
              <Button variant="ghost" onClick={() => setEditando(null)}>
                Volver
              </Button>
            </div>
          </div>
        ) : reprogramar ? (
          <div className="space-y-3 rounded-lg border p-3">
            <div className="grid grid-cols-2 gap-2">
              <Campo label="Fecha">
                <Input type="date" value={reprogramar.fecha} onChange={(e) => setReprogramar({ ...reprogramar, fecha: e.target.value })} />
              </Campo>
              <Campo label="Hora">
                <Input
                  type="time"
                  step={300}
                  value={reprogramar.hora}
                  onChange={(e) => setReprogramar({ ...reprogramar, hora: e.target.value })}
                />
              </Campo>
            </div>
            <Campo label="Doctor">
              <Select value={reprogramar.profesionalId} onValueChange={(v) => setReprogramar({ ...reprogramar, profesionalId: v })}>
                {profesionales.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.nombre}
                  </option>
                ))}
              </Select>
            </Campo>
            <p className="text-[12.5px] text-text-3">
              Se puede mover fuera del horario de atención, pero nunca encima de otro turno o de un bloqueo.
            </p>
            <div className="flex gap-2">
              <Button onClick={() => void guardarReprogramacion()} disabled={enviando}>
                {enviando ? "Guardando…" : "Guardar"}
              </Button>
              <Button variant="ghost" onClick={() => setReprogramar(null)}>
                Volver
              </Button>
            </div>
          </div>
        ) : cancelando ? (
          <div className="space-y-3 rounded-lg border border-danger-soft bg-danger-tint p-3">
            <p className="text-sm">El horario queda libre y el turno deja de verse en la agenda.</p>
            <div className="flex gap-2">
              <Button variant="destructive" onClick={() => void accion("cancelar", "turno cancelado")} disabled={enviando}>
                Sí, cancelar el turno
              </Button>
              <Button variant="ghost" onClick={() => setCancelando(false)}>
                Volver
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {PREAGENDA.has(turno.estado) && (
              <Button onClick={() => void accion("confirmar", "confirmado")} disabled={enviando}>
                Confirmar
              </Button>
            )}
            {abierto && (
              <>
                <Button
                  onClick={() => void accion("asistio", nombreEstado(voc, "compro"))}
                  disabled={enviando}
                  style={{ background: "var(--success)", color: "#fff" }}
                >
                  {nombreEstado(voc, "compro")}
                </Button>
                <Button variant="outline" onClick={() => void accion("ausente", "ausente")} disabled={enviando}>
                  Ausente
                </Button>
                <Button
                  variant="outline"
                  onClick={() =>
                    setReprogramar({
                      fecha,
                      hora: aHoraInput(turno.desde),
                      profesionalId: turno.profesionalId,
                    })
                  }
                  disabled={enviando}
                >
                  Reprogramar
                </Button>
              </>
            )}
            {(turno.estado === "compro" || turno.ausente) && (
              <Button variant="outline" onClick={() => void accion("deshacer", "vuelve a confirmado")} disabled={enviando}>
                Deshacer
              </Button>
            )}
            {turno.estado !== "perdido" && !turno.ausente && (
              <Button variant="outline" className="text-danger-text" onClick={() => setCancelando(true)} disabled={enviando}>
                Cancelar turno
              </Button>
            )}
          </div>
        )}

        {!editando && !reprogramar && !cancelando && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setEditando({
                nombre: turno.nombre,
                tipoId: turno.tipoId ?? tipos.find((x) => x.nombre === turno.tipoNombre)?.id ?? "",
                origen: turno.origen ?? "",
                notas: turno.notas ?? "",
                tambienContacto: false,
              })
            }
          >
            Editar datos del turno
          </Button>
        )}
        <Link href={`/oportunidades/${turno.oportunidadId}`} className={buttonVariants({ variant: "ghost", size: "sm" })}>
          <ExternalLink className="size-4" /> Ver {voc.singular.toLowerCase()} completo
        </Link>
      </div>
    </Ventana>
  );
}

// ─── Detalle de un bloqueo ──────────────────────────────────────────────

export function DetalleBloqueo({
  bloqueo,
  zona,
  onCerrar,
  onCambio,
}: {
  bloqueo: BloqueoDia;
  zona: string;
  onCerrar: () => void;
  onCambio: () => Promise<void> | void;
}) {
  const avisar = useAvisoGuardado();
  const [enviando, setEnviando] = useState(false);
  const desde = enZona(bloqueo.desde, zona);
  const hasta = enZona(bloqueo.hasta, zona);
  const cuando =
    desde.fecha === hasta.fecha
      ? `${conMayuscula(fechaLarga(desde.fecha))}, de ${aHora(desde.minutos)} a ${aHora(hasta.minutos)}`
      : `Del ${fechaLarga(desde.fecha)} ${aHora(desde.minutos)} al ${fechaLarga(hasta.fecha)} ${aHora(hasta.minutos)}`;

  async function quitar() {
    setEnviando(true);
    const res = await fetch(`/api/turnos/bloqueos/${bloqueo.id}`, {
      method: "DELETE",
    }).catch(() => null);
    setEnviando(false);
    if (!res?.ok) {
      avisar(await mensajeDe(res, "No se pudo quitar el bloqueo"), "error");
      return;
    }
    avisar("Bloqueo quitado");
    onCerrar();
    await onCambio();
  }

  return (
    <Ventana titulo={bloqueo.motivo ? `Bloqueado · ${bloqueo.motivo}` : "Bloqueado"} detalle={cuando} onCerrar={onCerrar}>
      <div className="space-y-4">
        <p className="text-sm text-text-2">
          {bloqueo.profesionalId === null ? "Todo el consultorio." : "Solo este doctor."} En ese rato no se dan turnos.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onCerrar}>
            Volver
          </Button>
          <Button variant="outline" className="text-danger-text" onClick={() => void quitar()} disabled={enviando}>
            Quitar el bloqueo
          </Button>
        </div>
      </div>
    </Ventana>
  );
}

/** v11 — Confirmar que un turno arrastrado pasa a otro horario. */
export function ConfirmarMover({
  turno,
  desde,
  profesional,
  fecha,
  zona,
  onCerrar,
  onCambio,
}: {
  turno: TurnoDia;
  desde: number;
  /** Si pasa a otro doctor. */
  profesional: { id: string; nombre: string } | null;
  fecha: string;
  zona: string;
  onCerrar: () => void;
  onCambio: () => Promise<void> | void;
}) {
  const avisar = useAvisoGuardado();
  const [enviando, setEnviando] = useState(false);

  async function mover() {
    setEnviando(true);
    const res = await fetch(`/api/turnos/${turno.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inicio: instante(fecha, desde, zona), profesionalId: profesional?.id ?? turno.profesionalId }),
    }).catch(() => null);
    setEnviando(false);
    if (!res?.ok) {
      avisar(await mensajeDe(res, "No se pudo mover el turno"), "error");
      onCerrar();
      return;
    }
    avisar(`${turno.nombre}: pasó a las ${aHora(desde)}${profesional ? ` con ${profesional.nombre}` : ""}`);
    onCerrar();
    await onCambio();
  }

  return (
    <Ventana titulo={`¿Mover el turno de ${turno.nombre}?`} detalle={conMayuscula(fechaLarga(fecha))} onCerrar={onCerrar}>
      <div className="space-y-4">
        <p className="text-sm text-text-2">
          {desde === turno.desde ? (
            <>A las {aHora(desde)}, ahora </>
          ) : (
            <>
              De las {aHora(turno.desde)} a las <strong>{aHora(desde)}</strong>
              {profesional ? ", " : ""}
            </>
          )}
          {profesional ? (
            <>
              con <strong>{profesional.nombre}</strong>
            </>
          ) : null}
          . Si ya le confirmaron el turno, avisale al paciente del cambio.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onCerrar}>
            No, dejarlo
          </Button>
          <Button onClick={() => void mover()} disabled={enviando}>
            {enviando ? "Moviendo…" : "Mover"}
          </Button>
        </div>
      </div>
    </Ventana>
  );
}

// ─── Nuevo turno o bloqueo ──────────────────────────────────────────────

export type Borrador = {
  modo: "turno" | "bloqueo";
  fecha: string;
  profesionalId: string;
  /** Minutos del día. */
  desde: number;
  /** Con rango (arrastre): hasta dónde. */
  hasta: number | null;
  /** Los tipos que admite el hueco (vacío = cualquiera). */
  tipos: string[];
  sobreturno: boolean;
  /** Desde «Próximo turno libre»: el tipo ya elegido. */
  tipoId?: string;
};

type FormBloqueo = {
  profesionalId: string;
  desdeFecha: string;
  desdeHora: string;
  hastaFecha: string;
  hastaHora: string;
  motivo: string;
};

/** Para la primera consulta, cuando la persona no sabe o no dice de dónde llegó. */

type LlamadaWeb = { id: string; nombre: string; origen: string | null; motivo: string | null; conClic: boolean; createdAt: string };

export function NuevoEnAgenda({
  borrador,
  zona,
  tipos,
  profesionales,
  origenes,
  soloBloqueo = false,
  onCerrar,
  onListo,
}: {
  borrador: Borrador;
  zona: string;
  tipos: readonly Tipo[];
  profesionales: readonly ProfesionalCorto[];
  origenes: readonly string[];
  /** El botón «Bloquear horario»: sin la solapa de turno. */
  soloBloqueo?: boolean;
  onCerrar: () => void;
  onListo: (fecha: string) => Promise<void> | void;
}) {
  const avisar = useAvisoGuardado();
  const [modo, setModo] = useState(borrador.modo);
  const [profesionalId, setProfesionalId] = useState(borrador.profesionalId);
  const elegirTipo = (pid: string) => {
    const daEste = tiposDe(tipos, pid);
    const delHueco = borrador.tipos.length ? daEste.filter((t) => borrador.tipos.includes(t.id)) : [];
    return (
      daEste.find((t) => t.id === borrador.tipoId)?.id ?? delHueco[0]?.id ?? daEste.find((t) => t.porDefecto)?.id ?? daEste[0]?.id ?? ""
    );
  };
  const [tipoId, setTipoId] = useState(() => elegirTipo(borrador.profesionalId));
  const [contacto, setContacto] = useState<ContactoElegido | null>(null);
  const [origen, setOrigen] = useState("");
  const [notas, setNotas] = useState("");
  // 073 — Si llamó desde la web, el turno se ata a ese registro (origen y Google Ads).
  const [llamadas, setLlamadas] = useState<LlamadaWeb[]>([]);
  const [llamadaId, setLlamadaId] = useState<string | null>(null);
  useEffect(() => {
    setLlamadas([]);
    setLlamadaId(null);
    const nombre = contacto?.name?.trim();
    if (!nombre || nombre.length < 3) return;
    let vivo = true;
    void fetch(`/api/leads-web/sugeridos?nombre=${encodeURIComponent(nombre)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { llamadas: LlamadaWeb[] } | null) => {
        if (vivo) setLlamadas(d?.llamadas ?? []);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [contacto?.name]);
  // El turno hereda el origen que el CRM ya sabe de esa persona: su registro
  // de la web o su consulta abierta. La recepción lo puede cambiar.
  const [paciente, setPaciente] = useState("");
  useEffect(() => {
    if (!contacto) return;
    let vivo = true;
    void (async () => {
      const [web, op] = await Promise.all([
        fetch(`/api/leads-web/contacto/${contacto.id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch(`/api/contacts/${contacto.id}/oportunidad`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      const sabido: string | null =
        (web as { lead?: { origen?: string | null } } | null)?.lead?.origen ??
        (op as { abierta?: { origen?: string | null } } | null)?.abierta?.origen ??
        null;
      if (vivo && sabido) setOrigen((o) => o || sabido);
    })();
    return () => {
      vivo = false;
    };
  }, [contacto]);
  function elegirLlamada(l: LlamadaWeb | null) {
    setLlamadaId(l?.id ?? null);
    if (l?.origen && origenes.includes(l.origen)) setOrigen(l.origen);
  }
  const [sobreturno, setSobreturno] = useState(borrador.sobreturno);
  const [bloqueo, setBloqueo] = useState<FormBloqueo>(() => ({
    profesionalId: soloBloqueo ? "" : borrador.profesionalId,
    desdeFecha: borrador.fecha,
    desdeHora: soloBloqueo ? "" : aHoraInput(borrador.desde),
    hastaFecha: borrador.fecha,
    hastaHora: soloBloqueo ? "" : aHoraInput(Math.min(borrador.hasta ?? borrador.desde + 30, 24 * 60 - 1)),
    motivo: "",
  }));
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  // Día y hora se pueden mover a mano: la recepción acomoda un turno donde
  // quiera, aunque no caiga en la grilla ni en el horario del doctor.
  const [fecha, setFecha] = useState(borrador.fecha);
  const [hora, setHora] = useState(() => aHoraInput(borrador.desde));
  const desde = (() => {
    const [h, m] = hora.split(":").map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h! * 60 + m! : borrador.desde;
  })();
  const tipo = tipos.find((t) => t.id === tipoId);
  const rango = borrador.hasta !== null ? borrador.hasta - borrador.desde : null;
  const duracion = rango ?? (tipo ? duracionCon(tipo, profesionalId) : 30);
  const cuando = `${conMayuscula(fechaLarga(fecha))} · ${aHora(desde)} a ${aHora(desde + duracion)}`;

  async function darTurno(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!contacto) return setError("Elegí el paciente o cargá uno nuevo");
    if (!tipoId) return setError("Elegí el tipo de consulta");
    // En primera consulta, el origen es lo que se cobra por resultado: con un
    // toque, o «No sabe».
    if (!origen && /primera/i.test(tipo?.nombre ?? "")) return setError("Elegí de dónde llegó (o «No sabe»)");
    setEnviando(true);
    const res = await fetch("/api/turnos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        contactId: contacto.id,
        nombre: paciente.trim() || contacto.name,
        profesionalId,
        tipoId,
        inicio: instante(fecha, desde, zona),
        notas: notas.trim() || null,
        origen: origen || null,
        leadWebId: llamadaId,
        forzarHorario: true,
        sobreturno,
        duracionMinutos: rango,
      }),
    }).catch(() => null);
    setEnviando(false);
    if (!res?.ok) return setError(await mensajeDe(res, "No se pudo dar el turno"));
    const quien = paciente.trim() || contacto.name;
    avisar(sobreturno ? `Sobreturno para ${quien}` : `Turno para ${quien}`);
    onCerrar();
    await onListo(fecha);
  }

  async function bloquear(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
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
    if (!res?.ok) return setError(await mensajeDe(res, "No se pudo bloquear"));
    avisar("Horario bloqueado");
    onCerrar();
    await onListo(bloqueo.desdeFecha);
  }

  return (
    <Ventana
      titulo={modo === "turno" ? (sobreturno ? "Nuevo sobreturno" : "Nuevo turno") : "Bloquear horario"}
      detalle={modo === "turno" ? cuando : "En ese rato no se dan turnos."}
      onCerrar={onCerrar}
    >
      <div className="space-y-4">
        {!soloBloqueo && (
          <div role="tablist" aria-label="Qué cargar" className="inline-flex gap-1 rounded-full border p-1">
            {(
              [
                ["turno", "Turno"],
                ["bloqueo", "Bloquear horario"],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={modo === m}
                onClick={() => {
                  setError(null);
                  setModo(m);
                }}
                className={cn(
                  "rounded-full px-3.5 py-1.5 text-[13.5px] font-semibold",
                  modo === m ? "bg-foreground text-background" : "hover:bg-accent",
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {modo === "turno" ? (
          <form onSubmit={(e) => void darTurno(e)} className="space-y-3">
            <Campo label="Paciente">
              <ElegirContacto value={contacto} onChange={setContacto} />
            </Campo>
            {contacto && (
              <Campo label="Paciente, si es otra persona">
                <Input
                  value={paciente}
                  onChange={(e) => setPaciente(e.target.value)}
                  maxLength={120}
                  placeholder={`Ej.: el esposo o un hijo de ${contacto.name.split(" ")[0]}`}
                />
              </Campo>
            )}
            {llamadas.length > 0 && (
              <fieldset className="space-y-1.5 rounded-md border border-border p-3">
                <legend className="px-1 text-xs font-medium text-text-2">¿Llamó desde la web?</legend>
                {llamadas.map((l) => (
                  <label key={l.id} className="flex items-start gap-2.5 text-sm">
                    <input
                      type="radio"
                      name="llamada-web"
                      className="mt-0.5 size-4"
                      checked={llamadaId === l.id}
                      onChange={() => elegirLlamada(l)}
                    />
                    <span>
                      {l.nombre} · {new Date(l.createdAt).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                      <span className="block text-[12.5px] text-text-3">
                        {l.conClic ? "Anuncio de Google" : (l.origen ?? "Página web")}
                        {l.motivo ? ` · ${l.motivo}` : ""}
                      </span>
                    </span>
                  </label>
                ))}
                <label className="flex items-center gap-2.5 text-sm">
                  <input type="radio" name="llamada-web" className="size-4" checked={llamadaId === null} onChange={() => elegirLlamada(null)} />
                  No, es otra persona
                </label>
              </fieldset>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Campo label="Día">
                <Input type="date" value={fecha} onChange={(e) => e.target.value && setFecha(e.target.value)} />
              </Campo>
              <Campo label="Hora">
                <Input type="time" step={300} value={hora} onChange={(e) => e.target.value && setHora(e.target.value)} />
              </Campo>
            </div>
            <Campo label="Doctor">
              <Select
                value={profesionalId}
                onValueChange={(v) => {
                  setProfesionalId(v);
                  setTipoId(elegirTipo(v));
                }}
              >
                {profesionales
                  .filter((x) => x.activo || x.id === profesionalId)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.nombre}
                    </option>
                  ))}
              </Select>
            </Campo>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-text-2">Tipo</span>
              <div className="flex flex-wrap gap-1.5">
                {tiposDe(tipos, profesionalId).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTipoId(t.id)}
                    className={pildora(tipoId === t.id)}
                    aria-pressed={tipoId === t.id}
                  >
                    {t.nombre} · {duracionCon(t, profesionalId)} min
                  </button>
                ))}
              </div>
              {rango !== null && (
                <span className="text-[12.5px] text-text-3">Dura {rango} minutos, el rango que elegiste en la agenda.</span>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Campo label={/primera/i.test(tipo?.nombre ?? "") ? "Origen (obligatorio)" : "Origen"}>
                <Select value={origen} onValueChange={setOrigen} placeholder="Sin origen">
                  <option value="">Sin origen</option>
                  {origenes.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                  {!origenes.includes(ORIGEN_NO_SABE) && <option value={ORIGEN_NO_SABE}>{ORIGEN_NO_SABE}</option>}
                </Select>
              </Campo>
              <Campo label="Nota (administrativa)">
                <Input value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={500} placeholder="Ej.: viene con la hija" />
              </Campo>
            </div>
            <label className="flex items-start gap-2.5 text-sm">
              <input type="checkbox" className="mt-0.5 size-5" checked={sobreturno} onChange={(e) => setSobreturno(e.target.checked)} />
              <span>
                Es sobreturno (va encima de otro turno)
                <span className="block text-[12.5px] text-text-3">Solo para pacientes que ya se atendieron, con el OK del doctor.</span>
              </span>
            </label>
            {error && <p className="text-sm text-danger-text">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onCerrar}>
                Cancelar
              </Button>
              <Button type="submit" disabled={enviando}>
                {enviando ? "Guardando…" : "Dar turno"}
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => void bloquear(e)} className="space-y-3">
            <Campo label="A quién">
              <Select value={bloqueo.profesionalId} onValueChange={(v) => setBloqueo({ ...bloqueo, profesionalId: v })}>
                <option value="">Todo el consultorio</option>
                {profesionales.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.nombre}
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
            <p className="text-[12.5px] text-text-3">
              Sin horas, se bloquean los días enteros. Un feriado es un bloqueo de todo el consultorio.
            </p>
            <Campo label="Motivo (opcional)">
              <Input
                value={bloqueo.motivo}
                onChange={(e) => setBloqueo({ ...bloqueo, motivo: e.target.value })}
                maxLength={120}
                placeholder="Ej.: Congreso"
              />
            </Campo>
            {error && <p className="text-sm text-danger-text">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={onCerrar}>
                Cancelar
              </Button>
              <Button type="submit" disabled={enviando}>
                {enviando ? "Guardando…" : "Bloquear"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Ventana>
  );
}
