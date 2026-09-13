# ContentOS — Riesgos

Ordenados por **daño esperado** (probabilidad × impacto), no por probabilidad. Un riesgo improbable e irreversible manda sobre uno frecuente y molesto.

---

## Riesgos que pueden matar el proyecto

### R1 · La edición automática no alcanza la calidad esperada

**Probabilidad: alta. Impacto: alto.**

Es el riesgo número uno y quiero decirlo sin rodeos: _"vídeo hablado → vídeo publicable sin tocarlo"_ es, hoy, un problema de **criterio**, no de ingeniería. Un montaje automático acierta el ritmo a veces y otras corta donde no debe, mete B-roll que no pega o subtitula con un tono que no es el tuyo.

**Mitigación:** el EDL. El sistema no produce un vídeo opaco: produce un **timeline editable**. Revisas, cambias lo que chirría, recompilas. La ambición honesta es _"me ahorra el 80% del trabajo"_, y eso ya es transformador. Si esperas el 100% desde el primer día, la fase 4 te va a decepcionar; si esperas el 80%, te va a encantar.

**Señal de alarma:** si tras 10 vídeos sigues rehaciendo más de la mitad del timeline, hay que replantear el VideoPlanner, no insistir.

---

### R2 · Coste desbocado

**Probabilidad: alta si no se diseña. Impacto: alto.**

Un agente autónomo con un bucle mal puesto puede gastar cientos de dólares en una noche, y te enteras por el correo del proveedor.

**Mitigación:** `BudgetGuard` comprobado antes de encolar y antes de llamar; `maxToolCalls` por agente para cortar bucles; alerta de anomalía si el gasto diario duplica la media móvil; corte duro al 100%.

**Lo que quiero que quede claro:** esto va en la fase 1, no en la 8. Un freno que llega después de los agentes llega tarde por definición.

---

### R3 · Fuga entre proyectos

**Probabilidad: media. Impacto: muy alto.**

No da error. Da silencio. Te enteras cuando la estrategia de una marca aparece en otra, o peor, cuando un cliente lo ve.

**Mitigación:** las tres capas de [SECURITY.md](SECURITY.md) §2, con los canarios en CI desde la fase 0, más el guardarraíl de salida en tiempo de ejecución.

**Por qué me preocupa aun así:** en DinerControl esto ya pasó y se corrigió a posteriori, cota a cota. La diferencia aquí es que el modo de fallo por defecto es "cero filas" en vez de "todas las filas", y que la suite crece sola con cada repositorio nuevo.

---

### R4 · Baneo o restricción de cuentas sociales

**Probabilidad: media. Impacto: muy alto e irreversible.**

Las plataformas detectan patrones automáticos y responden con limitación de alcance o cierre. Recuperar una cuenta madura es a veces imposible.

**Mitigación:** humano en el bucle por defecto; publicar solo por APIs oficiales, nunca automatizando la interfaz web; respetar cadencias humanas y aleatorizar horarios; nunca reutilizar el mismo texto en varias cuentas; rampa de confianza que sube despacio.

**Recomendación firme:** empieza con la cuenta de menor valor. No estrenes el sistema con tu cuenta principal.

---

### R5 · Inyección de prompt desde contenido rastreado

**Probabilidad: alta. Impacto: medio-alto.**

No es hipotético: en cuanto rastreas contenido abierto, aparece.

**Mitigación:** las cinco capas de [SECURITY.md](SECURITY.md) §5. La que de verdad protege es la lista blanca de herramientas: el agente que lee internet **no tiene** capacidad de publicar. Una inyección totalmente exitosa no consigue nada porque la herramienta no existe en su contexto.

---

## Riesgos que pueden torcer el plan

### R6 · Auditoría de TikTok denegada o eternizada

**Probabilidad: media.** Bloquearía la publicación automática pública en TikTok por tiempo indefinido.
**Mitigación:** solicitarla pronto, en paralelo a la fase 2; diseñar el flujo de borrador/privado como camino válido, no como parche. Si nunca llega, TikTok se queda en "prepara y tú publicas" — que sigue ahorrando la mayor parte del trabajo.

### R7 · Cuota de YouTube insuficiente

**Probabilidad: media-alta.** Si el techo de ~6 subidas diarias se confirma, limita el volumen agregado de **todos** los proyectos.
**Mitigación:** reserva de cuota como recurso compartido; solicitud de ampliación a Google; escalonar publicaciones en el tiempo.

### R8 · Cambio unilateral de una API

**Probabilidad: alta a lo largo del tiempo.** Es cuestión de cuándo, no de si.
**Mitigación:** puertos y adapters (§2 de [INTEGRATIONS.md](INTEGRATIONS.md)); `integration_health` con detección de degradación; el sistema sigue funcionando con una integración caída, marcándola.

### R9 · El proyecto se hace demasiado grande para una persona

**Probabilidad: media-alta.** Es un sistema ambicioso y ya mantienes DinerControl.
**Mitigación:** el orden de fases está pensado justo para esto — **al final de la fase 2 ya tienes algo que usas todos los días**, aunque nunca llegues a la 4. Cada fase se sostiene sola. Si el proyecto se para en la 3, lo construido sigue sirviendo.

### R10 · Derechos de autor en B-roll y música

**Probabilidad: media. Impacto: medio** (desmonetización, retirada).
**Mitigación:** solo bancos con licencia comercial explícita; procedencia y licencia guardadas en `assets.meta`; nunca música popular.

### R11 · Publicar información incorrecta

**Probabilidad: media. Impacto: reputacional.**
**Mitigación:** tipado de afirmaciones; FactCheck antes de publicar; toda afirmación factual en un guion debe apuntar a un `knowledge_item` o el contenido baja a aprobación.

---

## Riesgos menores, vigilados

| #   | Riesgo                                 | Mitigación                                                                                           |
| --- | -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| R12 | Canales de Drive caducados en silencio | **Eliminado por diseño:** no hay canales. Solo barrido ([ADR-0025](ADR/0025-material-donde-esta.md)) |
| R13 | Pérdida del KEK                        | Copia en gestor de contraseñas; asumido como punto único de fallo                                    |
| R14 | Doble publicación por reintento        | Clave de idempotencia + reconciliación en dos fases                                                  |
| R15 | El tick muere y nadie se entera        | Alerta de latido a los 10 min sin tick                                                               |
| R16 | Deriva de calidad al cambiar de modelo | Evals por agente antes de cambiar                                                                    |
| R17 | Base de conocimiento envejecida        | `expires_at` + limpieza periódica                                                                    |
| R18 | Estado de Supabase Vault / pgsodium    | Cifrado a nivel de aplicación como plan por defecto                                                  |

---

## Lo que explícitamente **no** es un riesgo aquí

- **Que ContentOS tire DinerControl.** No comparten proceso, ni base de datos, ni pool de conexiones. Solo cuenta de facturación.
- **Escalar a muchos usuarios.** Es un sistema personal. Diseñarlo para diez mil usuarios sería pagar complejidad por un requisito que no existe. Si algún día cambia, el modelo multi-proyecto con RLS ya es el 80% del camino a multi-inquilino.

---

## Los tres que vigilaría de cerca

Si solo pudieras seguir tres:

1. **R2 (coste)** — porque avisa tarde y duele en la cartera.
2. **R4 (baneo)** — porque es irreversible.
3. **R1 (calidad de edición)** — porque es el que decide si el proyecto cumple la promesa que te hiciste.
