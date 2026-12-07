"use client";

import { CalendarCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useVocabulario } from "@/components/vocabulario";
import { cn } from "@/lib/utils";
import { nombreEstado } from "@/lib/vocabulario";
import { useHistorialPaciente } from "./paciente-turnos";

/**
 * v11 — La pestaña «Confirmar turno» del compositor: el próximo turno del
 * paciente, el mensaje de confirmación ya escrito (se puede tocar) y un botón
 * que lo pasa a Confirmado y manda el mensaje. Con la ventana cerrada solo
 * confirma: el aviso va por plantilla.
 */

const fmtDia = new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long" });
const fmtHora = new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hour12: false });

export function ConfirmarTurno({
  contactId,
  nombre,
  puedeEscribir,
  onSend,
  onListo,
}: {
  contactId: string;
  nombre: string;
  puedeEscribir: boolean;
  onSend: (texto: string) => Promise<string | null>;
  onListo: () => void;
}) {
  const voc = useVocabulario();
  const [rev, setRev] = useState(0);
  const h = useHistorialPaciente(contactId, rev);
  const proximo = h?.proximo ?? null;
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!proximo) return;
    const d = new Date(proximo.inicio);
    const pila = nombre.trim().split(/\s+/)[0] ?? "";
    setTexto(
      `Hola${pila ? ` ${pila}` : ""}, te confirmamos el turno con ${proximo.profesional} el ${fmtDia.format(d)} a las ${fmtHora.format(d)}. Si no podés venir, avisanos por acá así se lo damos a otro paciente.`
    );
  }, [proximo, nombre]);

  if (!h) return <p className="py-2 text-[13px] text-text-3">Cargando…</p>;
  if (!proximo) {
    return (
      <p className="py-2 text-[13px] text-text-3">
        No tiene un turno por confirmar. Para darle uno, usá la{" "}
        <Link href="/turnos" className="font-medium underline underline-offset-2">
          agenda
        </Link>
        .
      </p>
    );
  }

  const yaConfirmado = proximo.estado === "reservo";

  async function confirmar() {
    if (!proximo) return;
    setEnviando(true);
    setError(null);
    if (!yaConfirmado) {
      const res = await fetch(`/api/turnos/${proximo.id}/estado`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accion: "confirmar" }),
      }).catch(() => null);
      if (!res?.ok) {
        setEnviando(false);
        setError("No se pudo confirmar el turno");
        return;
      }
    }
    if (puedeEscribir && texto.trim()) {
      const err = await onSend(texto.trim());
      if (err) {
        setEnviando(false);
        setError(`El turno quedó confirmado, pero el mensaje no salió: ${err}`);
        setRev((r) => r + 1);
        return;
      }
    }
    setEnviando(false);
    setRev((r) => r + 1);
    onListo();
  }

  const d = new Date(proximo.inicio);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 rounded-xl border bg-subtle px-3 py-2 text-[13px]">
        <CalendarCheck className="size-4 shrink-0 text-text-3" strokeWidth={1.8} />
        <span className="min-w-0 flex-1 truncate">
          <strong>{fmtDia.format(d).replace(/^./, (c) => c.toUpperCase())}</strong> {fmtHora.format(d)} · {proximo.profesional} · {proximo.tipo}
        </span>
        <span className="whitespace-nowrap text-[12px] text-text-2">{nombreEstado(voc, proximo.estado)}</span>
      </div>
      {puedeEscribir ? (
        <textarea
          value={texto}
          rows={3}
          aria-label="Mensaje de confirmación"
          onChange={(e) => setTexto(e.target.value)}
          className="w-full resize-none rounded-[14px] border bg-background px-3 py-2 text-sm leading-relaxed outline-none focus:border-brand"
        />
      ) : (
        <p className="text-[12.5px] text-text-3">La ventana de WhatsApp está cerrada: el turno se confirma acá y el aviso va por plantilla.</p>
      )}
      <div className="flex items-center justify-between gap-2">
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => void confirmar()}
          disabled={enviando || (yaConfirmado && (!puedeEscribir || !texto.trim()))}
          className={cn(
            "shrink-0 rounded-full bg-foreground px-3.5 py-1.5 text-xs font-semibold text-background transition-opacity",
            enviando && "opacity-40"
          )}
        >
          {enviando ? "Confirmando…" : yaConfirmado ? "Enviar confirmación" : puedeEscribir ? "Confirmar y avisar" : "Confirmar turno"}
        </button>
      </div>
    </div>
  );
}
