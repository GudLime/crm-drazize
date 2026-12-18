"use client";

import { MessageCircle, Send } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { TurnosDelDia } from "@/components/turnos/turnos-del-dia";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { ORIGEN_NO_SABE } from "@/lib/origenes";
import { POR_VENCER_MS, etiquetaVence } from "@/lib/filtros-bandeja";
import { useAvisoGuardado } from "@/components/ui/aviso-guardado";
import { useVocabulario } from "@/components/vocabulario";
import { cn } from "@/lib/utils";
import { nombreEstado } from "@/lib/vocabulario";
import type { HoyDto } from "@/server/turnos/hoy";

/**
 * v11 — Hoy: arriba las preagendas de la IA y los turnos del día (con
 * Asistió y Ausente), después la agenda de hoy por doctor y al final las
 * confirmaciones de mañana. Cada bloque vacío lo dice en una línea.
 */

const fmtDia = new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long" });
const fmtHora = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });

function cuando(iso: string, hoy: string, manana: string): string {
  const d = new Date(iso);
  const dia = d.toLocaleDateString("en-CA");
  const hora = fmtHora.format(d);
  if (dia === hoy) return `Hoy ${hora}`;
  if (dia === manana) return `Mañana ${hora}`;
  return `${fmtDia.format(d)} ${hora}`;
}

function Bloque({ titulo, cuenta, children, accion }: { titulo: string; cuenta?: number; children: React.ReactNode; accion?: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[15px] font-bold">
          {titulo}
          {cuenta !== undefined && cuenta > 0 && <Badge variant="secondary">{cuenta}</Badge>}
        </h3>
        {accion}
      </div>
      {children}
    </section>
  );
}

