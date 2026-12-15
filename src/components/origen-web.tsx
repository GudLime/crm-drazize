"use client";

import { useEffect, useState } from "react";
import { Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SeccionPlegable } from "@/components/ui/seccion-plegable";

/**
 * 073 — De dónde llegó desde la web: anuncio de Google (con la palabra que
 * buscó y la campaña), el Perfil de Empresa o el sitio a secas, y qué botón
 * tocó. Sin la bandera, o si no llegó por la web, no se ve nada.
 */

type Lead = {
  ref: string;
  canal: "whatsapp" | "llamada";
  origenWeb: string | null;
  origen: string | null;
  boton: string | null;
  motivo: string | null;
  campana: string | null;
  palabraClave: string | null;
  conClic: boolean;
  createdAt: string;
};

function botonLegible(b: string | null): string | null {
  if (!b) return null;
  if (b.startsWith("zona:")) return null; // la zona ya está en el motivo
  const nombres: Record<string, string> = { hero: "el botón principal", fab: "el botón flotante", consultorio: "la sección del consultorio" };
  return nombres[b] ?? null;
}

type Candidato = { id: string; ref: string; nombre: string; createdAt: string; conClic: boolean; origen: string | null };

export function OrigenWeb({ contactId, refreshKey }: { contactId: string; refreshKey?: number }) {
  const [lead, setLead] = useState<Lead | null>(null);
  const [candidatos, setCandidatos] = useState<Candidato[]>([]);
  const [atando, setAtando] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    void fetch(`/api/leads-web/contacto/${contactId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { lead: Lead | null; candidatos?: Candidato[] } | null) => {
        if (!vivo) return;
        setLead(d?.lead ?? null);
        setCandidatos(d?.candidatos ?? []);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [contactId, refreshKey]);

  async function atar(c: Candidato) {
    setAtando(c.id);
    const res = await fetch(`/api/leads-web/contacto/${contactId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ leadWebId: c.id }),
    }).catch(() => null);
    setAtando(null);
    if (!res?.ok) return;
    const d = (await res.json()) as { lead: Lead | null };
    setLead(d.lead);
    setCandidatos([]);
  }

  // No quedó atado solo: «¿Es esta persona?», con los registros de la web
  // de su mismo nombre que llegaron poco antes de su primer mensaje.
  if (!lead && candidatos.length) {
    return (
      <SeccionPlegable titulo="Origen" resumen="¿Vino de la web?" abiertaAlInicio>
        <div className="space-y-2 px-1 pb-3 text-sm">
          <p className="text-text-2">Puede ser alguien que completó la web y escribió otra cosa. ¿Es esta persona?</p>
          {candidatos.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2">
              <span className="min-w-0">
                <span className="block truncate font-semibold">{c.nombre}</span>
                <span className="text-[12px] text-text-3">
                  {c.conClic ? "Anuncio de Google" : (c.origen ?? "Página web")} ·{" "}
                  {new Date(c.createdAt).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </span>
              </span>
              <Button size="sm" variant="outline" disabled={atando !== null} onClick={() => void atar(c)}>
                {atando === c.id ? "Atando…" : "Es esta persona"}
              </Button>
            </div>
          ))}
        </div>
      </SeccionPlegable>
    );
  }

  if (!lead) return null;
  const titulo = lead.conClic ? "Anuncio de Google" : (lead.origen ?? lead.origenWeb ?? "Página web");
  const boton = botonLegible(lead.boton);
  return (
    <SeccionPlegable titulo="Origen" resumen={`Llegó por la web · ${titulo}`}>
      <div className="flex gap-3 px-1 pb-3 text-sm">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded border bg-subtle text-text-3" aria-hidden>
          <Globe className="h-4 w-4" strokeWidth={1.7} />
        </span>
        <dl className="min-w-0 space-y-0.5">
          <dt className="font-semibold">{titulo}</dt>
          {lead.palabraClave && <dd className="text-text-2">Buscó «{lead.palabraClave}»</dd>}
          {lead.motivo && <dd className="text-text-2">Consultó por {lead.motivo.toLowerCase()}</dd>}
          {boton && <dd className="text-text-3">Tocó {boton}</dd>}
          {lead.campana && <dd className="truncate text-text-3">Campaña {lead.campana}</dd>}
          <dd className="text-text-3">
            {lead.canal === "llamada" ? "Eligió llamar" : "Abrió WhatsApp"} el{" "}
            {new Date(lead.createdAt).toLocaleDateString("es-AR", { day: "numeric", month: "short" })} · {lead.ref}
          </dd>
        </dl>
      </div>
    </SeccionPlegable>
  );
}
