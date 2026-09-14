/**
 * Enseña a git dónde están los ganchos versionados.
 *
 * `.git/hooks` no viaja en el repositorio, así que un gancho puesto a mano vive
 * en una sola máquina y se pierde en el siguiente clon. Apuntando
 * `core.hooksPath` a `.githooks/` el gancho es código del proyecto como
 * cualquier otro: se revisa, se versiona y llega solo.
 *
 * Corre como `prepare` de npm, o sea detrás de cada `npm install` y de cada
 * `npm ci`. Si algo falla —un tarball sin .git, un runner sin git— se calla y
 * sale bien: esto es una comodidad, no una dependencia. Que un gancho no se
 * instale nunca puede impedir instalar el proyecto.
 */
import { execFileSync } from 'node:child_process'

try {
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'ignore' })
} catch {
  // Sin repositorio git no hay ganchos que colocar, y no pasa nada.
}
