"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileText,
  Inbox,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
} from "lucide-react";
import type { TemplateDto } from "@/lib/types";
import {
  countVariables,
  renderBody,
  templateWarnings,
  validateBodyVariables,
} from "@/lib/templates";
import {
  DEFAULT_TEMPLATE_LANGUAGE,
  TEMPLATE_LANGUAGE_GROUPS,
  TEMPLATE_LANGUAGES,
  templateLanguageName,
} from "@/lib/template-languages";
import { cn } from "@/lib/utils";
import { CAMPOS_MAPEO, ENTRADA_MANUAL, etiquetaEntrada, MAX_VARIABLES, PREFIJO_TEXTO } from "@/lib/plantilla-mapeo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select } from "@/components/ui/select";

type Category = "UTILITY" | "MARKETING";

const STATUS_BADGE: Record<
  TemplateDto["status"],
  { label: string; variant: "secondary" | "warning" | "success" | "destructive"; hint: string }
> = {
  draft: { label: "Borrador", variant: "secondary", hint: "Guardada, todavía sin enviar a Meta." },
  pending: { label: "En revisión", variant: "warning", hint: "Meta la está revisando. Suele tardar de unos minutos a 24 horas." },
  approved: { label: "Aprobada", variant: "success", hint: "Lista para usar desde la Bandeja o desde Contactos." },
  rejected: { label: "Rechazada", variant: "destructive", hint: "Corrígela y créala de nuevo con otro nombre." },
};

const CATEGORY: Record<Category, { label: string; description: string }> = {
  UTILITY: {
    label: "Utilidad",
    description: "Seguimiento de algo que el cliente pidió: una cita, una cotización, un pedido.",
  },
  MARKETING: {
    label: "Marketing",
    description: "Promociones, ofertas, invitaciones o volver a contactar a quien no compró.",
  },
};

/** Puntos de partida: rellenan el formulario, el dueño los ajusta a su negocio. */
const STARTERS: {
  title: string;
  name: string;
  category: Category;
  body: string;
  examples: string[];
}[] = [
  {
    title: "Seguimiento de cotización",
    name: "seguimiento_cotizacion",
    category: "UTILITY",
    body: "Hola {{1}}, te escribo para dar seguimiento a la cotización que te enviamos. ¿Tienes alguna duda o quieres que la revisemos juntos?",
    examples: ["Ana"],
  },
  {
    title: "Recordatorio de cita",
    name: "recordatorio_cita",
    category: "UTILITY",
    body: "Hola {{1}}, te recordamos tu cita del {{2}} a las {{3}}. Si necesitas cambiarla, responde a este mensaje.",
    examples: ["Ana", "martes 14 de octubre", "10:30"],
  },
  {
    title: "Retomar la conversación",
    name: "retomar_conversacion",
    category: "MARKETING",
    body: "Hola {{1}}, ¿sigues interesado en {{2}}? Esta semana tenemos lugares disponibles. Responde a este mensaje y te ayudamos.",
    examples: ["Ana", "la limpieza dental"],
  },
];

/** Meta solo acepta minúsculas, números y guion bajo en el nombre. */
function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

