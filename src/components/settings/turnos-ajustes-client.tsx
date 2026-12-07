"use client";

import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { HorariosFijos, type Grilla } from "./horarios-fijos";

/**
 * 072 — Configuración → Turnos: los datos del consultorio (que también lee el
 * agente), los profesionales con su horario semanal y los tipos de consulta
 * con su duración y honorario. Se guarda todo junto.
 */

type Franja = { start: string; end: string };
type Dia = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
type Horario = Partial<Record<Dia, Franja[]>>;
type Profesional = {
  id: string | null;
  nombre: string;
  especialidad: string | null;
  horario: Horario;
  /** v11 — null = el paso del consultorio. */
  pasoMinutos: number | null;
  /** v11 — Por día; los tipos por nombre. */
  grilla: Grilla;
  activo: boolean;
};
type Tipo = {
  id: string | null;
  nombre: string;
  duracionMinutos: number;
  honorarioCentavos: number | null;
  porDefecto: boolean;
  /** Por nombre de profesional; vacío = todos. */
  profesionales: string[];
  /** v11 — Duración con un profesional en particular, por nombre. */
  duraciones: Record<string, number>;
  /** v11 — Valor con un profesional en particular (centavos), por nombre. */
  honorarios: Record<string, number>;
};
type Ajustes = {
  zonaHoraria: string;
  anticipacionDias: number;
  avisoMinutos: number;
  pasoMinutos: number;
  direccion: string | null;
  comoLlegar: string | null;
  coberturas: string | null;
  edades: string | null;
  politicaCancelacion: string | null;
  agenteEnPreagenda: boolean;
  hastaMesSiguiente: boolean;
  plantillaConfirmacion: string | null;
};
type Config = { ajustes: Ajustes; profesionales: Profesional[]; tipos: Tipo[] };

const DIAS: { clave: Dia; corto: string }[] = [
  { clave: "mon", corto: "Lun" },
  { clave: "tue", corto: "Mar" },
  { clave: "wed", corto: "Mié" },
  { clave: "thu", corto: "Jue" },
  { clave: "fri", corto: "Vie" },
  { clave: "sat", corto: "Sáb" },
  { clave: "sun", corto: "Dom" },
];

const TEXTOS: { clave: "direccion" | "comoLlegar" | "coberturas" | "edades" | "politicaCancelacion"; label: string; ayuda: string; largo?: boolean }[] = [
  { clave: "direccion", label: "Dirección", ayuda: "Av. Santa Fe 1179, 3° A, Recoleta" },
  { clave: "comoLlegar", label: "Cómo llegar", ayuda: "Subte D, estación Callao; timbre 3A", largo: true },
  { clave: "coberturas", label: "Coberturas", ayuda: "Solo particular, con factura para reintegro", largo: true },
  { clave: "edades", label: "Edades que atienden", ayuda: "De 4 a 90 años" },
  { clave: "politicaCancelacion", label: "Política de cancelación", ayuda: "Avisar con 24 horas de anticipación", largo: true },
];

function cambiarTipoEnGrilla(g: Grilla, anterior: string, nuevo: string | null): Grilla {
  return Object.fromEntries(
    Object.entries(g).map(([dia, lista]) => [
      dia,
      (lista ?? []).map((h) => ({ ...h, tipos: h.tipos.flatMap((t) => (t === anterior ? (nuevo ? [nuevo] : []) : [t])) })),
    ])
  ) as Grilla;
}

function aPesos(centavos: number | null): string {
  return centavos === null ? "" : String(centavos / 100);
}

