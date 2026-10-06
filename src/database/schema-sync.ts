import postgres from 'postgres';
import { validateEnv } from '../config/env.validation';
import { logger } from '../common/logger';
import { TABLES } from './table.registry';

export interface SchemaSyncReport {
	checked: number;
	created: string[];
	missing: string[];
	synced: boolean;
}

/**
 * Verifica al arrancar que existen todas las tablas del registro y crea
 * las que falten cuando DB_SYNC=true. Usa conexión SQL directa porque
 * supabase-js no ejecuta DDL.
 *
 * - Sin SUPABASE_DB_URL: omite la verificación (warning) y la app arranca.
 * - Sin DB_SYNC: informa de lo que falta sin crear nada.
 * - Con DB_URL pero BD inalcanzable: falla el arranque (fail-fast).
 */
/**
 * Divide un DDL en sentencias por `;`. Permite que una entrada del
 * registro lleve tabla + índices + políticas RLS y que cada sentencia
 * se ejecute por separado (postgres.js no admite multi-statement en
 * una sola llamada). Un DDL de una sola sentencia se devuelve tal cual,
 * byte a byte.
 */
export function splitStatements(ddl: string): string[] {
	const parts = ddl
		.split(';')
		.map((statement) => statement.trim())
		.filter((statement) => statement.length > 0);
	return parts.length > 1 ? parts : [ddl];
}

export async function syncSchema(): Promise<SchemaSyncReport> {
	const env = validateEnv();
	const report: SchemaSyncReport = {
		checked: TABLES.length,
		created: [],
		missing: [],
		synced: false,
	};

	if (TABLES.length === 0) {
		logger.log('No tables registered: verification skipped');
		report.synced = true;
		return report;
	}

	if (!env.SUPABASE_DB_URL) {
		logger.warn('SUPABASE_DB_URL missing: schema verification skipped');
		return report;
	}

	// prepare:false obligatorio con el pooler Supavisor en modo transacción.
	const sql = postgres(env.SUPABASE_DB_URL, { prepare: false, max: 1 });
	try {
		for (const table of TABLES) {
			const rows = await sql`
				SELECT 1 FROM information_schema.tables
				WHERE table_schema = 'public' AND table_name = ${table.name}
				LIMIT 1
			`;
			if (rows.length > 0) continue;
			report.missing.push(table.name);
			if (!env.DB_SYNC) {
				logger.warn(`Missing table "${table.name}" (DB_SYNC=false)`);
				continue;
			}
			for (const statement of splitStatements(table.ddl)) {
				await sql.unsafe(statement);
			}
			report.created.push(table.name);
			logger.log(`Table "${table.name}" created`);
		}
		report.synced = true;
		return report;
	} finally {
		await sql.end();
	}
}
