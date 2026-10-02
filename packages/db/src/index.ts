export * from './client'
export * from './objetos'
export * from './r2'
export * from './backup'
export { PgDb } from './pg'
export { createDb, getDb, closeDb, type DbConfig } from './factory'

// `migrate` NO se exporta aquí a propósito.
//
// Lee migraciones del sistema de ficheros, así que arrastrarlo al grafo de la
// aplicación web haría que el empaquetador intentara resolver el directorio de
// migraciones — y, sobre todo, abriría la puerta a ejecutar migraciones dentro
// de una petición HTTP, que es justo lo que el diseño prohíbe.
//
// Se importa desde '@contentos/db/migrate', solo en la CLI y en las pruebas.
