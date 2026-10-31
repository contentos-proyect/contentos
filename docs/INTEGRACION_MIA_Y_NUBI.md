# Integración con el canal Mía y Nubi

Escrito el 31/10/2026. El canal vive en otro repositorio y otra sesión
(`C:\Users\Alberto Local\Desktop\video de youtube CLAU`, sesión «Canal educativo
infantil automatizado»). Sus reglas mandan sobre el canal: `canal/BIBLIA.md` y
`CLAUDE.md` de ese proyecto.

## Quién hace qué

| Tarea                                                     | Quién      | Por qué                                                                                                  |
| --------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------- |
| Guion, voz, animación, miniatura, Short                   | Mía y Nubi | Motor propio de animación; ContentOS no sabe hacer esto.                                                 |
| Subir y programar en YouTube                              | Mía y Nubi | `pipeline/youtube.mjs` ya declara contenido para niños y rechaza voz de borrador. Tiene su Google Cloud. |
| Medir el avance hacia la monetización                     | Mía y Nubi | `pipeline/youtube.mjs progreso`.                                                                         |
| Copias de seguridad, avisos al móvil, panel de un vistazo | ContentOS  | Ya existe y corre solo.                                                                                  |
| Promoción fuera de YouTube (solo si Alberto la pide)      | ContentOS  | Tiene Instagram y Facebook. Un canal infantil se promociona a los padres, nunca a los niños.             |

ContentOS **no sube** los episodios: un episodio pesa mucho más que los 8 MB que
admite su almacén sin R2, y duplicar el uploader sería duplicar las protecciones.

## Lo que hay preparado en ContentOS

- `config.video.paraNinos: true` en un proyecto: cada subida de ese proyecto a
  YouTube se declara contenido para niños (`selfDeclaredMadeForKids`).
- Proyectos aislados: credenciales, canales y datos no se cruzan con `ropa-infantil`.
- Conector por proyecto `/api/conector/{slug}` con `Authorization: Bearer` y la
  variable `CONTENTOS_CONNECTOR_{ID_SIN_GUIONES_EN_MAYUSCULAS}` en Vercel.
  `GET` lista cuentas, archivos y publicaciones. `POST` encarga una publicación de
  archivos que ya estén en ese proyecto, y siempre pide aprobación.

## Lo que no existe todavía

- El proyecto «Mía y Nubi» en ContentOS: se crea cuando exista el canal. Un proyecto
  activo sin integraciones pone en rojo la salud del sistema.
- Registrar en ContentOS un episodio subido por fuera: el conector no lo admite.

## Riesgos compartidos

- **Créditos de ElevenLabs:** las dos partes gastan del mismo plan Starter (unos
  30.000 créditos al mes). Dos episodios semanales a unos 2.000 créditos son unos
  17.000. Los vídeos de `ropa-infantil` gastan del resto y, al agotarse, pasan a Aura;
  un episodio de Mía y Nubi no tiene voz de respaldo.
- **Rotar la clave:** hay que cambiarla en los dos sitios: `.env` de Mía y Nubi y
  Vercel de ContentOS.
- **Comentarios:** YouTube los desactiva en contenido para niños. La bandeja de
  ContentOS no aplica a este canal.
