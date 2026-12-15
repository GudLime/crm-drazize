"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAvisoGuardado } from "@/components/ui/aviso-guardado";

/**
 * 073 — Ajustes → Google Ads: la dirección a la que la web manda cada
 * contacto, el archivo que Google Ads lee solo y el nombre de la conversión de
 * cada etapa.
 */

type Conversion = { etapa: string; nombre: string; activa: boolean };
type Ultima = { ref: string; nombre: string; etapa: string; ocurrioAt: string; valorCentavos: number | null; conClic: boolean; noImportable?: string | null };
type Repaso = {
  atados: { ref: string; nombre: string; conversationId: string }[];
  oportunidadesMarcadas: number;
  sinChat: { ref: string; nombre: string; canal: string; createdAt: string; conClic: boolean }[];
};
type Datos = {
  endpointWeb: string;
  sitios: string;
  googleActivo: boolean;
  archivo: string;
  usuario: string;
  contrasena: string;
  moneda: string;
  filaEjemplo: boolean;
  conversiones: Conversion[];
  ultimas: Ultima[];
  resumen: { ultimos30: number; vinculados: number; conClic: number };
};

const ETIQUETA: Record<string, string> = {
  recibido: "Llegó desde la web, por chat o por una llamada",
  conoce_informacion: "Recibió información",
  visito: "Le dieron un turno pendiente",
  reservo: "Confirmaron su turno · lleva el valor de la consulta",
  compro: "Vino a la consulta · lleva el importe cobrado",
};

