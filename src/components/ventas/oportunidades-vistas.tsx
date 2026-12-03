"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Columns3,
  EyeOff,
  KanbanSquare,
  CalendarDays,
  LayoutGrid,
  List,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  X,
} from "lucide-react";
import { Menu, MenuItem, MenuSeparador, MenuTitulo } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { PanelLateral } from "@/components/ui/panel-lateral";
import { WhatsAppLogo } from "@/components/whatsapp-logo";
import {
  COLUMNAS,
  columnasDe,
  OCULTAS_POR_DEFECTO,
  anchoArrastrado,
  columnasPipeline,
  ordenar,
  type ClaveColumna,
  type FormaDeVer,
  type Orden,
} from "@/lib/oportunidades-lista";
import type { OrigenDto } from "@/lib/origenes";
import { cn } from "@/lib/utils";
import { etiquetaAmbientes } from "@/lib/ventas";
import { useVocabulario } from "@/components/vocabulario";
import { enFrase, nombreEstado, opcionesEstado } from "@/lib/vocabulario";
import type { OportunidadDto } from "@/server/ventas";
import { OrigenIcono } from "./origen-icono";
import { PildoraEdificio, estiloDeEdificio } from "./pildora-edificio";
import { EtapaPill, plata } from "./ui";
import { colorDeEtapa, varsDeEtapa } from "@/lib/colores-etapa";
import { enPosicion, moverColumna } from "@/lib/tabla";

/**
 * Las tres formas de ver las oportunidades: Lista (tabla con orden, columnas
 * ocultables y ancho ajustable), Mosaico y Pipeline. Un clic en la fila o la
 * tarjeta abre el panel lateral; el ícono de dos flechas abre la página.
 * Forma, columnas, orden y anchos se recuerdan en este navegador.
 */

const GUARDADO = "oportunidades.vista.v1";

type Preferencias = {
  forma: FormaDeVer;
  ocultas: ClaveColumna[];
  orden: Orden;
  anchos: Partial<Record<ClaveColumna, number>>;
  /** Cuántas oportunidades por página en Lista y Mosaico. */
  porPagina?: number;
  /** v2, punto 5 — El orden de las columnas (se mueven arrastrando el título). */
  posiciones?: string[];
};

export const TAMANOS_DE_PAGINA = [25, 50, 100] as const;
const POR_PAGINA = 50;
/** En el Pipeline, cuántas tarjetas por columna antes de «Mostrar más». */
const POR_COLUMNA = 30;

const PREFERENCIAS: Preferencias = {
  forma: "lista",
  ocultas: [...OCULTAS_POR_DEFECTO],
  orden: null,
  anchos: {},
};

function leerPreferencias(clave: string, formaInicial: FormaDeVer): Preferencias {
  const base = { ...PREFERENCIAS, forma: formaInicial };
  try {
    const t = window.localStorage.getItem(clave);
    if (!t) return base;
    return { ...base, ...(JSON.parse(t) as Partial<Preferencias>) };
  } catch {
    return base;
  }
}

