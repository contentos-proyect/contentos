# Plan de autonomía — 02/10/2026

Alberto autoriza implementar los once puntos de la auditoría, probar y desplegar.
Publicación real, gasto y credenciales nuevas siguen pendientes de su decisión.

1. Router: validar JSON dentro de la cadena de proveedores y contabilizar fallos.
2. Plan: propagar la ausencia de pieza y evitar recuperar guiones antiguos.
3. Social: reutilizar copias y producir respaldo seguro desde el guion.
4. Salud: separar reloj, producción, integraciones y recuperación.
5. Recuperación: lista explícita de pasos seguros, intentos limitados, sin publicar.
6. Almacenamiento: R2 privado para objetos grandes, referencias aisladas y Range.
7. Copias: respaldo cifrado consistente, automatización y restauración aislada.
8. Integraciones: estado persistido desde resultados reales, sin ocultar degradación.
9. Documentación: actualizar arquitectura, operación y pendientes externos.
10. Audio: paso propio de normalización, conserva original y produce derivada.
11. Tendencias: señales medidas y trazables, sin inventar datos de plataformas.

Validación: pruebas por paquete, verificación completa, revisión local de cambios
visibles, migraciones antes del despliegue, CI y sondas de producción.
R2 y copias externas no se dan por operativos hasta configurar y probar sus accesos.

## Ejecución y evidencias

Código de los once puntos implementado. Router/plan/social, recuperación limitada,
salud e integraciones tienen pruebas de regresión. Audio pasó con FFmpeg real;
tendencias pasó con respuestas oficiales simuladas y aislamiento de proyectos;
R2 pasó con 9 MB, lectura parcial, reutilización y aislamiento (servicio simulado).
La prueba de backup con PostgreSQL real está automatizada en `backup-test.yml`.

Para la operación y activación externa, consultar [OPERACION_AUTONOMA.md](OPERACION_AUTONOMA.md).
Pendientes de verificación real: cuenta/bucket R2, secretos del backup y copia de
producción almacenada, consentimiento de YouTube, Pexels, pistas musicales y
rotación coordinada. No confundir implementación terminada con conexiones activadas.

## Ampliación solicitada: GINO y revisión integral

Conversación general web/Telegram, historial de seis turnos, contexto de salud,
límites de cuota/concurrencia y separación de acciones. Ollama opcional recibe
JSON Schema; no se instaló ni se certifica un modelo local. Diagnóstico de GINO
unificado con la sonda; corregida la interpretación de tendencias YouTube.
Comparativa, cuatro comprobaciones y límites en
[REVISION_INTEGRAL_2026-10-02.md](REVISION_INTEGRAL_2026-10-02.md).