const pesos = (c: number) => `$${(c / 100).toLocaleString("es-AR", { maximumFractionDigits: 0 })}`;
const cuando = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function Copiable({ valor, secreto = false, etiqueta }: { valor: string; secreto?: boolean; etiqueta: string }) {
  const avisar = useAvisoGuardado();
  const [ver, setVer] = useState(!secreto);
  return (
    <div className="flex items-center gap-2">
      <Input readOnly value={ver ? valor : "•".repeat(Math.min(valor.length, 24))} aria-label={etiqueta} className="font-mono text-[13px]" />
      {secreto && (
        <Button type="button" variant="ghost" size="sm" onClick={() => setVer((v) => !v)} aria-label={ver ? "Ocultar" : "Mostrar"}>
          {ver ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => void navigator.clipboard.writeText(valor).then(() => avisar(`${etiqueta}: copiado`))}
      >
        <Copy className="size-4" /> Copiar
      </Button>
    </div>
  );
}

export function GoogleAdsClient() {
  const avisar = useAvisoGuardado();
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sitios, setSitios] = useState("");
  const [conversiones, setConversiones] = useState<Conversion[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [repasando, setRepasando] = useState(false);
  const [repaso, setRepaso] = useState<Repaso | null>(null);

  const cargar = useCallback(async () => {
    const res = await fetch("/api/leads-web/ajustes").catch(() => null);
    if (!res?.ok) return setError("No se pudieron leer los ajustes.");
    const d = (await res.json()) as Datos;
    setDatos(d);
    setSitios(d.sitios);
    setConversiones(d.conversiones);
  }, []);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  async function guardar(extra: Record<string, unknown> = {}, aviso = "Guardado") {
    setGuardando(true);
    const res = await fetch("/api/leads-web/ajustes", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sitios,
        conversiones: Object.fromEntries(conversiones.map((c) => [c.etapa, { nombre: c.nombre, activa: c.activa }])),
        ...extra,
      }),
    }).catch(() => null);
    setGuardando(false);
    if (!res?.ok) return avisar("No se pudo guardar", "error");
    avisar(aviso);
    await cargar();
  }

  async function repasar() {
    setRepasando(true);
    const res = await fetch("/api/leads-web/repasar", { method: "POST" }).catch(() => null);
    setRepasando(false);
    if (!res?.ok) return avisar("No se pudo repasar", "error");
    setRepaso((await res.json()) as Repaso);
    await cargar();
  }

  if (error) return <p className="text-sm text-danger-text">{error}</p>;
  if (!datos) return <p className="text-sm text-text-3">Cargando…</p>;

  return (
    <div className="max-w-3xl space-y-5">
      <Card>
        <CardHeader>
          <CardTitle>La web</CardTitle>
          <CardDescription>
            El formulario del sitio manda acá cada persona que toca WhatsApp o Llamar, con de dónde llegó. El chat que entra
            con su código queda atado a ese registro y la oportunidad toma el origen sola.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-text-2">Dirección para el sitio</span>
            <Copiable valor={datos.endpointWeb} etiqueta="Dirección para el sitio" />
          </div>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-text-2">Sitios que pueden mandar contactos (uno por línea)</span>
            <Textarea value={sitios} onChange={(e) => setSitios(e.target.value)} rows={2} placeholder="https://drazize.com.ar" />
          </label>
          <p className="text-[13px] text-text-3">
            Últimos 30 días: {datos.resumen.ultimos30} contactos desde la web, {datos.resumen.vinculados} atados a un chat o un
            turno, {datos.resumen.conClic} con clic de un anuncio.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1.5">
              <CardTitle>Archivo para Google Ads</CardTitle>
              <CardDescription>
                Google Ads lo lee solo una vez por día. En Google Ads: Objetivos → Conversiones → Cargas → Programaciones →
                fuente HTTPS. Pegá la dirección, el usuario y la contraseña.
              </CardDescription>
            </div>
            <Switch
              checked={datos.googleActivo}
              onCheckedChange={(v) => void guardar({ googleActivo: v }, v ? "Archivo publicado" : "Archivo apagado")}
              label="Publicar el archivo"
              disabled={guardando}
            />
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-text-2">Dirección del archivo</span>
            <Copiable valor={datos.archivo} etiqueta="Dirección del archivo" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-text-2">Usuario</span>
              <Copiable valor={datos.usuario} etiqueta="Usuario" />
            </div>
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-text-2">Contraseña</span>
              <Copiable valor={datos.contrasena} etiqueta="Contraseña" secreto />
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={guardando}
            onClick={() => void guardar({ renovarClaveGoogle: true }, "Contraseña nueva: cargala también en Google Ads")}
          >
            Cambiar la contraseña
          </Button>
          <div className="flex items-start justify-between gap-4 rounded-md border border-border p-3">
            <div className="space-y-0.5">
              <span className="block text-sm font-medium">Fila de ejemplo para configurar la conexión</span>
              <span className="block text-[12.5px] text-text-3">
                Google Ads no deja crear la conexión si el archivo no tiene al menos una fila. Prendido, suma al final una fila
                de prueba (TEST_CONFIGURACION_GUDLIME, ayer a las 12) que no es una conversión real. Apagalo cuando termines.
              </span>
            </div>
            <Switch
              checked={datos.filaEjemplo}
              onCheckedChange={(v) => void guardar({ filaEjemplo: v }, v ? "Fila de ejemplo prendida" : "Fila de ejemplo apagada")}
              label="Fila de ejemplo para configurar la conexión"
              disabled={guardando}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Conversiones</CardTitle>
          <CardDescription>
            Una por etapa, solo de quien llegó por un anuncio. Cada nombre tiene que ser igual al de su acción de conversión en
            Google Ads (importada, de clics). Cuál optimiza la campaña se elige allá, como principal.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {conversiones.map((c, i) => (
            <div key={c.etapa} className="flex items-center gap-3">
              <Switch
                checked={c.activa}
                onCheckedChange={(v) => setConversiones((cs) => cs.map((x, j) => (j === i ? { ...x, activa: v } : x)))}
                label={`Mandar ${c.nombre}`}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <Input
                  value={c.nombre}
                  onChange={(e) => setConversiones((cs) => cs.map((x, j) => (j === i ? { ...x, nombre: e.target.value } : x)))}
                  maxLength={100}
                  aria-label={`Nombre de la conversión: ${ETIQUETA[c.etapa] ?? c.etapa}`}
                />
                <span className="mt-1 block text-[12.5px] text-text-3">{ETIQUETA[c.etapa] ?? c.etapa}</span>
              </div>
            </div>
          ))}
          <div className="flex justify-end">
            <Button type="button" disabled={guardando} onClick={() => void guardar()}>
              Guardar
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Registros sin chat</CardTitle>
          <CardDescription>
            Busca el chat de cada persona que escribió desde la web y todavía no quedó atada, y vuelve a marcar Google Ads
            en todos los que llegaron por un anuncio. El CRM lo hace solo; esto sirve para revisar.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Button variant="outline" onClick={() => void repasar()} disabled={repasando}>
            {repasando ? "Buscando…" : "Buscar sus chats"}
          </Button>
          {repaso && (
            <div className="space-y-2 text-sm">
              <p>
                {repaso.atados.length === 1 ? "Se ató 1 chat" : `Se ataron ${repaso.atados.length} chats`}
                {repaso.atados.length > 0 && `: ${repaso.atados.map((a) => a.nombre).join(", ")}`}.{" "}
                {repaso.oportunidadesMarcadas > 0 &&
                  `${repaso.oportunidadesMarcadas} ${repaso.oportunidadesMarcadas === 1 ? "turno pasó" : "turnos pasaron"} a Google Ads.`}
              </p>
              {repaso.sinChat.length === 0 ? (
                <p className="text-text-3">No quedan registros sin chat.</p>
              ) : (
                <ul className="divide-y">
                  {repaso.sinChat.map((r) => (
                    <li key={r.ref} className="flex items-baseline justify-between gap-3 py-2">
                      <span className="min-w-0 truncate">
                        {r.nombre}
                        <span className="text-text-3">
                          {" "}
                          · {r.canal === "llamada" ? "llamada" : "WhatsApp"}
                          {r.conClic ? " · con clic de anuncio" : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-text-3">{cuando(r.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Últimas conversiones</CardTitle>
        </CardHeader>
        <CardContent>
          {datos.ultimas.length === 0 ? (
            <p className="text-sm text-text-3">Todavía no hay. Aparecen cuando un chat de la web avanza de etapa.</p>
          ) : (
            <ul className="divide-y text-sm">
              {datos.ultimas.map((u) => (
                <li key={`${u.ref}-${u.etapa}`} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="min-w-0 truncate">
                    <strong className="font-semibold">{u.etapa}</strong> · {u.nombre}
                    {!u.conClic && <span className="text-text-3"> · sin clic de anuncio, no va a Google</span>}
                    {u.conClic && u.noImportable && <span className="text-text-3"> · {u.noImportable}</span>}
                  </span>
                  <span className="shrink-0 text-text-3">
                    {u.valorCentavos ? `${pesos(u.valorCentavos)} · ` : ""}
                    {cuando(u.ocurrioAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