/** "hace 5 min", "hace 3 h", "ayer", o la fecha corta. */
export function haceCuanto(iso: string, ahora: number = Date.now()): string {
  const min = Math.max(0, Math.round((ahora - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "recién";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.round(h / 24);
  if (d === 1) return "ayer";
  if (d < 7) return `hace ${d} días`;
  return new Date(iso).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

function iniciales(nombre: string): string {
  const partes = nombre.replace(/[^\p{L}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  return ((partes[0]?.[0] ?? "?") + (partes[1]?.[0] ?? "")).toUpperCase();
}

function edificiosDe(o: OportunidadDto) {
  return o.edificios.length
    ? o.edificios
    : o.edificioId && o.edificioNombre
      ? [{ id: o.edificioId, nombre: o.edificioNombre, color: null }]
      : [];
}

function Avatar({ o, grande }: { o: OportunidadDto; grande?: boolean }) {
  const color = edificiosDe(o)[0]?.color;
  return (
    <span
      aria-hidden
      style={color ? estiloDeEdificio(color) : undefined}
      className={cn(
        "grid shrink-0 place-items-center rounded-full font-bold",
        grande ? "size-9 text-[12.5px]" : "size-7 text-[11px]",
        color ? "pildora-edificio" : "bg-brand-tint text-brand-ink"
      )}
    >
      {iniciales(o.nombre)}
    </span>
  );
}

function BotonAbrir({ o, className }: { o: OportunidadDto; className?: string }) {
  const voc = useVocabulario();
  return (
    <Link
      href={`/oportunidades/${o.id}`}
      aria-label={`Abrir ${o.nombre}`}
      title={`Abrir ${enFrase(voc.singular)}`}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "grid size-[26px] shrink-0 place-items-center rounded-md border border-border bg-card text-text-2 shadow-sm transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100",
        "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100",
        className
      )}
    >
      <Maximize2 className="size-3.5" />
    </Link>
  );
}

function Etiquetas({ valores }: { valores: string[] }) {
  if (!valores.length) return <span className="text-text-3">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {valores.map((v) => (
        <span key={v} className="rounded-md bg-subtle px-1.5 py-px text-[12px] font-medium text-text-2">
          {v}
        </span>
      ))}
    </span>
  );
}

function Alerta({ o }: { o: OportunidadDto }) {
  if (o.paraCerrar) {
    return (
      <span className="rounded-full bg-danger-tint px-2 py-px text-[11px] font-medium text-danger-text">
        Para cerrar · no responde
      </span>
    );
  }
  return o.sinRespuesta ? <span className="text-[11px] text-warning-text">{o.sinRespuesta}</span> : null;
}

type IconoDe = Map<string, OrigenDto>;

function Origen({ o, iconoDe, conFormularios = true }: { o: OportunidadDto; iconoDe: IconoDe; conFormularios?: boolean }) {
  if (!o.origen) return <span className="text-text-3">—</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <OrigenIcono icono={iconoDe.get(o.origen)?.icono} imagen={iconoDe.get(o.origen)?.imagen} />
      <span className="truncate">{o.origen}</span>
      {conFormularios && o.formularios > 1 && (
        <span className="shrink-0 text-xs text-text-3">· {o.formularios} formularios</span>
      )}
    </span>
  );
}

/** Lo que se ve en cada celda de la Lista. */
function celda(
  c: ClaveColumna,
  o: OportunidadDto,
  iconoDe: IconoDe,
  moneda: string,
  estados: readonly { value: string; label: string }[]
) {
  switch (c) {
    case "nombre":
      return (
        <span className="flex min-w-0 items-center gap-2.5 font-medium">
          <Avatar o={o} />
          <span className="truncate">{o.nombre}</span>
          <BadgeTipo tipo={o.tipo} />
          <BotonAbrir o={o} />
        </span>
      );
    case "origen":
      return <Origen o={o} iconoDe={iconoDe} />;
    case "interes": {
      const eds = edificiosDe(o);
      return eds.length ? (
        <span className="flex flex-wrap gap-1">
          {eds.map((e) => (
            <PildoraEdificio key={e.id} nombre={e.nombre} color={e.color} />
          ))}
        </span>
      ) : (
        <span className="text-text-3">—</span>
      );
    }
    case "ambientes":
      return <Etiquetas valores={o.ambientes.map(String)} />;
    case "unidades":
      return <Etiquetas valores={o.unidades.map((u) => u.titulo)} />;
    case "departamento":
      return o.unidad ? (
        <span className="inline-block rounded-full border border-border px-2 py-px text-[12px]">{o.unidad}</span>
      ) : (
        <span className="text-text-3">—</span>
      );
    case "estado":
      return (
        <span className="flex flex-col items-start gap-1">
          <EtapaPill opciones={estados} value={o.estado} />
          <Alerta o={o} />
        </span>
      );
    case "ultima":
      return (
        <span className="whitespace-nowrap text-text-2" title={new Date(o.ultimaInteraccion).toLocaleString("es-AR")}>
          {haceCuanto(o.ultimaInteraccion)}
        </span>
      );
    case "valor":
      return <span className="tabular-nums">{plata(o.valorCents, o.moneda, moneda)}</span>;
  }
}

/** Lista · Mosaico · Pipeline (y, en Tareas, Calendario). */
export function SelectorDeForma<F extends FormaDeVer | "calendario" = FormaDeVer>({
  forma,
  onCambio,
  conCalendario = false,
  sinPipeline = false,
}: {
  forma: F;
  onCambio: (f: F) => void;
  conCalendario?: boolean;
  /** v3 — Tareas no tiene Pipeline: cada tipo tiene sus estados. */
  sinPipeline?: boolean;
}) {
  const opciones = [
    ["lista", "Lista", List],
    ["mosaico", "Mosaico", LayoutGrid],
    ...(sinPipeline ? [] : [["pipeline", "Pipeline", KanbanSquare]]),
    ...(conCalendario ? [["calendario", "Calendario", CalendarDays]] : []),
  ] as [F, string, typeof List][];
  return (
    <div role="tablist" aria-label="Forma de ver" className="inline-flex gap-0.5 rounded-full bg-muted p-[3px]">
      {opciones.map(([valor, texto, Icono]) => (
        <button
          key={valor}
          type="button"
          role="tab"
          aria-selected={forma === valor}
          onClick={() => onCambio(valor)}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors",
            forma === valor ? "bg-card text-foreground shadow-sm" : "text-text-2 hover:text-foreground"
          )}
        >
          <Icono className="size-3.5" />
          {texto}
        </button>
      ))}
    </div>
  );
}