export function HoyClient() {
  const voc = useVocabulario();
  const avisar = useAvisoGuardado();
  const [hoy, setHoy] = useState<HoyDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<string | null>(null);
  // Marcar en un bloque recarga los otros: los turnos de hoy salen de la misma agenda.
  const [rev, setRev] = useState(0);
  // Dos pestañas: los turnos del día (lo que más se mira) y lo que hay que responder.
  const [pestana, setPestana] = useState<"turnos" | "pendientes">("turnos");
  const [verTodos, setVerTodos] = useState(false);

  const cargar = useCallback(async () => {
    const res = await fetch("/api/hoy").catch(() => null);
    if (!res?.ok) {
      setError("No se pudo cargar el día");
      return;
    }
    setError(null);
    setHoy((await res.json()) as HoyDto);
  }, []);

  useEffect(() => {
    void cargar();
    const id = window.setInterval(() => {
      setRev((r) => r + 1);
      void cargar();
    }, 60_000);
    return () => window.clearInterval(id);
  }, [cargar]);

  // Los orígenes de Ajustes → Orígenes, para la lista de primeras consultas sin origen.
  const [origenes, setOrigenes] = useState<string[]>([]);
  useEffect(() => {
    void fetch("/api/origenes")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { origenes: { nombre: string }[] } | null) => setOrigenes(d?.origenes.map((o) => o.nombre) ?? []))
      .catch(() => {});
  }, []);

  async function ponerOrigen(t: HoyDto["sinOrigen"][number], origen: string) {
    setEnviando(t.turnoId);
    const res = await fetch(`/api/contacts/${t.contactId}/oportunidad`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ oportunidadId: t.oportunidadId, origen }),
    }).catch(() => null);
    setEnviando(null);
    if (!res?.ok) {
      avisar("No se pudo guardar el origen", "error");
      return;
    }
    avisar(`${t.nombre}: ${origen}`);
    await cargar();
  }

  async function confirmar(turnoId: string, nombre: string) {
    setEnviando(turnoId);
    const res = await fetch(`/api/turnos/${turnoId}/estado`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accion: "confirmar" }),
    }).catch(() => null);
    setEnviando(null);
    if (!res?.ok) {
      avisar("No se pudo confirmar el turno", "error");
      return;
    }
    avisar(`${nombre}: ${nombreEstado(voc, "reservo").toLowerCase()}`);
    await cargar();
  }

  async function enviarConfirmaciones() {
    setEnviando("confirmaciones");
    const res = await fetch("/api/hoy/confirmaciones", { method: "POST" }).catch(() => null);
    setEnviando(null);
    const data = (await res?.json().catch(() => null)) as
      | { enviados: number; fallidos: { nombre: string; motivo: string }[]; error?: { message?: string } }
      | null;
    if (!res?.ok || !data) {
      avisar(data?.error?.message ?? "No se pudieron enviar las confirmaciones", "error");
      return;
    }
    avisar(
      data.fallidos.length
        ? `Enviadas ${data.enviados}. No salieron: ${data.fallidos.map((f) => f.nombre).join(", ")}`
        : `Enviadas ${data.enviados}`,
      data.fallidos.length ? "error" : undefined
    );
    await cargar();
  }

  if (error) return <p className="text-sm text-danger-text">{error}</p>;
  if (!hoy) return <p className="text-sm text-text-3">Cargando…</p>;

  const pendientes = hoy.confirmaciones.filter((c) => !c.enviada).length;
  const p = hoy.plantilla;
  const avisoPlantilla =
    p.estado === "lista"
      ? null
      : p.estado === "sin_plantilla"
        ? "Para mandarlas desde acá falta elegir la plantilla en Configuración → Turnos."
        : p.estado === "no_existe"
          ? `La plantilla «${p.nombre}» no está cargada en Plantillas.`
          : `La plantilla «${p.nombre}» espera la aprobación de Meta. Mientras tanto, confirmá desde cada chat.`;

  const porResponder = hoy.anunciosSinResponder.length + hoy.preagendas.length + hoy.sinOrigen.length;

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex gap-1 border-b" role="tablist">
        {(
          [
            ["turnos", "Turnos de hoy", 0],
            ["pendientes", "Por responder", porResponder],
          ] as const
        ).map(([id, label, n]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={pestana === id}
            onClick={() => setPestana(id)}
            className={cn(
              "-mb-px flex items-center gap-2 border-b-2 px-3 py-2 text-[14px] font-semibold",
              pestana === id ? "border-foreground text-foreground" : "border-transparent text-text-3 hover:text-foreground"
            )}
          >
            {label}
            {n > 0 && <Badge variant={hoy.anunciosSinResponder.some((a) => Date.parse(a.vence) - Date.now() <= POR_VENCER_MS) ? "destructive" : "secondary"}>{n}</Badge>}
          </button>
        ))}
      </div>

      {pestana === "turnos" ? (
        <div className="space-y-4">
          <Bloque titulo="Turnos de hoy">
            <TurnosDelDia key={rev} embebido />
          </Bloque>
        <Bloque
          titulo="Confirmaciones de mañana"
          cuenta={pendientes}
          accion={
            hoy.confirmaciones.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void enviarConfirmaciones()}
                disabled={p.estado !== "lista" || pendientes === 0 || enviando === "confirmaciones"}
              >
                <Send className="size-4" />
                {enviando === "confirmaciones" ? "Enviando…" : pendientes ? `Enviar a ${pendientes}` : "Todas enviadas"}
              </Button>
            )
          }
        >
          {avisoPlantilla && hoy.confirmaciones.length > 0 && <p className="text-[13px] text-text-3">{avisoPlantilla}</p>}
          {hoy.confirmaciones.length === 0 ? (
            <p className="text-sm text-text-3">Mañana no hay turnos dados.</p>
          ) : (
            <ul className="divide-y">
              {hoy.confirmaciones.map((c) => (
                <li key={c.turnoId} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0">
                    <strong className="tabular-nums">{c.hora}</strong> {c.nombre}
                    <span className="text-[13px] text-text-3"> · {c.profesional}</span>
                  </span>
                  <span className={cn("text-[12.5px]", c.enviada ? "text-success-text" : "text-text-3")}>
                    {c.enviada ? "Confirmación enviada" : nombreEstado(voc, c.estado)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Bloque>
        </div>
      ) : (
        <div className="space-y-4">
          {porResponder === 0 && <p className="text-sm text-text-3">No hay nada pendiente. 🎉</p>}
      {hoy.anunciosSinResponder.length > 0 && (
        <div>
          <Bloque titulo="Escribieron desde Google Ads o la web" cuenta={hoy.anunciosSinResponder.length}>
            <p className="text-[13px] text-text-3">Esperan respuesta. Pasadas 24 h del último mensaje, WhatsApp solo deja escribirles con plantilla.</p>
            <ul className="divide-y">
              {(verTodos ? hoy.anunciosSinResponder : hoy.anunciosSinResponder.slice(0, 5)).map((a) => {
                const resta = Date.parse(a.vence) - Date.now();
                return (
                  <li key={a.conversationId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0">
                      <p className="font-semibold">{a.nombre}</p>
                      <p className="text-[13px] text-text-3">{a.origen}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={resta <= POR_VENCER_MS ? "destructive" : "secondary"}>{etiquetaVence(Math.max(0, resta))}</Badge>
                      <Link href={`/inbox?contact=${a.contactId}`} className={buttonVariants({ size: "sm" })}>
                        <MessageCircle className="mr-1 h-4 w-4" strokeWidth={1.8} />
                        Responder
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
            {hoy.anunciosSinResponder.length > 5 && (
              <Button size="sm" variant="ghost" onClick={() => setVerTodos(!verTodos)}>
                {verTodos ? "Ver menos" : `Ver los ${hoy.anunciosSinResponder.length}`}
              </Button>
            )}
          </Bloque>
        </div>
      )}
          {hoy.preagendas.length > 0 && (
      <Bloque titulo={`${nombreEstado(voc, "visito")} para confirmar`} cuenta={hoy.preagendas.length}>
        {hoy.preagendas.length === 0 ? (
          <p className="text-sm text-text-3">No hay turnos esperando confirmación.</p>
        ) : (
          <ul className="divide-y">
            {hoy.preagendas.map((t) => (
              <li key={t.turnoId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <Link href={`/contacts/${t.contactId}`} className="font-semibold hover:underline">
                    {t.nombre}
                  </Link>
                  <p className="text-[13px] text-text-3">
                    {cuando(t.inicio, hoy.fecha, hoy.manana)} · {t.profesional} · {t.tipo}
                    {t.porLaIa ? " · lo dio la IA" : ""}
                  </p>
                </div>
                <div className="flex gap-1.5">
                  {t.conversationId && (
                    <Link
                      href={`/inbox?conversation=${t.conversationId}`}
                      className={buttonVariants({ variant: "ghost", size: "sm" })}
                      aria-label={`Abrir el chat de ${t.nombre}`}
                    >
                      <MessageCircle className="size-4" />
                    </Link>
                  )}
                  <Button size="sm" onClick={() => void confirmar(t.turnoId, t.nombre)} disabled={enviando === t.turnoId}>
                    Confirmar
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Bloque>
          )}
      {hoy.sinOrigen.length > 0 && (
        <div>
          <Bloque titulo="Primeras consultas sin origen" cuenta={hoy.sinOrigen.length}>
            <p className="text-[13px] text-text-3">De dónde llegó cada paciente nuevo. Elegilo con un toque, o «No sabe».</p>
            <ul className="divide-y">
              {hoy.sinOrigen.map((t) => (
                <li key={t.turnoId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <Link href={`/contacts/${t.contactId}`} className="font-semibold hover:underline">
                      {t.nombre}
                    </Link>
                    <p className="text-[13px] text-text-3">
                      {cuando(t.inicio, hoy.fecha, hoy.manana)} · {t.profesional}
                    </p>
                  </div>
                  <Select
                    value=""
                    onValueChange={(v) => v && void ponerOrigen(t, v)}
                    placeholder="Elegir origen"
                    aria-label={`Origen de ${t.nombre}`}
                    disabled={enviando === t.turnoId}
                    className="w-56"
                  >
                    <option value="">Elegir origen</option>
                    {origenes.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                    {!origenes.includes(ORIGEN_NO_SABE) && <option value={ORIGEN_NO_SABE}>{ORIGEN_NO_SABE}</option>}
                  </Select>
                </li>
              ))}
            </ul>
          </Bloque>
        </div>
      )}
        </div>
      )}
    </div>
  );
}