export function TemplatesClient() {
  const [templates, setTemplates] = useState<TemplateDto[] | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // v10 — Las variables de todas las plantillas (panel de la derecha).
  const [mapeoGlobal, setMapeoGlobal] = useState<string[]>([]);

  const refetch = useCallback(async () => {
    const res = await fetch("/api/templates").catch(() => null);
    if (!res?.ok) {
      setTemplates((current) => current ?? []);
      return;
    }
    const data = (await res.json()) as { templates: TemplateDto[]; mapeoGlobal?: string[] };
    setTemplates(data.templates);
    setMapeoGlobal(data.mapeoGlobal ?? []);
  }, []);

  /**
   * `silent`: sincronización automática al abrir la pantalla. Meta entrega
   * `message_template_status_update` al callback A NIVEL APP, que en modo
   * agencia no es el de esta instancia — sin este pull la plantilla se queda
   * "Pendiente de Meta" para siempre aunque ya esté aprobada.
   */
  const sync = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) {
        setSyncing(true);
        setSyncMsg(null);
      }
      const res = await fetch("/api/templates/sync", { method: "POST" }).catch(
        () => null
      );
      if (!silent) setSyncing(false);
      if (res?.ok) {
        const data = (await res.json()) as { updated: number };
        if (!silent) {
          setSyncMsg(
            data.updated > 0
              ? `${data.updated} plantilla(s) actualizada(s)`
              : "Todo al día"
          );
        }
        if (!silent || data.updated > 0) void refetch();
      } else if (!silent) {
        // El auto-sync falla en silencio: la lista local ya se pintó.
        const data = (await res?.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setSyncMsg(data?.error?.message ?? "No se pudo sincronizar");
      }
    },
    [refetch]
  );

  useEffect(() => {
    void refetch().then(() => sync({ silent: true }));
  }, [refetch, sync]);

  const empty = templates !== null && templates.length === 0;

  return (
    <div className="grid max-w-[1120px] gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
    <div className="min-w-0 space-y-6">
      <HowItWorks defaultOpen={empty} />

      <section className="space-y-3" aria-labelledby="tpl-list-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id="tpl-list-title" className="text-base font-semibold">
            Tus plantillas
          </h3>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={syncing}
              onClick={() => void sync()}
              title="Consulta a Meta el estado de revisión"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
              Actualizar estado
            </Button>
            {!creating && (
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus className="h-4 w-4" />
                Nueva plantilla
              </Button>
            )}
          </div>
        </div>
        {syncMsg && <p className="text-xs text-muted-foreground">{syncMsg}</p>}

        {creating && (
          <CreateForm
            onCancel={() => setCreating(false)}
            onCreated={() => {
              setCreating(false);
              void refetch();
            }}
          />
        )}

        {templates === null ? (
          <p className="text-sm text-muted-foreground">Cargando plantillas…</p>
        ) : empty ? (
          !creating && (
            <EmptyState
              icon={FileText}
              className="rounded-lg border border-dashed"
              title="Todavía no tienes plantillas"
              description="Crea la primera para poder escribirle a un cliente cuando pasen las 24 horas. Puedes empezar con un ejemplo."
              action={
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus className="h-4 w-4" />
                  Crear mi primera plantilla
                </Button>
              }
            />
          )
        ) : (
          <ul className="space-y-2">
            {templates.map((t) => (
              <li key={t.id} className="rounded-lg border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-all font-mono text-sm font-medium">{t.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {templateLanguageName(t.language)} ·{" "}
                      {CATEGORY[t.category as Category]?.label ?? t.category}
                    </p>
                  </div>
                  <Badge variant={STATUS_BADGE[t.status].variant}>
                    {STATUS_BADGE[t.status].label}
                  </Badge>
                </div>
                <p className="mt-3 whitespace-pre-wrap text-sm">{t.body}</p>
                <p
                  className={cn(
                    "mt-3 text-xs",
                    t.status === "rejected" ? "text-destructive" : "text-muted-foreground"
                  )}
                >
                  {t.status === "rejected" && t.rejectionReason
                    ? `Motivo del rechazo: ${t.rejectionReason}. ${STATUS_BADGE.rejected.hint}`
                    : STATUS_BADGE[t.status].hint}
                </p>
                {countVariables(t.body) > 0 && (
                  <MapeoVariables
                    template={t}
                    global={mapeoGlobal}
                    onGuardado={(nueva) => setTemplates((ts) => ts?.map((x) => (x.id === nueva.id ? nueva : x)) ?? ts)}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
      <VariablesGlobales
        mapeo={mapeoGlobal}
        onGuardado={(m) => {
          setMapeoGlobal(m);
          void refetch();
        }}
      />
    </div>
  );
}

/** La explicación: para qué sirven, cómo se aprueban y dónde se usan. */
function HowItWorks({ defaultOpen }: { defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  // Se abre sola la primera vez que la lista llega vacía.
  useEffect(() => {
    if (defaultOpen) setOpen(true);
  }, [defaultOpen]);

  const steps = [
    {
      icon: Plus,
      title: "Créala aquí",
      text: "Escribe el mensaje y marca con {{1}}, {{2}}… lo que cambia en cada envío, como el nombre o la fecha.",
    },
    {
      icon: Clock3,
      title: "Meta la revisa",
      text: "Tarda de unos minutos a 24 horas. El estado cambia solo a «Aprobada» o «Rechazada», con el motivo.",
    },
    {
      icon: Send,
      title: "Úsala",
      text: "En la Bandeja, cuando la ventana de 24 h está cerrada, elígela, llena las variables y envía. Para escribirle primero a alguien, usa «Escribir primero» en Contactos.",
    },
  ];

  return (
    <section className="rounded-lg border bg-card">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 p-4 text-left"
      >
        <Sparkles className="h-5 w-5 shrink-0 text-primary" />
        <span className="flex-1">
          <span className="block text-sm font-semibold">¿Para qué sirven las plantillas?</span>
          <span className="block text-xs text-muted-foreground">
            Son el único mensaje que WhatsApp te deja enviar pasadas 24 horas.
          </span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-4 border-t p-4 text-sm">
          <p className="text-muted-foreground">
            WhatsApp solo te deja escribir con libertad durante las 24 horas
            que siguen al último mensaje de tu cliente. Pasado ese tiempo —o
            para escribirle a alguien que nunca te ha escrito— necesitas un
            mensaje que Meta haya aprobado antes: una plantilla.
          </p>
          <ol className="grid gap-3 sm:grid-cols-3">
            {steps.map((s, i) => (
              <li key={s.title} className="rounded-md border bg-background p-3">
                <p className="flex items-center gap-2 font-medium">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
                    {i + 1}
                  </span>
                  {s.title}
                </p>
                <p className="mt-1.5 text-xs text-muted-foreground">{s.text}</p>
              </li>
            ))}
          </ol>
          <details className="rounded-md bg-subtle p-3">
            <summary className="cursor-pointer font-medium">Consejos para que Meta la apruebe</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">
              <li>No empieces ni termines el mensaje con una variable, y no pongas dos variables juntas.</li>
              <li>Di quién escribe y por qué: «Hola {"{{1}}"}, soy Ana de Clínica Sol…».</li>
              <li>Escribe ejemplos reales para cada variable: es lo que ve quien la revisa.</li>
              <li>Utilidad es solo para dar seguimiento a algo que el cliente pidió. Si el mensaje promociona algo, Meta la cambia a Marketing, que cuesta más por conversación.</li>
              <li>El idioma que elijas debe ser el del texto.</li>
            </ul>
          </details>
          <p className="flex flex-wrap gap-4 text-xs">
            <Link className="inline-flex items-center gap-1 underline" href="/inbox">
              <Inbox className="h-3.5 w-3.5" /> Ir a la Bandeja
            </Link>
            <Link className="inline-flex items-center gap-1 underline" href="/contacts">
              <Send className="h-3.5 w-3.5" /> Ir a Contactos
            </Link>
          </p>
        </div>
      )}
    </section>
  );
}

function CreateForm({
  onCreated,
  onCancel,
}: {
  onCreated: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [language, setLanguage] = useState(DEFAULT_TEMPLATE_LANGUAGE);
  const [category, setCategory] = useState<Category>("UTILITY");
  const [body, setBody] = useState("");
  const [examples, setExamples] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Misma validación que el servidor: avisa antes de gastar una llamada a Meta.
  const bodyError = body.trim() ? validateBodyVariables(body) : null;
  const variableCount = bodyError ? 0 : countVariables(body);
  const warnings = bodyError ? [] : templateWarnings(body);
  const preview = renderBody(
    body,
    Array.from({ length: variableCount }, (_, i) => examples[i]?.trim() || `[variable ${i + 1}]`)
  );

  function applyStarter(s: (typeof STARTERS)[number]) {
    setName(s.name);
    setCategory(s.category);
    setBody(s.body);
    setExamples(s.examples);
    setError(null);
  }

  /** Inserta la siguiente variable donde está el cursor. */
  function insertVariable() {
    const next = `{{${countVariables(body) + 1}}}`;
    const el = document.getElementById("tpl-body") as HTMLTextAreaElement | null;
    const start = el?.selectionStart ?? body.length;
    const end = el?.selectionEnd ?? body.length;
    const value = body.slice(0, start) + next + body.slice(end);
    setBody(value);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + next.length, start + next.length);
    });
  }

  async function create() {
    setSaving(true);
    setError(null);
    const res = await fetch("/api/templates", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        language,
        category,
        body,
        examples: examples.slice(0, variableCount),
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setError(data?.error?.message ?? "No se pudo crear la plantilla");
      return;
    }
    onCreated();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Nueva plantilla</CardTitle>
        <CardDescription>
          Se envía a revisión de Meta al crearla. Mientras la revisan puedes
          seguir usando el CRM.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">Empieza con un ejemplo (opcional)</p>
          <div className="flex flex-wrap gap-2">
            {STARTERS.map((s) => (
              <Button key={s.name} type="button" variant="outline" size="sm" onClick={() => applyStarter(s)}>
                {s.title}
              </Button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="tpl-name">Nombre interno</Label>
            <Input
              id="tpl-name"
              placeholder="seguimiento_cotizacion"
              value={name}
              onChange={(e) => setName(normalizeName(e.target.value))}
              maxLength={60}
            />
            <p className="text-xs text-muted-foreground">
              Solo minúsculas, números y guion bajo. Tus clientes no lo ven.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-lang">Idioma del mensaje</Label>
            <Select
              id="tpl-lang"
              value={language}
              onValueChange={(valor) => setLanguage(valor)}
              className="w-full"
            >
              {TEMPLATE_LANGUAGE_GROUPS.map((g) => (
                <optgroup key={g.id} label={g.label}>
                  {TEMPLATE_LANGUAGES.filter((l) => l.group === g.id).map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>
          </div>
        </div>

        <fieldset className="space-y-1.5">
          <legend className="text-sm font-medium">¿Para qué es?</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(Object.keys(CATEGORY) as Category[]).map((c) => (
              <label
                key={c}
                className={cn(
                  "cursor-pointer rounded-md border p-3 text-sm transition-colors",
                  category === c ? "border-primary bg-brand-tint" : "hover:bg-accent"
                )}
              >
                <input
                  type="radio"
                  name="tpl-category"
                  value={c}
                  checked={category === c}
                  onChange={() => setCategory(c)}
                  className="sr-only"
                />
                <span className="block font-medium">{CATEGORY[c].label}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{CATEGORY[c].description}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="space-y-1.5">
          <div className="flex items-end justify-between gap-2">
            <Label htmlFor="tpl-body">Mensaje</Label>
            <Button type="button" variant="ghost" size="sm" onClick={insertVariable}>
              <Plus className="h-3.5 w-3.5" />
              Insertar variable {`{{${countVariables(body) + 1}}}`}
            </Button>
          </div>
          <Textarea
            id="tpl-body"
            rows={4}
            placeholder="Hola {{1}}, te confirmo tu sesión el {{2}} a las {{3}}. Si necesitas moverla, responde a este mensaje."
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          {bodyError ? (
            <p className="text-xs text-destructive">{bodyError}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Las variables se llenan al enviar: {"{{1}}"} puede ser el nombre
              del cliente, {"{{2}}"} una fecha…
            </p>
          )}
          {warnings.map((w) => (
            <p key={w} className="flex items-start gap-1.5 text-xs text-warning-text">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {w}
            </p>
          ))}
        </div>

        {variableCount > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium">Ejemplo de cada variable</p>
            <p className="text-xs text-muted-foreground">
              Meta los usa para revisar la plantilla. No se envían a tus clientes.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {Array.from({ length: variableCount }, (_, i) => (
                <div key={i} className="flex items-center gap-2">
                  <Label htmlFor={`tpl-example-${i + 1}`} className="w-10 shrink-0 font-mono text-xs">
                    {`{{${i + 1}}}`}
                  </Label>
                  <Input
                    id={`tpl-example-${i + 1}`}
                    placeholder={i === 0 ? "Ana" : "p. ej. martes 14"}
                    value={examples[i] ?? ""}
                    onChange={(e) => {
                      const next = [...examples];
                      next[i] = e.target.value;
                      setExamples(next);
                    }}
                    maxLength={200}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {body.trim() && !bodyError && (
          <div className="space-y-1.5">
            <p className="text-sm font-medium">Así lo verá tu cliente</p>
            <div className="rounded-lg bg-chat p-4">
              <div className="ml-auto max-w-[85%] rounded-lg border border-bubble-out-border bg-bubble-out px-3 py-2 text-sm text-bubble-out-text shadow-sm">
                <p className="whitespace-pre-wrap">{preview}</p>
                <p className="mt-1 text-right text-[10px] opacity-60">10:30</p>
              </div>
            </div>
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={saving || !name.trim() || !body.trim() || bodyError !== null}
            onClick={() => void create()}
          >
            {saving ? "Enviando a Meta…" : "Crear y enviar a revisión"}
          </Button>
          <Button variant="outline" disabled={saving} onClick={onCancel}>
            Cancelar
          </Button>
        </div>
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          Cuando Meta la apruebe aparecerá en la Bandeja, lista para enviar.
        </p>
      </CardContent>
    </Card>
  );
}

/** El selector de un dato: campos del CRM, texto fijo y lo que se pase en `extra`. */
function SelectorDato({
  entrada,
  onCambio,
  etiqueta,
  primeras,
}: {
  entrada: string;
  onCambio: (e: string) => void;
  etiqueta: string;
  /** Las opciones que van arriba (value → texto). */
  primeras: [string, string][];
}) {
  const esTexto = entrada.startsWith(PREFIJO_TEXTO);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={esTexto ? "texto" : entrada}
        onValueChange={(v) => onCambio(v === "texto" ? PREFIJO_TEXTO : v)}
        aria-label={etiqueta}
        className="h-8 w-[210px] text-xs"
      >
        {primeras.map(([v, t]) => (
          <option key={v} value={v}>
            {t}
          </option>
        ))}
        {CAMPOS_MAPEO.map((c) => (
          <option key={c.id} value={c.id}>
            {c.etiqueta}
          </option>
        ))}
        <option value="texto">Texto fijo…</option>
      </Select>
      {esTexto && (
        <Input
          defaultValue={entrada.slice(PREFIJO_TEXTO.length)}
          placeholder="El texto fijo"
          maxLength={200}
          aria-label={`${etiqueta}: texto fijo`}
          className="h-8 min-w-[140px] flex-1 text-xs"
          onBlur={(e) => {
            const v = PREFIJO_TEXTO + e.target.value.trim();
            if (v !== entrada) onCambio(v);
          }}
        />
      )}
    </div>
  );
}

function textoEstado(estado: "" | "guardando" | "guardado" | "error", reposo: string): string {
  return estado === "guardando" ? "Guardando…" : estado === "guardado" ? "Guardado" : estado === "error" ? "No se pudo guardar" : reposo;
}

/**
 * v10 — Las variables de TODAS las plantillas: qué dato va en cada número.
 * Cada plantilla puede cambiar un número en particular.
 */
function VariablesGlobales({ mapeo, onGuardado }: { mapeo: string[]; onGuardado: (m: string[]) => void }) {
  const [estado, setEstado] = useState<"" | "guardando" | "guardado" | "error">("");
  // Se muestran los números en uso y uno más, hasta el máximo.
  const usados = Math.min(MAX_VARIABLES, Math.max(3, mapeo.length + 1));
  const filas = Array.from({ length: usados }, (_, i) => mapeo[i] ?? "");

  async function guardar(i: number, valor: string) {
    const sig = [...filas];
    sig[i] = valor;
    while (sig.length && !sig[sig.length - 1]) sig.pop();
    setEstado("guardando");
    const res = await fetch("/api/templates/variables", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mapeo: sig }),
    }).catch(() => null);
    if (!res?.ok) {
      setEstado("error");
      return;
    }
    onGuardado(((await res.json()) as { mapeo: string[] }).mapeo);
    setEstado("guardado");
  }

  return (
    <aside className="space-y-3 rounded-lg border bg-card p-4 lg:sticky lg:top-4">
      <div>
        <h3 className="text-sm font-semibold">Variables</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Qué dato va en cada número, para todas las plantillas (también las nuevas). Al enviar se completan solas y
          se pueden editar. {textoEstado(estado, "")}
        </p>
      </div>
      {filas.map((entrada, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="w-10 shrink-0 font-mono text-xs">{`{{${i + 1}}}`}</span>
          <SelectorDato
            entrada={entrada}
            etiqueta={`Dato de {{${i + 1}}} en todas las plantillas`}
            primeras={[["", "A mano"]]}
            onCambio={(v) => void guardar(i, v)}
          />
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        Si una plantilla usa un número para otra cosa, cambialo solo en esa plantilla.
      </p>
    </aside>
  );
}

/** v10 — Lo que una plantilla cambia respecto de las variables globales. */
function MapeoVariables({
  template,
  global,
  onGuardado,
}: {
  template: TemplateDto;
  global: string[];
  onGuardado: (t: TemplateDto) => void;
}) {
  const n = countVariables(template.body);
  const [propio, setPropio] = useState<string[]>(() => Array.from({ length: n }, (_, i) => template.mapeoPropio[i] ?? ""));
  const [estado, setEstado] = useState<"" | "guardando" | "guardado" | "error">("");

  async function guardar(i: number, valor: string) {
    const sig = [...propio];
    sig[i] = valor;
    setPropio(sig);
    setEstado("guardando");
    const res = await fetch(`/api/templates/${template.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mapeo: sig }),
    }).catch(() => null);
    if (!res?.ok) {
      setEstado("error");
      return;
    }
    onGuardado(((await res.json()) as { template: TemplateDto }).template);
    setEstado("guardado");
  }

  return (
    <div className="mt-3 space-y-2 rounded-md bg-subtle p-3">
      <p className="text-xs font-medium">
        Datos de cada variable
        <span className="ml-1.5 font-normal text-muted-foreground">
          {textoEstado(estado, "Toman lo de Variables; cambialo acá solo si esta plantilla lo usa distinto.")}
        </span>
      </p>
      {propio.map((entrada, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="w-10 shrink-0 font-mono text-xs">{`{{${i + 1}}}`}</span>
          <SelectorDato
            entrada={entrada}
            etiqueta={`Dato de {{${i + 1}}}`}
            primeras={[
              ["", `Como en Variables (${etiquetaEntrada(global[i])})`],
              [ENTRADA_MANUAL, "A mano"],
            ]}
            onCambio={(v) => void guardar(i, v)}
          />
        </div>
      ))}
    </div>
  );
}
