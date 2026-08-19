# ADR-0005 · Aislamiento en tres capas

**Estado:** Aceptada · 2026-08-19

## Contexto

Requisito marcado como CRÍTICO: `PROJECT_ROPA` nunca debe usar `PROJECT_DINERCONTROL` como fuente de conocimiento. Y el historial de DinerControl muestra que este tipo de fallo aparece de verdad — hubo que añadir "tres cotas más" de aislamiento entre sedes y entre roles después de tener el sistema en marcha.

Un fallo de aislamiento **no lanza excepción**. Devuelve datos de más, en silencio.

## Decisión

Tres capas independientes, ninguna confiando en las otras, más un detector en ejecución.

### Capa 1 — Base de datos

RLS con `FORCE ROW LEVEL SECURITY`, rol de aplicación **sin `BYPASSRLS`**, y `SET LOCAL app.project_id` por transacción.

Los tres detalles que hacen que no sea decorativo:

1. **`FORCE`**: sin él, el propietario de la tabla se salta su propia política.
2. **Rol sin bypass**: la `service_role` de Supabase se reserva para migraciones. El tráfico de agentes usa `app_worker`, que no puede saltarse nada.
3. **`SET LOCAL`, no `SET`**: con el pooler en modo transacción la conexión se recicla. `SET` se quedaría pegado y filtraría el proyecto anterior al siguiente job. `SET LOCAL` muere con la transacción.

**Modo de fallo por diseño:** sin el ajuste puesto, `current_project_id()` es `NULL`, toda comparación es `NULL` y se devuelven **cero filas**. Olvidarse produce "no veo nada", nunca "lo veo todo".

### Capa 2 — Código

`ProjectScope` es un objeto con constructor privado al paquete, que solo el motor fabrica al arrancar un paso. Los repositorios lo exigen; no aceptan un `project_id` suelto.

Un `string` es fácil de pasar mal; un tipo que solo el motor puede construir, no. El compilador impide el error más probable en lugar de confiar en la revisión de cada PR.

### Capa 3 — CI

Canarios que, para **cada** función de repositorio, intentan el acceso cruzado por todos los caminos (id directo, filtro, join, búsqueda vectorial, agregación) y **fallan el build** si alguno devuelve algo.

Se generan por reflexión sobre el registro de repositorios: **un repositorio nuevo sin canario también rompe el build**. Sin eso la suite envejece — se escribe para lo que existe hoy y nadie la amplía después.

### Detector en ejecución

El guardarraíl de salida marca cuando la salida de un agente menciona entidades exclusivas de otro proyecto: bloquea y alerta. Cubre el canal que las otras tres no ven — el **contexto del modelo**, donde un dato puede colarse por un prompt mal construido aunque la base de datos esté perfecta.

## Alternativas descartadas

**Una base de datos por proyecto.** Aislamiento perfecto. Descartado: N bases que migrar, sin consultas entre proyectos ni siquiera autorizadas, y coste multiplicado. Desproporcionado para un sistema personal.

**Un esquema por proyecto.** Menos malo, pero el DDL dinámico al crear un proyecto choca con "crear un proyecto nuevo sin tocar código", y las migraciones se vuelven un bucle sobre N esquemas.

**Solo filtros en el código.** Es lo que falla en la práctica. Una consulta nueva sin `WHERE project_id` no da error: da datos de más.

## Consecuencias

**A favor**

- Tres mecanismos con modos de fallo independientes.
- El fallo por defecto es restrictivo.
- La protección crece automáticamente con el código nuevo.

**En contra**

- Toda consulta debe ir dentro de una transacción con el ajuste puesto. Se encapsula en un helper `withProjectScope()`; usar el cliente crudo se prohíbe con una regla de lint.
- Los canarios alargan el CI. Aceptado sin discusión.
