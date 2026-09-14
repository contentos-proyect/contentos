# ADR-0026 · El modelo elige ficha, no acción (el traductor de GINO)

**Estado:** Aceptada · 2026-09-13

**Relación con [ADR-0003](0003-orquestacion-determinista.md) y [ADR-0009](0009-defensa-inyeccion-prompts.md):** las aplica a la ENTRADA. La 0003 puso el modelo en las hojas del árbol de decisión; la 0009 declaró que el contenido externo es dato. Esto dice qué pasa cuando el dato lo escribe el propio Alberto en una caja de chat.

## Contexto

GINO entiende diecinueve cosas y las entiende **sin modelo**: una tabla de frases, una puntuación y dos umbrales (`packages/agents/src/gino/intencion.ts`). Eso tiene tres virtudes que no se negocian —funciona sin una sola clave, el catálogo se lee de un tirón, y cada frase que debería reconocer es una prueba— y un defecto real: reconoce la forma en que se piden las cosas _normalmente_.

«Píntame algo con una vaca en un campo de girasoles» no está en la tabla. GINO enseñaba el menú y pedía que se lo repitieran con sus palabras. Funciona, pero pone a la persona a adivinar el vocabulario de un programa, que es justo el trabajo que este programa venía a quitar.

La tentación evidente —dejar que un modelo interprete la frase y decida qué hacer— es exactamente la arquitectura que la 0003 existe para impedir. Un asistente que traduce una frase a una acción arbitraria es una inyección de prompt con interfaz de chat: basta que alguien pegue un texto ajeno en la caja para que el texto ajeno mande.

## Decisión

El modelo entra, y entra con una correa muy corta: **elige una de las fichas del menú, o dice «ninguna».** No propone acciones, no encadena pasos, no redacta la respuesta. Cuatro cierres, por orden de importancia:

**1 · La clave se valida contra el catálogo.** Lo que el modelo devuelve se normaliza y se busca en `MATIZ`, que es un `Record<Habilidad, string>`. Lo que no esté ahí no existe, diga el modelo lo que diga —y añadir una habilidad sin describirla para el modelo no compila.

**2 · El argumento tiene que estar EN la frase.** Solo `imagen` y `rotular` llevan texto libre, y ese texto se comprueba contra lo que se escribió: normalizado —sin tildes, sin caja— tiene que ser subcadena de la frase. Si no aparece, se tira y GINO pregunta de qué. El modelo puede ensanchar el vocabulario de los **verbos**; nunca el del contenido. Los lienzos de `adaptar` ni siquiera pasan por ahí: son una lista cerrada de cuatro y los sigue leyendo la función determinista de siempre.

**3 · La confianza la ponemos nosotros.** Un modelo pequeño diciendo «0.93» no es una probabilidad, es un adorno. Una traducción entra con 0.5 —el mínimo justo para actuar— y con eso GINO ejecuta, pero lo dice: «te he entendido eso; si no era lo que querías, dímelo empezando por el verbo». Solo al actuar. Una lectura mal entendida cuesta una frase; un trabajo encolado por una suposición hay que poder desautorizarlo a tiempo.

**4 · Primero las reglas, y solo si fallan, el modelo.** «Qué toca hoy» no paga una llamada. El traductor se cobra únicamente en lo que la tabla no reconoce, que es una minoría de las frases y además la que menos se repite.

Y lo que no cambia: **GINO sigue sin publicar.** Esa habilidad no está en el catálogo, así que tampoco está en lo que el modelo puede elegir. El peor resultado posible de una traducción equivocada es un ciclo de investigación de más o un proyecto en pausa —dos gestos reversibles—, nunca algo saliendo a internet ([ADR-0013](0013-publicacion-hitl.md)).

## Alternativas descartadas

**Llamadas a herramientas (function calling) con el catálogo como herramientas.** Es lo que haría cualquiera hoy, y el resultado se parece. Se descarta porque el formato no es igual en los tres proveedores gratuitos que este sistema encadena, y porque quien valida entonces es la librería del proveedor y no este código. Un JSON de dos campos verificado aquí funciona igual en Google, en Groq y en OpenRouter, y la comprobación que importa —la clave está en el catálogo— se lee en cuatro líneas.

**Dejar que el modelo devuelva la confianza.** Descrito arriba: sería un número inventado con aspecto de medida, y este sistema ya tiene la regla de que GINO no inventa números.

**Que el modelo redacte también la respuesta.** Es la mitad cara y la mitad peligrosa: cada cifra de cada respuesta sale hoy de una consulta, y un modelo entre la consulta y la pantalla es una oportunidad de que el número cambie por el camino.

**Ampliar la tabla de frases hasta que quepa todo.** Es lo que se ha hecho hasta ahora y seguirá haciéndose para lo que se repita. No escala a la cola larga: cada frase nueva es una regla nueva, y las reglas se estorban entre sí —una palabra añadida para entender una frase desordena la puntuación de otras tres—.

**Un modelo pequeño propio, en local.** Exige el ordenador de Alberto encendido, que es la premisa que [ADR-0019](0019-multimedia-en-la-nube.md) rechaza. Si algún día hay Ollama, el router ya lo pone el primero por ser el más barato; no hace falta decidirlo aquí.

## Consecuencias

**A favor**

- Se le puede hablar a GINO como a una persona y sigue habiendo un catálogo cerrado detrás. Las dos cosas a la vez, que era el objetivo.
- Sin ninguna clave configurada, el comportamiento es exactamente el de antes: enseñar el menú. El traductor no es un requisito, es una mejora que aparece cuando hay con qué.
- La superficie que un texto pegado en la caja puede alcanzar está acotada por construcción y se puede auditar leyendo el menú entero, que cabe de un vistazo y crece de una en una.

**En contra**

- Una frase ambigua puede acabar en la ficha equivocada y encolar un trabajo que no se pidió. Es reversible y se avisa en la respuesta, pero pasará.
- Cuesta una llamada de modelo por frase no reconocida. Va al nivel `fast`, con temperatura 0 y 120 tokens de techo, y se apunta en el mismo libro de uso que todo lo demás.
- El traductor no aprende: una frase que falla hoy falla igual mañana. Lo que sí se puede hacer —y es el camino, no un parche— es mirar los turnos guardados y convertir las que se repitan en reglas de la tabla, que salen gratis para siempre.
