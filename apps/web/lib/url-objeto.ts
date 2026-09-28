/**
 * La URL con sesión de un objeto del almacén de un proyecto
 * (`app/api/proyectos/[slug]/objetos/[...clave]`).
 *
 * Compartida entre la Biblioteca y las Aprobaciones: las dos enseñan el mismo
 * vídeo, y si cada una armara la ruta a su manera, bastaría con cambiar una
 * para que la otra dejara de reproducir sin que nada fallara al compilar. La
 * clave se codifica por tramos porque lleva '/' (`video/<hash>.mp4`) y el
 * catch-all de la ruta la vuelve a unir.
 */
export function urlObjeto(slug: string, key: string): string {
  return `/api/proyectos/${encodeURIComponent(slug)}/objetos/${key
    .split('/')
    .map((t) => encodeURIComponent(t))
    .join('/')}`
}
