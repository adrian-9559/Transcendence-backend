/**
 * Fuente de verdad del schema: tablas que la herramienta schema-sync
 * verifica al arrancar y crea si faltan (con DB_SYNC=true).
 *
 * Convención para añadir una tabla:
 * 1. Nombre en snake_case.
 * 2. DDL con CREATE TABLE IF NOT EXISTS (idempotente ante arranques
 *    simultáneos; lo impone table.registry.spec.ts).
 * 3. Tipos Postgres estándar; nada específico de un proveedor.
 */
export interface TableDefinition {
	name: string;
	ddl: string;
}

export const TABLES: TableDefinition[] = [];
