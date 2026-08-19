# ADR-0008 · Cifrado con sobre a nivel de aplicación

**Estado:** Aceptada · 2026-08-19

## Contexto

Cada proyecto tiene sus propias credenciales: OAuth de redes sociales, Google Drive, Canva, claves de API. Requisito: cifradas, fuera del repositorio, con gestión de secretos.

Además, los agentes son procesos que llaman a modelos de lenguaje. **Un secreto que entra en el contexto de un modelo es un secreto expuesto.**

## Decisión

Cifrado con sobre a nivel de aplicación:

```
KEK (Key Encryption Key)  → variable de entorno, fuera del repositorio, rotable
 └── DEK por proyecto      → cifrada con la KEK, almacenada en BD
      └── credenciales     → AES-256-GCM con la DEK del proyecto
```

Y cuatro reglas operativas:

1. Los agentes reciben **referencias** (`credential_id`), nunca valores. El adapter resuelve en el momento de la llamada, fuera del alcance del modelo.
2. El `SecretResolver` exige `ProjectScope`: pedir credenciales de otro proyecto no compila y, si compilara, RLS devolvería vacío.
3. Redacción automática en logs por patrón (`Bearer`, `sk-`, `ya29.`, `AIza`, JWT) como segunda red.
4. Rotación proactiva: Maintenance refresca los tokens OAuth **antes** de que caduquen, no después de que fallen.

## Por qué una DEK por proyecto

Aísla el radio de daño y hace posible rotar las credenciales de un proyecto sin tocar las demás. Encaja con el aislamiento de [ADR-0005](0005-aislamiento-multiproyecto.md): el aislamiento criptográfico sigue la misma frontera que el lógico.

## Alternativas descartadas

**Supabase Vault.** Nativo y atractivo. Descartado como opción **por defecto** porque el estado de `pgsodium` y de Vault ha cambiado entre versiones de Supabase, y no quiero cimentar la gestión de secretos sobre algo cuya evolución no controlo. **A verificar**: si Vault está estable y soportado al llegar la fase 1, es una alternativa razonable — la interfaz `SecretResolver` permite cambiar sin tocar el resto.

**Un gestor de secretos externo.** Correcto y sobredimensionado para un sistema personal: coste, otra dependencia en el camino crítico, y latencia en cada resolución.

**Variables de entorno para todo.** No funciona: las credenciales son _por proyecto_ y se crean en tiempo de ejecución, cuando conectas una cuenta. No se pueden conocer al desplegar.

## El punto único de fallo, asumido a conciencia

**Si se pierde la KEK, todas las credenciales quedan ilegibles** y hay que reconectar cada cuenta a mano.

Es el único punto único de fallo que acepto, y lo acepto porque la alternativa (guardar la KEK en un sitio recuperable por el propio sistema) anula el beneficio del cifrado. Mitigación: la KEK vive en tu gestor de contraseñas, y el diseño soporta versiones de clave (`key_version`) para rotarla sin descifrar todo de golpe.

El daño está acotado: se pierde acceso a las cuentas, **no** se pierde el contenido, ni la investigación, ni el conocimiento acumulado.

## Consecuencias

**A favor**

- Portable: no depende de la evolución de ninguna extensión ni proveedor.
- Radio de daño acotado por proyecto.
- Los secretos no pasan nunca por el contexto de un modelo.

**En contra**

- Código criptográfico propio, aunque mínimo y sobre primitivas estándar de Node.
- La rotación de la KEK requiere un procedimiento de recifrado. Se documenta en el runbook al implementarlo.
