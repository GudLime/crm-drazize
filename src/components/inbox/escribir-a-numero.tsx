"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StartConversation } from "@/components/contacts/start-conversation";

type Resuelto = { id: string; name: string; existia: boolean };

/**
 * Un número que el paciente pasó en el chat (escrito o como contacto
 * compartido): con un toque se abre su ficha, o se crea, y se le escribe con
 * una plantilla, sin copiar y pegar. WhatsApp obliga a la plantilla para
 * escribir primero.
 */
export function EscribirANumero({ telefono, nombre, children }: { telefono: string; nombre?: string; children?: React.ReactNode }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [contacto, setContacto] = useState<Resuelto | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function resolver() {
    setAbierto(true);
    setError(null);
    const digitos = telefono.replace(/\D/g, "");
    const alta = await fetch("/api/contacts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: nombre?.trim() || telefono.trim(), phone: telefono }),
    }).catch(() => null);
    if (alta?.status === 201) {
      const d = (await alta.json()) as { contact: { id: string; name: string } };
      return setContacto({ id: d.contact.id, name: d.contact.name, existia: false });
    }
    if (alta?.status === 409) {
      const busca = await fetch(`/api/contacts?q=${encodeURIComponent(digitos.slice(-10))}`).catch(() => null);
      const d = busca?.ok ? ((await busca.json()) as { contacts?: { id: string; name: string }[] }) : null;
      const c = d?.contacts?.[0];
      if (c) return setContacto({ id: c.id, name: c.name, existia: true });
    }
    if (alta?.status === 422) {
      const d = (await alta.json().catch(() => null)) as { error?: { message?: string } } | null;
      return setError(d?.error?.message ?? "Ese número no es válido");
    }
    setError("No se pudo abrir ese número");
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void resolver()}
        className="inline-flex items-center gap-1 text-brand-ink underline underline-offset-2 hover:opacity-80"
        title="Escribirle a este número"
      >
        {children ?? telefono}
        <MessageCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
      </button>
      {abierto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-overlay p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Escribir a este número"
          onClick={() => setAbierto(false)}
        >
          <div className="w-full max-w-md rounded-lg border bg-popover p-4 text-text shadow-pop" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-baseline justify-between gap-2">
              <h3 className="font-semibold">Escribir a {contacto?.name ?? telefono}</h3>
              <Button variant="ghost" size="sm" onClick={() => setAbierto(false)}>
                Cerrar
              </Button>
            </div>
            {error && <p className="text-sm text-danger-text">{error}</p>}
            {!contacto && !error && <p className="text-sm text-text-3">Buscando el número…</p>}
            {contacto && (
              <>
                {contacto.existia && (
                  <p className="mb-3 text-sm text-text-2">
                    Ya está en el CRM.{" "}
                    <button type="button" className="underline" onClick={() => router.push(`/inbox?contact=${contacto.id}`)}>
                      Ver su chat
                    </button>
                  </p>
                )}
                <StartConversation contactId={contacto.id} onStarted={() => router.push(`/inbox?contact=${contacto.id}`)} />
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