/** El estado de la página: forma de ver, columnas, orden y anchos (recordados en este navegador). */
/**
 * 071 — Una instancia de reservas abre la primera vez en Mosaico (el salón) y
 * guarda sus preferencias aparte, para no heredar las de la lista de ventas.
 */
export function usePreferenciasDeLista(reservas = false) {
  const clave = reservas ? `${GUARDADO}.reservas` : GUARDADO;
  const [pref, setPref] = useState<Preferencias>(() => ({ ...PREFERENCIAS, forma: reservas ? "mosaico" : "lista" }));
  const cargado = useRef(false);
  useEffect(() => {
    setPref(leerPreferencias(clave, reservas ? "mosaico" : "lista"));
    cargado.current = true;
  }, [clave, reservas]);
  useEffect(() => {
    if (!cargado.current) return;
    try {
      window.localStorage.setItem(clave, JSON.stringify(pref));
    } catch {
      // sin almacenamiento: queda en memoria
    }
  }, [pref, clave]);
  return [pref, setPref] as const;
}

export type PreferenciasDeLista = Preferencias;

/** «Columnas N/M», solo en la Lista. */
export function SelectorDeColumnas({
  pref,
  setPref,
  columnas: propias,
}: {
  pref: Preferencias;
  setPref: (p: Preferencias) => void;
  columnas?: readonly (typeof COLUMNAS)[number][];
}) {
  const voc = useVocabulario();
  const columnas = propias ?? columnasDe(voc);
  const visibles = columnas.filter((c) => !pref.ocultas.includes(c.clave)).length;
  return (
    <Menu
      alinear="derecha"
      boton={(abierto, alternar) => (
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={abierto}
          onClick={alternar}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-[13px] font-medium hover:bg-accent"
        >
          <Columns3 className="size-3.5" /> Columnas
          <span className="text-text-3">
            {visibles}/{columnas.length}
          </span>
        </button>
      )}
    >
      <MenuTitulo>Columnas visibles</MenuTitulo>
      {columnas.map((c) => {
        const on = !pref.ocultas.includes(c.clave);
        return (
          <MenuItem
            key={c.clave}
            casilla={on}
            disabled={c.fija}
            onClick={() =>
              setPref({
                ...pref,
                ocultas: on ? [...pref.ocultas, c.clave] : pref.ocultas.filter((x) => x !== c.clave),
              })
            }
            extra={c.fija ? <span className="text-[11px] text-text-3">fija</span> : undefined}
          >
            {c.titulo}
          </MenuItem>
        );
      })}
      <MenuSeparador />
      {pref.ocultas.length > 0 && <MenuItem onClick={() => setPref({ ...pref, ocultas: [] })}>Mostrar todas</MenuItem>}
      <MenuItem onClick={() => setPref({ ...pref, posiciones: [], anchos: {} })}>Restablecer orden y anchos</MenuItem>
    </Menu>
  );
}