export function TurnosAjustesClient() {
  const [config, setConfig] = useState<Config | null>(null);
  const [puedeEditar, setPuedeEditar] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState<{ tipo: "ok" | "error"; texto: string } | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/turnos/configuracion").catch(() => null);
      if (!res?.ok) return;
      const d = (await res.json()) as Config & { puedeEditar: boolean };
      setConfig({ ajustes: d.ajustes, profesionales: d.profesionales, tipos: d.tipos });
      setPuedeEditar(d.puedeEditar);
    })();
  }, []);

  if (!config) return <p className="text-sm text-text-3">Cargando…</p>;
  const c = config;

  const ajuste = <K extends keyof Ajustes>(k: K, v: Ajustes[K]) => setConfig({ ...c, ajustes: { ...c.ajustes, [k]: v } });
  const numero = (k: "anticipacionDias" | "avisoMinutos" | "pasoMinutos", v: string) => {
    const n = Number.parseInt(v, 10);
    ajuste(k, Number.isFinite(n) ? n : 0);
  };
  const profesional = (i: number, cambio: Partial<Profesional>) =>
    setConfig({ ...c, profesionales: c.profesionales.map((p, j) => (j === i ? { ...p, ...cambio } : p)) });
  const tipo = (i: number, cambio: Partial<Tipo>) => {
    const anterior = c.tipos[i]!.nombre;
    const renombra = cambio.nombre !== undefined && cambio.nombre !== anterior;
    setConfig({
      ...c,
      tipos: c.tipos.map((t, j) => (j === i ? { ...t, ...cambio } : t)),
      // Los horarios fijos nombran tipos: el cambio de nombre los sigue.
      profesionales: renombra ? c.profesionales.map((p) => ({ ...p, grilla: cambiarTipoEnGrilla(p.grilla, anterior, cambio.nombre!) })) : c.profesionales,
    });
  };

  function renombrarProfesional(i: number, nombre: string) {
    const anterior = c.profesionales[i]!.nombre;
    setConfig({
      ...c,
      profesionales: c.profesionales.map((p, j) => (j === i ? { ...p, nombre } : p)),
      // Los tipos lo nombran: el cambio los sigue.
      tipos: c.tipos.map((t) => ({
        ...t,
        profesionales: t.profesionales.map((n) => (n === anterior ? nombre : n)),
        duraciones: Object.fromEntries(Object.entries(t.duraciones).map(([n, m]) => [n === anterior ? nombre : n, m])),
        honorarios: Object.fromEntries(Object.entries(t.honorarios).map(([n, m]) => [n === anterior ? nombre : n, m])),
      })),
    });
  }

  function franja(i: number, dia: Dia, k: number, cambio: Partial<Franja>) {
    const p = c.profesionales[i]!;
    const lista = (p.horario[dia] ?? []).map((f, j) => (j === k ? { ...f, ...cambio } : f));
    profesional(i, { horario: { ...p.horario, [dia]: lista } });
  }
  function agregarFranja(i: number, dia: Dia) {
    const p = c.profesionales[i]!;
    const lista = p.horario[dia] ?? [];
    const ultima = lista.at(-1);
    const nueva = ultima ? { start: ultima.end, end: ultima.end } : { start: "09:00", end: "13:00" };
    profesional(i, { horario: { ...p.horario, [dia]: [...lista, nueva] } });
  }
  function quitarFranja(i: number, dia: Dia, k: number) {
    const p = c.profesionales[i]!;
    const lista = (p.horario[dia] ?? []).filter((_, j) => j !== k);
    const horario = { ...p.horario };
    if (lista.length) horario[dia] = lista;
    else delete horario[dia];
    profesional(i, { horario });
  }
  function copiarALaSemana(i: number, desde: Dia) {
    const p = c.profesionales[i]!;
    const lista = p.horario[desde] ?? [];
    const horario: Horario = { ...p.horario };
    for (const d of ["mon", "tue", "wed", "thu", "fri"] as Dia[]) horario[d] = lista.map((f) => ({ ...f }));
    profesional(i, { horario });
  }

  async function guardar() {
    setGuardando(true);
    setAviso(null);
    const res = await fetch("/api/turnos/configuracion", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(c),
    }).catch(() => null);
    setGuardando(false);
    if (!res?.ok) {
      const d = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
      setAviso({ tipo: "error", texto: d?.error?.message ?? "No se pudo guardar. Revisá los valores." });
      return;
    }
    const d = (await res.json()) as Config;
    setConfig({ ajustes: d.ajustes, profesionales: d.profesionales, tipos: d.tipos });
    setAviso({ tipo: "ok", texto: "Guardado" });
  }

  return (
    <div className="max-w-3xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>El consultorio</CardTitle>
          <CardDescription>Estos datos también los lee el agente para contestar. Lo que dejes vacío no se menciona.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {TEXTOS.map((x) => (
            <div key={x.clave} className="space-y-1.5">
              <Label htmlFor={`aj-${x.clave}`}>{x.label}</Label>
              {x.largo ? (
                <Textarea
                  id={`aj-${x.clave}`}
                  rows={2}
                  placeholder={x.ayuda}
                  disabled={!puedeEditar}
                  value={c.ajustes[x.clave] ?? ""}
                  onChange={(e) => ajuste(x.clave, e.target.value || null)}
                />
              ) : (
                <Input
                  id={`aj-${x.clave}`}
                  placeholder={x.ayuda}
                  disabled={!puedeEditar}
                  value={c.ajustes[x.clave] ?? ""}
                  onChange={(e) => ajuste(x.clave, e.target.value || null)}
                />
              )}
            </div>
          ))}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="aj-anticipacion">Turnos hasta (días adelante)</Label>
              <Input id="aj-anticipacion" type="number" min={0} disabled={!puedeEditar} value={c.ajustes.anticipacionDias} onChange={(e) => numero("anticipacionDias", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="aj-aviso">Aviso mínimo (minutos)</Label>
              <Input id="aj-aviso" type="number" min={0} disabled={!puedeEditar} value={c.ajustes.avisoMinutos} onChange={(e) => numero("avisoMinutos", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="aj-paso">Un turno empieza cada (minutos)</Label>
              <Input id="aj-paso" type="number" min={5} step={5} disabled={!puedeEditar} value={c.ajustes.pasoMinutos} onChange={(e) => numero("pasoMinutos", e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="aj-plantilla">Plantilla para confirmar los turnos de mañana</Label>
            <Input
              id="aj-plantilla"
              className="w-72"
              placeholder="Nombre de la plantilla en Meta"
              disabled={!puedeEditar}
              value={c.ajustes.plantillaConfirmacion ?? ""}
              onChange={(e) => ajuste("plantillaConfirmacion", e.target.value || null)}
            />
            <p className="text-[12.5px] text-text-3">Se manda desde Hoy cuando Meta la aprueba. Sus variables, en orden: paciente, doctor, día y hora.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="aj-zona">Zona horaria</Label>
            <Input id="aj-zona" className="w-72" disabled={!puedeEditar} value={c.ajustes.zonaHoraria} onChange={(e) => ajuste("zonaHoraria", e.target.value)} />
          </div>
          <div className="flex items-start gap-3 text-sm">
            <Switch
              checked={c.ajustes.hastaMesSiguiente}
              disabled={!puedeEditar}
              onCheckedChange={(v) => ajuste("hastaMesSiguiente", v)}
              label="Turnos solo para este mes y el siguiente"
            />
            <span>
              Turnos solo para este mes y el siguiente
              <span className="block text-[12.5px] text-text-3">El agente no ofrece fechas más adelante, aunque los días de anticipación alcancen.</span>
            </span>
          </div>
          <div className="flex items-start gap-3 text-sm">
            <Switch
              checked={c.ajustes.agenteEnPreagenda}
              disabled={!puedeEditar}
              onCheckedChange={(v) => ajuste("agenteEnPreagenda", v)}
              label="Los turnos del agente quedan en Preagenda"
            />
            <span>
              Los turnos que da el agente quedan en Preagenda
              <span className="block text-[12.5px] text-text-3">Alguien del equipo los confirma desde la agenda. El agente le avisa al paciente que falta la confirmación.</span>
            </span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Profesionales</CardTitle>
          <CardDescription>
            Quién atiende y en qué horario. Un profesional con turnos no se puede sacar: desactivalo y deja de recibir turnos nuevos.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {c.profesionales.length === 0 && <p className="text-sm text-text-3">Todavía no hay profesionales. Agregá el primero abajo.</p>}
          {c.profesionales.map((p, i) => (
            <div key={p.id ?? `nuevo-${i}`} className="space-y-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-56 flex-1 space-y-1.5">
                  <Label htmlFor={`pro-nombre-${i}`}>Nombre</Label>
                  <Input id={`pro-nombre-${i}`} placeholder="Dr. Leandro Azize" disabled={!puedeEditar} value={p.nombre} onChange={(e) => renombrarProfesional(i, e.target.value)} />
                </div>
                <div className="min-w-44 flex-1 space-y-1.5">
                  <Label htmlFor={`pro-esp-${i}`}>Especialidad (opcional)</Label>
                  <Input id={`pro-esp-${i}`} disabled={!puedeEditar} value={p.especialidad ?? ""} onChange={(e) => profesional(i, { especialidad: e.target.value || null })} />
                </div>
                <div className="flex items-center gap-2 pb-2 text-[13px]">
                  <Switch checked={p.activo} disabled={!puedeEditar} onCheckedChange={(v) => profesional(i, { activo: v })} label={`${p.nombre || "Profesional"} da turnos`} />
                  Da turnos
                </div>
                {puedeEditar && (
                  <Button variant="ghost" size="icon" aria-label={`Sacar a ${p.nombre || "este profesional"}`} onClick={() => setConfig({ ...c, profesionales: c.profesionales.filter((_, j) => j !== i), tipos: c.tipos.map((t) => ({ ...t, profesionales: t.profesionales.filter((n) => n !== p.nombre) })) })}>
                    <Trash2 className="size-4" />
                  </Button>
                )}
              </div>
              <div className="space-y-1.5">
                {DIAS.map((d) => {
                  const lista = p.horario[d.clave] ?? [];
                  return (
                    <div key={d.clave} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="w-10 font-medium text-text-2">{d.corto}</span>
                      {lista.length === 0 && <span className="text-text-3">No atiende</span>}
                      {lista.map((f, k) => (
                        <span key={k} className="inline-flex items-center gap-1">
                          <Input type="time" aria-label={`${d.corto} desde`} className="w-28" disabled={!puedeEditar} value={f.start} onChange={(e) => franja(i, d.clave, k, { start: e.target.value })} />
                          a
                          <Input type="time" aria-label={`${d.corto} hasta`} className="w-28" disabled={!puedeEditar} value={f.end} onChange={(e) => franja(i, d.clave, k, { end: e.target.value })} />
                          {puedeEditar && (
                            <button type="button" aria-label={`Quitar la franja del ${d.corto}`} className="text-text-3 hover:text-danger-text" onClick={() => quitarFranja(i, d.clave, k)}>
                              <Trash2 className="size-3.5" />
                            </button>
                          )}
                        </span>
                      ))}
                      {puedeEditar && (
                        <Button variant="ghost" size="sm" onClick={() => agregarFranja(i, d.clave)}>
                          <Plus className="size-3.5" /> Franja
                        </Button>
                      )}
                      {puedeEditar && d.clave === "mon" && lista.length > 0 && (
                        <Button variant="ghost" size="sm" onClick={() => copiarALaSemana(i, "mon")}>
                          Copiar a lunes a viernes
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Label htmlFor={`pro-paso-${i}`}>Un turno empieza cada</Label>
                <Input
                  id={`pro-paso-${i}`}
                  type="number"
                  min={5}
                  step={5}
                  className="w-24"
                  placeholder={String(c.ajustes.pasoMinutos)}
                  disabled={!puedeEditar}
                  value={p.pasoMinutos ?? ""}
                  onChange={(e) => {
                    const n = Number.parseInt(e.target.value, 10);
                    profesional(i, { pasoMinutos: Number.isFinite(n) && n > 0 ? n : null });
                  }}
                />
                minutos
                <span className="text-[12.5px] text-text-3">Vacío, el del consultorio.</span>
              </div>
              <details className="rounded-lg border px-3 py-2" open={Object.keys(p.grilla).length > 0}>
                <summary className="cursor-pointer text-sm font-medium">Horarios fijos (opcional)</summary>
                <p className="mt-1.5 text-[12.5px] text-text-3">
                  Un día con horarios fijos manda sobre sus franjas: los turnos de ese día solo empiezan en esos horarios. Cada horario puede admitir solo
                  algunos tipos de consulta, como la primera vez.
                </p>
                <div className="mt-2">
                  <HorariosFijos
                    dias={DIAS}
                    grilla={p.grilla}
                    tipos={c.tipos.filter((t) => t.nombre.trim() && (!t.profesionales.length || t.profesionales.includes(p.nombre))).map((t) => t.nombre)}
                    disabled={!puedeEditar}
                    onChange={(grilla) => profesional(i, { grilla })}
                  />
                </div>
              </details>
            </div>
          ))}
          {puedeEditar && (
            <Button
              variant="outline"
              onClick={() =>
                setConfig({ ...c, profesionales: [...c.profesionales, { id: null, nombre: "", especialidad: null, horario: {}, pasoMinutos: null, grilla: {}, activo: true }] })
              }
            >
              <Plus className="size-4" /> Agregar profesional
            </Button>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Tipos de consulta</CardTitle>
          <CardDescription>
            La duración define cuánto ocupa cada turno. El tipo por defecto se usa cuando el paciente no dice cuál es.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {c.tipos.length === 0 && <p className="text-sm text-text-3">Todavía no hay tipos de consulta. Agregá el primero abajo.</p>}
          {c.tipos.map((t, i) => (
            <div key={t.id ?? `nuevo-${i}`} className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
              <div className="min-w-44 flex-1 space-y-1.5">
                <Label htmlFor={`tipo-nombre-${i}`}>Nombre</Label>
                <Input id={`tipo-nombre-${i}`} placeholder="Primera consulta" disabled={!puedeEditar} value={t.nombre} onChange={(e) => tipo(i, { nombre: e.target.value })} />
              </div>
              <div className="w-28 space-y-1.5">
                <Label htmlFor={`tipo-dur-${i}`}>Minutos</Label>
                <Input id={`tipo-dur-${i}`} type="number" min={5} step={5} disabled={!puedeEditar} value={t.duracionMinutos} onChange={(e) => tipo(i, { duracionMinutos: Number.parseInt(e.target.value, 10) || 0 })} />
              </div>
              <div className="w-32 space-y-1.5">
                <Label htmlFor={`tipo-precio-${i}`}>Honorario ($)</Label>
                <Input
                  id={`tipo-precio-${i}`}
                  type="number"
                  min={0}
                  placeholder="Opcional"
                  disabled={!puedeEditar}
                  value={aPesos(t.honorarioCentavos)}
                  onChange={(e) => {
                    const n = Number.parseFloat(e.target.value);
                    tipo(i, { honorarioCentavos: e.target.value === "" || !Number.isFinite(n) ? null : Math.round(n * 100) });
                  }}
                />
              </div>
              <div className="min-w-52 flex-1 space-y-1.5">
                <Label>Lo dan</Label>
                <Select
                  multiple
                  values={t.profesionales}
                  onValuesChange={(v) => tipo(i, { profesionales: v })}
                  placeholder="Todos los profesionales"
                  disabled={!puedeEditar}
                >
                  {c.profesionales
                    .filter((p) => p.nombre.trim())
                    .map((p) => (
                      <option key={p.nombre} value={p.nombre}>
                        {p.nombre}
                      </option>
                    ))}
                </Select>
              </div>
              <label className="flex items-center gap-2 pb-2 text-[13px]">
                <input
                  type="radio"
                  name="tipo-por-defecto"
                  checked={t.porDefecto}
                  disabled={!puedeEditar}
                  onChange={() => setConfig({ ...c, tipos: c.tipos.map((x, j) => ({ ...x, porDefecto: j === i })) })}
                />
                Por defecto
              </label>
              {c.profesionales.filter((p) => p.nombre.trim() && (!t.profesionales.length || t.profesionales.includes(p.nombre))).length > 1 && (
                <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <span className="text-text-2">Duración con cada uno:</span>
                  {c.profesionales
                    .filter((p) => p.nombre.trim() && (!t.profesionales.length || t.profesionales.includes(p.nombre)))
                    .map((p) => (
                      <label key={p.nombre} className="inline-flex items-center gap-1.5">
                        {p.nombre}
                        <Input
                          type="number"
                          min={5}
                          step={5}
                          className="w-20"
                          aria-label={`Minutos de ${t.nombre || "este tipo"} con ${p.nombre}`}
                          placeholder={String(t.duracionMinutos)}
                          disabled={!puedeEditar}
                          value={t.duraciones[p.nombre] ?? ""}
                          onChange={(e) => {
                            const n = Number.parseInt(e.target.value, 10);
                            const duraciones = { ...t.duraciones };
                            if (Number.isFinite(n) && n > 0) duraciones[p.nombre] = n;
                            else delete duraciones[p.nombre];
                            tipo(i, { duraciones });
                          }}
                        />
                        min
                      </label>
                    ))}
                </div>
              )}
              {c.profesionales.filter((p) => p.nombre.trim() && (!t.profesionales.length || t.profesionales.includes(p.nombre))).length > 1 && (
                <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                  <span className="text-text-2">Valor con cada uno:</span>
                  {c.profesionales
                    .filter((p) => p.nombre.trim() && (!t.profesionales.length || t.profesionales.includes(p.nombre)))
                    .map((p) => (
                      <label key={p.nombre} className="inline-flex items-center gap-1.5">
                        {p.nombre} $
                        <Input
                          type="number"
                          min={0}
                          className="w-28"
                          aria-label={`Valor de ${t.nombre || "este tipo"} con ${p.nombre}`}
                          placeholder={aPesos(t.honorarioCentavos) || "—"}
                          disabled={!puedeEditar}
                          value={aPesos(t.honorarios[p.nombre] ?? null)}
                          onChange={(e) => {
                            const n = Number.parseFloat(e.target.value);
                            const honorarios = { ...t.honorarios };
                            if (Number.isFinite(n) && n > 0) honorarios[p.nombre] = Math.round(n * 100);
                            else delete honorarios[p.nombre];
                            tipo(i, { honorarios });
                          }}
                        />
                      </label>
                    ))}
                </div>
              )}
              {puedeEditar && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Sacar ${t.nombre || "este tipo"}`}
                  onClick={() =>
                    setConfig({
                      ...c,
                      tipos: c.tipos.filter((_, j) => j !== i),
                      profesionales: c.profesionales.map((p) => ({ ...p, grilla: cambiarTipoEnGrilla(p.grilla, t.nombre, null) })),
                    })
                  }
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
          ))}
          {puedeEditar && (
            <Button
              variant="outline"
              onClick={() =>
                setConfig({
                  ...c,
                  tipos: [
                    ...c.tipos,
                    { id: null, nombre: "", duracionMinutos: 30, honorarioCentavos: null, porDefecto: c.tipos.length === 0, profesionales: [], duraciones: {}, honorarios: {} },
                  ],
                })
              }
            >
              <Plus className="size-4" /> Agregar tipo de consulta
            </Button>
          )}
        </CardContent>
      </Card>

      {puedeEditar ? (
        <div className="flex items-center gap-3">
          <Button onClick={() => void guardar()} disabled={guardando}>
            {guardando ? "Guardando…" : "Guardar"}
          </Button>
          {aviso && <span className={aviso.tipo === "ok" ? "text-sm text-success-text" : "text-sm text-danger-text"}>{aviso.texto}</span>}
        </div>
      ) : (
        <p className="text-sm text-text-3">Solo quien administra puede cambiar estos ajustes.</p>
      )}
    </div>
  );
}
