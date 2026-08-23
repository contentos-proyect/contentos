# Licencias de terceros

> Estado a **22 de agosto de 2026**. Verificado contra las fuentes oficiales
> ese día. Las condiciones cambian: si va a tomarse una decisión con dinero de
> por medio, volver a comprobarlas.

ContentOS se mantiene en **0 €/mes** ([ADR-0014](docs/ADR/0014-prioridad-coste-cero.md)).
Este documento existe porque dos de sus dependencias tienen licencias que **no
son las habituales**, y conviene saber exactamente dónde están los límites.

---

## Remotion · el precipicio

**Remotion 4.0.515 NO es software libre.** Su `package.json` declara
`SEE LICENSE IN LICENSE.md`, y ese fichero establece una licencia propia.

### Uso gratuito

Según el texto de la licencia, puede usarse gratis siendo:

- **un individuo**
- **una organización con ánimo de lucro de hasta 3 empleados**
- **una organización sin ánimo de lucro**
- alguien evaluando Remotion antes de un uso comercial

Y sobre el renderizado automatizado, que es exactamente lo que hace ContentOS,
las preguntas frecuentes son explícitas:

> _«If you qualify for the Free License and are building an automation, then you
> do not have to purchase Renders.»_

**Situación actual: cubierta.** Desarrollador individual, uso propio,
renderizado local. Sin coste y sin límite de renders.

### Cuándo deja de ser gratis

A partir de **4 personas** hace falta licencia de empresa. Y un detalle que se
pasa por alto: cuando **varias partes intervienen en el mismo proyecto, sus
plantillas se suman** para alcanzar ese umbral. Trabajar con una agencia o un
cliente puede activarlo sin que la plantilla propia crezca.

Precios en el momento de comprobarlo:

| Modalidad               | Coste                                   |
| ----------------------- | --------------------------------------- |
| Company License         | 25 $ por asiento                        |
| Remotion for Automators | 0,01 $ por render, **mínimo 100 $/mes** |
| Enterprise              | desde 500 $/mes                         |

El plan de _Automators_ es el que correspondería a un sistema como este. Su
mínimo de 100 $/mes es el número a tener presente: **no es proporcional al uso,
es un suelo**.

### Qué se ha hecho al respecto

No basta con anotarlo. Está mitigado en el diseño:

1. **Remotion está detrás del puerto `VideoRenderer`**, no incrustado en los
   agentes. Nada del sistema importa Remotion salvo su propio adaptador.
2. **Existe un segundo motor completo** basado en FFmpeg, sin ataduras de
   licencia, que cubre las plantillas actuales al 100% — texto animado y
   subtítulos resaltados incluidos ([ADR-0018](docs/ADR/0018-motor-de-video.md)).
3. **Hay pruebas** que verifican que el sistema elige FFmpeg y produce vídeo
   correcto cuando Remotion no está disponible.

Si mañana cambian las condiciones o crece el equipo, se quita Remotion de la
lista de motores y el sistema sigue produciendo vídeo. Es una decisión de una
línea, no una migración.

### Lo que la licencia prohíbe en cualquier caso

> _«It is not allowed to copy or modify Remotion code for the purpose of
> selling, renting, licensing, relicensing, or sublicensing your own derivate.»_

ContentOS **usa** Remotion para producir vídeos; no redistribuye ni revende
Remotion ni un derivado suyo. Ese uso está dentro de lo permitido.

---

## FFmpeg · GPL, pero como proceso separado

Se distribuye vía `ffmpeg-static`, cuyo paquete declara **GPL-3.0-or-later**.

**Por qué no afecta al código de ContentOS:** FFmpeg se invoca como **proceso
independiente** (`spawn`), no se enlaza ni se incorpora al binario. La postura
asentada — y la que sigue prácticamente toda la industria — es que ejecutar un
programa GPL como proceso separado no convierte al que lo llama en obra
derivada.

**Lo que sí habría que atender:** si algún día ContentOS se **distribuyera**
empaquetando el binario de FFmpeg, aparecerían obligaciones de la GPL sobre esa
distribución (ofrecer el código fuente correspondiente). Mientras sea un sistema
personal que no se distribuye, no aplica.

**Alternativa si alguna vez molestara:** existen builds LGPL de FFmpeg (sin
x264 y otros componentes GPL). Cambiar de build es sustituir un binario, porque
lo que ContentOS usa es la línea de comandos, no una API.

---

## Resto de dependencias

Todas con licencias permisivas estándar (MIT / Apache-2.0 / BSD): Next.js,
React, PGlite, `pg`, Zod, Vitest, `fast-xml-parser`, Turborepo, TypeScript.
Ninguna impone obligaciones sobre este proyecto.

---

## Comprobar de nuevo

```bash
npm ls --all --json | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const seen=new Set();const walk=o=>{for(const [k,v] of Object.entries(o.dependencies??{})){if(!seen.has(k+v.version)){seen.add(k+v.version);if(v.license&&!/^(MIT|ISC|Apache-2.0|BSD)/.test(v.license))console.log(k,v.version,v.license)}walk(v)}};walk(JSON.parse(s))})"
```

Muestra solo las dependencias cuya licencia **no** es permisiva estándar. Si
aparece algo nuevo ahí, merece una mirada antes de seguir.