export function VistaOportunidades({
  filas,
  forma,
  pref,
  setPref,
  iconoDe,
  moneda,
  onMover,
}: {
  filas: OportunidadDto[];
  forma: FormaDeVer;
  pref: Preferencias;
  setPref: (p: Preferencias) => void;
  iconoDe: IconoDe;
  moneda: string;
  /** Pipeline: arrastrar una tarjeta a otra etapa. */
  onMover?: (id: string, estado: OportunidadDto["estado"]) => void;
}) {
  const [panel, setPanel] = useState<string | null>(null);
  const [pagina, setPagina] = useState(1);
  const porPagina = pref.porPagina ?? POR_PAGINA;
  const ordenadas = useMemo(() => ordenar(filas, pref.orden), [filas, pref.orden]);
  const abierta = panel ? filas.find((f) => f.id === panel) : undefined;
  // Otra vista, otro orden u otro tamaño: de vuelta a la primera página.
  useEffect(() => setPagina(1), [filas, pref.orden, porPagina]);
  const paginas = Math.max(1, Math.ceil(ordenadas.length / porPagina));
  const actual = Math.min(pagina, paginas);
  const enPagina = ordenadas.slice((actual - 1) * porPagina, actual * porPagina);
  const paginador = (
    <Paginador
      total={ordenadas.length}
      pagina={actual}
      paginas={paginas}
      porPagina={porPagina}
      onPagina={setPagina}
      onPorPagina={(n) => setPref({ ...pref, porPagina: n })}
    />
  );

  return (
    <>
      {forma === "lista" && (
        <>
          <Lista filas={enPagina} pref={pref} setPref={setPref} iconoDe={iconoDe} moneda={moneda} onElegir={setPanel} />
          {paginador}
        </>
      )}
      {forma === "mosaico" && (
        <>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-3">
            {enPagina.map((o) => (
              <Tarjeta key={o.id} o={o} iconoDe={iconoDe} onElegir={setPanel} />
            ))}
          </div>
          {paginador}
        </>
      )}
      {forma === "pipeline" && (
        <Pipeline filas={ordenadas} iconoDe={iconoDe} moneda={moneda} onElegir={setPanel} onMover={onMover} />
      )}
      {abierta && <PanelOportunidad o={abierta} iconoDe={iconoDe} moneda={moneda} onCerrar={() => setPanel(null)} />}
    </>
  );
}

