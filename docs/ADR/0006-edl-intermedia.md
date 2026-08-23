# ADR-0006 · EDL como representación intermedia de vídeo

**Estado:** Aceptada · 2026-08-19 · Desarrollada por [ADR-0018](0018-motor-de-video.md)

## Contexto

El sistema debe editar vídeo: cortes, subtítulos, B-roll, overlays, gráficos, música, y **versiones adaptadas a cada plataforma** (9:16, 1:1, 16:9), a partir de un vídeo donde alguien habla.

El camino directo sería que el agente de vídeo genere comandos de ffmpeg. Es lo que hace casi todo el mundo, y es un error.

## Decisión

El Video Agent produce un **EDL** (_Edit Decision List_): un timeline declarativo en JSON. Un compilador **determinista** lo traduce a ffmpeg.

```jsonc
{
  "duration_ms": 47000,
  "source": { "asset_id": "…" },
  "tracks": [
    {
      "type": "video",
      "clips": [
        { "from_ms": 1200, "to_ms": 15400, "source": "main" },
        {
          "from_ms": 0,
          "to_ms": 3000,
          "source": "broll:vaca_pastando",
          "license": "pexels",
          "attribution": "…",
        },
        { "from_ms": 15400, "to_ms": 47000, "source": "main" },
      ],
    },
    { "type": "captions", "style": "project_default", "segments": [/* … */] },
    {
      "type": "overlay",
      "items": [
        {
          "at_ms": 8000,
          "duration_ms": 4000,
          "kind": "stat_card",
          "data": { "value": "1.400 L", "label": "leche al año" },
          "cite": "knowledge_item:…",
        },
      ],
    },
    { "type": "audio", "normalize_lufs": -14, "denoise": true },
  ],
  "renders": [
    { "aspect": "9:16", "focus": "speaker_track" },
    { "aspect": "16:9", "focus": "full" },
  ],
}
```

## Qué gana, en concreto

**1. Multiformato sin volver a pensar.** Un EDL → tres renders. El pensamiento (qué cortar, qué destacar, qué decir) ocurre **una vez**. Sin EDL, cada formato sería otra llamada al modelo, con el riesgo añadido de que las tres versiones se contradigan.

**2. Iterar sin gastar LLM.** ¿Un subtítulo mal? Se edita el JSON y se recompila. Con generación directa de ffmpeg, cualquier cambio implica volver a pedirle el montaje entero al modelo — caro y no determinista: podría cambiar cosas que estaban bien.

**3. Reanudación real.** El compilador renderiza por segmentos y guarda checkpoints. Un fallo al 80% continúa desde ahí. Con un comando ffmpeg monolítico, un fallo es empezar de cero.

**4. Revisable por un humano.** Puedes ver el timeline **antes** de gastar minutos de CPU, y corregir. Es la mitigación principal del riesgo R1 de [RISKS.md](../RISKS.md): si el montaje automático no acierta, intervienes barato en vez de rehacer.

**5. Renderizador intercambiable.** El mismo EDL puede compilarse a ffmpeg hoy y a Remotion mañana para gráficos elaborados. El agente no se entera.

**6. Trazabilidad.** Cada overlay puede citar el `knowledge_item` que lo respalda, y cada clip de B-roll lleva su licencia. Auditar de dónde salió un dato o un plano es leer el JSON.

## Alternativas descartadas

**El agente genera ffmpeg directamente.** Rápido de montar, imposible de mantener. Un `filter_complex` generado por un modelo es indepurable, no reanudable y no revisable. Además, dejar que un LLM construya líneas de comando es una superficie de inyección innecesaria.

**Un motor de edición completo tipo NLE.** Desproporcionado.

**Solo Remotion.** Excelente para gráficos, pesado y lento para cortar vídeo largo. Mejor como renderizador secundario detrás del mismo EDL.

## Consecuencias

**A favor**

- Determinismo, reanudación, multiformato y revisión humana, todo del mismo diseño.
- Ahorro real: el trabajo caro se hace una vez.

**En contra**

- Hay que diseñar y versionar el esquema del EDL, y mantener el compilador. Es la pieza de ingeniería más sustancial de la fase 4.
- El EDL limita lo expresable a lo que el compilador soporta. _Aceptado_: se amplía cuando haga falta, y esa limitación es justamente lo que lo hace fiable.
