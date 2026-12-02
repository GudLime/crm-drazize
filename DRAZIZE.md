# CRM del consultorio Dr. Azize

CRM de WhatsApp del consultorio del Dr. Azize, de la agencia GudLime. Trae el
núcleo de [GudLime/gudlime-crm-service](https://github.com/GudLime/gudlime-crm-service)
y suma solo la configuración de un consultorio. El diseño de los turnos está
en la spec 072 del repo madre (`specs/072-turnos/spec.md`).

Lo propio del consultorio (profesionales y sus horarios, tipos de consulta,
honorarios, dirección, coberturas) se carga desde la app, en Configuración →
Turnos. El perfil y las instrucciones del agente, en la pantalla Agente.

## Traer mejoras de GudLime

```bash
git remote add upstream https://github.com/GudLime/gudlime-crm-service.git  # una vez por copia local
git fetch upstream
git checkout -b chore/upstream-AAAA-MM-DD origin/main
git merge upstream/main   # y PR a main
```

- El flujo va solo hacia abajo: este repo nunca se mergea hacia GudLime.
- No se editan archivos del núcleo acá: se usan opciones de configuración. Si
  algo hace falta para el consultorio y sirve para otros, va al núcleo como
  opción.

## Despliegue

En prueba: Coolify compila directo desde este repo, sin imagen en GHCR.

- Coolify (KVM 2 de GudLime, coolify.gudlime.com.ar): Root Team, proyecto
  «CRM Dr Azize», app `crm-drazize` (GitHub App `coolify-gudlime-kvm2`, rama
  `main`, Dockerfile), base `drazize-db`, Nea en `nea-drazize`.
- Variables propias: `CLIENTE_CONFIG=clientes/drazize.json` y `TURNOS=on`.
  Volumen persistente en `/data` (los archivos de los chats).
- Cada push a `main` despliega solo (webhook de la GitHub App).
- Dominio: `crm.drazize.gudlime.com.ar`.
- Antes de conectar el número real con pacientes: decidir si la instancia
  pasa a una VPS a nombre del consultorio (datos de salud, Ley 25.326).

## Configuración

`clientes/drazize.json`: la oportunidad se llama Turno, con las etapas
Recibido → Conoce información → Turno confirmado → Cierre (Asistió, Ausente,
Canceló); sin lo inmobiliario y sin cierre por silencio. El menú queda en
Agenda (los turnos del día), Bandeja, Turnos, Pacientes y Dashboard, sin
Inicio, Pipeline, Tareas ni Citas.

## Cambios respecto a upstream

- Sin `.github/workflows/imagen.yml`: en prueba compila en Coolify. Si un
  merge de upstream trae cambios a ese archivo, se resuelve dejándolo borrado.