function Lista({
  filas,
  pref,
  setPref,
  iconoDe,
  moneda,
  onElegir,
}: {
  filas: OportunidadDto[];
  pref: Preferencias;
  setPref: (p: Preferencias) => void;
  iconoDe: IconoDe;
  moneda: string;
  onElegir: (id: string) => void;
}) {
  const voc = useVocabulario();
  const estados = opcionesEstado(voc);
  const columnas = enPosicion(columnasDe(voc), pref.posiciones ?? []).filter((c) => !pref.ocultas.includes(c.clave));
  const anchoDe = (c: (typeof COLUMNAS)[number]) => pref.anchos[c.clave] ?? c.ancho;
  // v2, punto 5 — Mover una columna arrastrando su título.
  const [arrastrandoCol, setArrastrandoCol] = useState<string | null>(null);
  const [sobreCol, setSobreCol] = useState<string | null>(null);
  function soltarColumna(destino: string) {
    if (!arrastrandoCol || arrastrandoCol === destino) return;
    const orden = enPosicion(columnasDe(voc), pref.posiciones ?? []).map((c) => c.clave);
    setPref({ ...pref, posiciones: moverColumna(orden, arrastrandoCol, destino) });
  }
  const total = columnas.reduce((s, c) => s + anchoDe(c), 0);

  function arrastrar(e: React.MouseEvent, c: (typeof COLUMNAS)[number]) {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const inicial = anchoDe(c);
    let ultimo = inicial;
    const mover = (ev: MouseEvent) => {
      ultimo = anchoArrastrado(inicial, ev.clientX - x0);
      setPref({ ...pref, anchos: { ...pref.anchos, [c.clave]: ultimo } });
    };
    const soltar = () => {
      document.removeEventListener("mousemove", mover);
      document.removeEventListener("mouseup", soltar);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    document.addEventListener("mousemove", mover);
    document.addEventListener("mouseup", soltar);
  }

  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="table-fixed border-collapse text-left text-sm" style={{ width: Math.max(total, 0), minWidth: "100%" }}>
        <colgroup>
          {columnas.map((c) => (
            <col key={c.clave} style={{ width: anchoDe(c) }} />
          ))}
        </colgroup>
        <thead className="border-b bg-subtle">
          <tr>
            {columnas.map((c) => {
              const dir = pref.orden?.columna === c.clave ? pref.orden.dir : null;
              return (
                <th
                  key={c.clave}
                  aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", c.clave);
                    setArrastrandoCol(c.clave);
                  }}
                  onDragOver={(e) => {
                    if (!arrastrandoCol) return;
                    e.preventDefault();
                    if (sobreCol !== c.clave) setSobreCol(c.clave);
                  }}
                  onDragLeave={() => setSobreCol((x) => (x === c.clave ? null : x))}
                  onDrop={(e) => {
                    e.preventDefault();
                    soltarColumna(c.clave);
                    setArrastrandoCol(null);
                    setSobreCol(null);
                  }}
                  onDragEnd={() => {
                    setArrastrandoCol(null);
                    setSobreCol(null);
                  }}
                  title="Arrastrá el título para mover la columna"
                  className={cn(
                    "group relative cursor-grab px-1.5 py-1 text-xs font-medium text-text-3 active:cursor-grabbing",
                    arrastrandoCol === c.clave && "opacity-50",
                    sobreCol === c.clave && arrastrandoCol !== c.clave && "bg-brand-tint shadow-[inset_2px_0_0_var(--accent)]"
                  )}
                >
                  <Menu
                    boton={(abierto, alternar) => (
                      <button
                        type="button"
                        aria-haspopup="menu"
                        aria-expanded={abierto}
                        onClick={alternar}
                        className={cn(
                          "inline-flex h-7 max-w-full items-center gap-1 rounded-md px-1.5 hover:bg-accent hover:text-foreground",
                          c.alinear === "derecha" && "ml-auto",
                          dir && "text-foreground"
                        )}
                      >
                        <span className="truncate">{c.titulo}</span>
                        {dir === "asc" && <ArrowUp className="size-3.5 shrink-0 text-brand-ink" />}
                        {dir === "desc" && <ArrowDown className="size-3.5 shrink-0 text-brand-ink" />}
                      </button>
                    )}
                  >
                    {(cerrar) => (
                      <>
                        <MenuTitulo>Ordenar</MenuTitulo>
                        <MenuItem
                          icono={<ArrowUp className="size-3.5" />}
                          marcado={dir === "asc"}
                          onClick={() => {
                            setPref({ ...pref, orden: { columna: c.clave, dir: "asc" } });
                            cerrar();
                          }}
                        >
                          Ascendente · {c.criterioAsc}
                        </MenuItem>
                        <MenuItem
                          icono={<ArrowDown className="size-3.5" />}
                          marcado={dir === "desc"}
                          onClick={() => {
                            setPref({ ...pref, orden: { columna: c.clave, dir: "desc" } });
                            cerrar();
                          }}
                        >
                          Descendente · {c.criterioDesc}
                        </MenuItem>
                        {dir && (
                          <MenuItem
                            icono={<X className="size-3.5" />}
                            onClick={() => {
                              setPref({ ...pref, orden: null });
                              cerrar();
                            }}
                          >
                            Quitar orden
                          </MenuItem>
                        )}
                        {!c.fija && (
                          <>
                            <MenuSeparador />
                            <MenuItem
                              icono={<EyeOff className="size-3.5" />}
                              onClick={() => {
                                setPref({
                                  ...pref,
                                  ocultas: [...pref.ocultas, c.clave],
                                  orden: dir ? null : pref.orden,
                                });
                                cerrar();
                              }}
                            >
                              Ocultar columna
                            </MenuItem>
                          </>
                        )}
                      </>
                    )}
                  </Menu>
                  <span
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`Ancho de ${c.titulo}`}
                    title="Arrastrá para cambiar el ancho · doble clic para restablecer"
                    draggable={false}
                    onDragStart={(e) => e.preventDefault()}
                    onMouseDown={(e) => arrastrar(e, c)}
                    onDoubleClick={() => {
                      const { [c.clave]: _fuera, ...resto } = pref.anchos;
                      setPref({ ...pref, anchos: resto });
                    }}
                    className="absolute inset-y-0 right-0 z-10 flex w-2 cursor-col-resize justify-center opacity-0 transition-opacity group-hover:opacity-100"
                  >
                    <span className="my-1.5 w-[3px] rounded-full bg-border-strong hover:bg-brand" />
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {filas.map((o) => (
            <tr
              key={o.id}
              onClick={() => onElegir(o.id)}
              className="fondo-etapa group cursor-pointer border-b last:border-0"
              style={varsDeEtapa(o.estado) as React.CSSProperties}
            >
              {columnas.map((c) => (
                <td
                  key={c.clave}
                  className={cn("overflow-hidden px-3 py-2.5 align-middle", c.alinear === "derecha" && "text-right")}
                >
                  {celda(c.clave, o, iconoDe, moneda, estados)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {filas.length === 0 && <p className="p-6 text-center text-sm text-text-3">No hay {enFrase(voc.plural)} para mostrar.</p>}
    </div>
  );
}

/** v10 — Venta, Alquiler o Inmobiliaria: un badge chico que no agranda la tarjeta. */
const BADGE_TIPO: Record<string, { texto: string; clase: string }> = {
  venta: { texto: "Venta", clase: "bg-brand-tint text-brand-ink" },
  alquiler: { texto: "Alquiler", clase: "bg-warning-tint text-warning-text" },
  inmobiliaria: { texto: "Inmob.", clase: "bg-subtle text-text-2" },
};

export function BadgeTipo({ tipo }: { tipo: string | null | undefined }) {
  const b = tipo ? BADGE_TIPO[tipo] : undefined;
  if (!b) return null;
  return (
    <span
      title={tipo === "inmobiliaria" ? "Inmobiliaria" : b.texto}
      className={cn("shrink-0 rounded px-1 py-px text-[10px] font-semibold uppercase leading-[14px] tracking-wide", b.clase)}
    >
      {b.texto}
    </span>
  );
}

function Tarjeta({
  o,
  iconoDe,
  onElegir,
  compacta,
  onArrastrar,
}: {
  o: OportunidadDto;
  iconoDe: IconoDe;
  onElegir: (id: string) => void;
  compacta?: boolean;
  onArrastrar?: (id: string) => void;
}) {
  const voc = useVocabulario();
  const eds = edificiosDe(o);
  const detalle = [
    o.unidad ? `U. ${o.unidad}` : "",
    o.unidades.map((u) => u.titulo).join(", "),
    o.ambientes.length ? `${o.ambientes.join(", ")} amb.` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      role="button"
      tabIndex={0}
      draggable={!!onArrastrar}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        onArrastrar?.(o.id);
      }}
      onClick={() => onElegir(o.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onElegir(o.id);
        }
      }}
      className="fondo-etapa borde-etapa group relative flex cursor-pointer flex-col gap-2.5 rounded-[10px] border p-3.5 text-[13px] transition-shadow hover:shadow-sm"
      style={varsDeEtapa(o.estado) as React.CSSProperties}
    >
      <BotonAbrir o={o} className="absolute right-2.5 top-2.5" />
      <div className="flex items-center gap-2.5 pr-8">
        <Avatar o={o} grande={!compacta} />
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-semibold">{o.nombre}</span>
            {voc.inmobiliario && <BadgeTipo tipo={o.tipo} />}
          </p>
          {!compacta && <p className="text-[12px] text-text-3">{haceCuanto(o.ultimaInteraccion)}</p>}
        </div>
      </div>
      {(eds.length > 0 || detalle) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {eds.map((e) => (
            <PildoraEdificio key={e.id} nombre={e.nombre} color={e.color} />
          ))}
          {detalle && <span className="text-[12px] text-text-3">{detalle}</span>}
        </div>
      )}
      <div className="flex items-center justify-between gap-2 text-[12.5px] text-text-2">
        <Origen o={o} iconoDe={iconoDe} conFormularios={false} />
        {compacta ? (
          <span className="shrink-0 text-[12px] text-text-3">{haceCuanto(o.ultimaInteraccion)}</span>
        ) : (
          <EtapaPill opciones={opcionesEstado(voc)} value={o.estado} />
        )}
      </div>
      <Alerta o={o} />
    </div>
  );
}


function Pipeline({
  filas,
  iconoDe,
  moneda,
  onElegir,
  onMover,
}: {
  filas: OportunidadDto[];
  iconoDe: IconoDe;
  moneda: string;
  onElegir: (id: string) => void;
  onMover?: (id: string, estado: OportunidadDto["estado"]) => void;
}) {
  const voc = useVocabulario();
  const columnas = columnasPipeline(filas, voc.camino);
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  /** Cuántas tarjetas se ven en cada columna (las demás, con «Mostrar más»). */
  const [visiblesPor, setVisiblesPor] = useState<Record<string, number>>({});
  return (
    <div className="flex gap-3 overflow-x-auto pb-2">
      {columnas.map((c) => (
        <section
          key={c.estado}
          onDragOver={(e) => {
            if (!arrastrando || !onMover) return;
            e.preventDefault();
            setSobre(c.estado);
          }}
          onDragLeave={() => setSobre((s) => (s === c.estado ? null : s))}
          onDrop={(e) => {
            e.preventDefault();
            const o = filas.find((f) => f.id === arrastrando);
            setArrastrando(null);
            setSobre(null);
            if (o && o.estado !== c.estado) onMover?.(o.id, c.estado);
          }}
          className={cn(
            "flex w-64 shrink-0 flex-col gap-2 rounded-[10px] border border-border bg-subtle p-2.5 transition-colors",
            sobre === c.estado && "border-brand bg-brand-tint"
          )}
        >
          <header className="flex items-center justify-between gap-2 px-1 pb-1">
            <span className="inline-flex items-center gap-2">
              <span aria-hidden className="size-2 rounded-full" style={{ background: colorDeEtapa(c.estado).solido }} />
              <span className="text-[13.5px] font-semibold">{nombreEstado(voc, c.estado)}</span>
              <span className="rounded-full bg-muted px-[7px] py-px text-[11.5px] font-semibold text-text-2">
                {c.items.length}
              </span>
            </span>
            {c.total > 0 && (
              <span className="text-[11.5px] tabular-nums text-text-3">{plata(c.total, null, moneda)}</span>
            )}
          </header>
          {c.items.slice(0, visiblesPor[c.estado] ?? POR_COLUMNA).map((o) => (
            <Tarjeta
              key={o.id}
              o={o}
              iconoDe={iconoDe}
              onElegir={onElegir}
              compacta
              onArrastrar={onMover ? setArrastrando : undefined}
            />
          ))}
          {c.items.length > (visiblesPor[c.estado] ?? POR_COLUMNA) && (
            <button
              type="button"
              onClick={() =>
                setVisiblesPor((v) => ({ ...v, [c.estado]: (v[c.estado] ?? POR_COLUMNA) + POR_COLUMNA }))
              }
              className="rounded-md py-1.5 text-[12.5px] font-medium text-text-2 hover:bg-accent hover:text-foreground"
            >
              Mostrar más ({c.items.length - (visiblesPor[c.estado] ?? POR_COLUMNA)})
            </button>
          )}
          {c.items.length === 0 && <p className="px-1 py-3 text-center text-[12px] text-text-3">Nada acá</p>}
        </section>
      ))}
    </div>
  );
}

/** «1–50 de 312», tamaño de página y botones de página. */
function Paginador({
  total,
  pagina,
  paginas,
  porPagina,
  onPagina,
  onPorPagina,
}: {
  total: number;
  pagina: number;
  paginas: number;
  porPagina: number;
  onPagina: (n: number) => void;
  onPorPagina: (n: number) => void;
}) {
  const voc = useVocabulario();
  if (total === 0) return null;
  const desde = (pagina - 1) * porPagina + 1;
  const hasta = Math.min(total, pagina * porPagina);
  const numeros = numerosDePagina(pagina, paginas);
  return (
    <nav aria-label="Páginas" className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[13px] text-text-2">
      <span>
        {desde}–{hasta} de {total}
      </span>
      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-2">
          <span className="text-text-3">Por página</span>
          <Select
            value={String(porPagina)}
            onValueChange={(v) => onPorPagina(Number(v))}
            aria-label={`${voc.plural} por página`}
            className="h-8 w-20"
          >
            {TAMANOS_DE_PAGINA.map((n) => (
              <option key={n} value={String(n)}>
                {n}
              </option>
            ))}
          </Select>
        </label>
        {paginas > 1 && (
          <div className="flex items-center gap-1">
            <BotonPagina disabled={pagina === 1} onClick={() => onPagina(pagina - 1)} aria-label="Página anterior">
              <ChevronLeft className="size-4" />
            </BotonPagina>
            {numeros.map((n, i) =>
              n === null ? (
                <span key={`h${i}`} className="px-1 text-text-3">
                  …
                </span>
              ) : (
                <BotonPagina key={n} activa={n === pagina} onClick={() => onPagina(n)} aria-label={`Página ${n}`}>
                  {n}
                </BotonPagina>
              )
            )}
            <BotonPagina disabled={pagina === paginas} onClick={() => onPagina(pagina + 1)} aria-label="Página siguiente">
              <ChevronRight className="size-4" />
            </BotonPagina>
          </div>
        )}
      </div>
    </nav>
  );
}

function BotonPagina({
  activa,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { activa?: boolean }) {
  return (
    <button
      type="button"
      aria-current={activa ? "page" : undefined}
      className={cn(
        "grid h-8 min-w-8 place-items-center rounded-md px-2 tabular-nums disabled:opacity-40",
        activa ? "bg-foreground font-semibold text-background" : "hover:bg-accent hover:text-foreground"
      )}
      {...props}
    >
      {children}
    </button>
  );
}

/** La primera, la última y las de alrededor de la actual; null = «…». */
export function numerosDePagina(actual: number, total: number): (number | null)[] {
  const set = new Set([1, total, actual - 1, actual, actual + 1].filter((n) => n >= 1 && n <= total));
  const orden = [...set].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  for (const n of orden) {
    const prev = out[out.length - 1];
    if (typeof prev === "number" && n - prev > 1) out.push(n - prev === 2 ? prev + 1 : null);
    out.push(n);
  }
  return out;
}

/** Lo esencial de una oportunidad sin salir de la lista. */
function PanelOportunidad({
  o,
  iconoDe,
  moneda,
  onCerrar,
}: {
  o: OportunidadDto;
  iconoDe: IconoDe;
  moneda: string;
  onCerrar: () => void;
}) {
  const voc = useVocabulario();
  const eds = edificiosDe(o);
  const filas: [string, React.ReactNode][] = [
    ["Estado", <EtapaPill key="e" opciones={opcionesEstado(voc)} value={o.estado} />],
    ["Origen", <Origen key="o" o={o} iconoDe={iconoDe} />],
    [
      "Interés",
      eds.length ? (
        <span key="i" className="flex flex-wrap gap-1">
          {eds.map((e) => (
            <PildoraEdificio key={e.id} nombre={e.nombre} color={e.color} href={`/edificios/${e.id}`} />
          ))}
        </span>
      ) : (
        "—"
      ),
    ],
    ["Ambientes", o.ambientes.length ? o.ambientes.map(etiquetaAmbientes).join(", ") : "—"],
    ["Unidades", <Etiquetas key="u" valores={o.unidades.map((u) => u.titulo)} />],
    ["Departamento", o.unidad ?? "—"],
    ["Valor", plata(o.valorCents, o.moneda, moneda)],
    ["Última interacción", haceCuanto(o.ultimaInteraccion)],
    ["Contacto", o.contactId ? <Link key="c" href={`/contacts/${o.contactId}`} className="text-brand-ink hover:underline">{o.contactoNombre ?? "Ver contacto"}</Link> : "—"],
  ];
  // 071 — Sin lo inmobiliario, el panel no habla de edificios ni unidades.
  const INMOBILIARIAS = ["Interés", "Ambientes", "Unidades", "Departamento"];
  const visibles = voc.inmobiliario ? filas : filas.filter(([t]) => !INMOBILIARIAS.includes(t));
  return (
    <PanelLateral
      onCerrar={onCerrar}
      titulo={
        <div className="flex items-center gap-2.5">
          <Avatar o={o} grande />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold">{o.nombre}</p>
            <Alerta o={o} />
          </div>
        </div>
      }
      pie={
        <div className="flex gap-2">
          <Link
            href={`/oportunidades/${o.id}`}
            className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full border border-border text-sm font-medium hover:bg-accent"
          >
            <Maximize2 className="size-3.5" /> Abrir {enFrase(voc.singular)}
          </Link>
          {o.contactId && (
            <Link
              href={`/inbox?contact=${o.contactId}`}
              className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-brand text-sm font-semibold text-brand-fg hover:bg-brand-hover"
            >
              <WhatsAppLogo /> Ir al chat
            </Link>
          )}
        </div>
      }
    >
      <dl className="space-y-0.5 p-4 text-[13.5px]">
        {visibles.map(([k, v]) => (
          <div key={k} className="flex min-h-[32px] items-center gap-3">
            <dt className="w-[120px] shrink-0 text-text-3">{k}</dt>
            <dd className="min-w-0 flex-1 font-medium">{v}</dd>
          </div>
        ))}
      </dl>
    </PanelLateral>
  );
}
