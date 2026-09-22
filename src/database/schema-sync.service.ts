import { Injectable, Logger } from '@nestjs/common';
import postgres from 'postgres';
import { validateEnv } from '../config/env.validation';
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
@Injectable()
export class SchemaSyncService {
	private readonly logger = new Logger(SchemaSyncService.name);

	async sync(): Promise<SchemaSyncReport> {
		const env = validateEnv();
		const report: SchemaSyncReport = {
			checked: TABLES.length,
			created: [],
			missing: [],
			synced: false,
		};

		if (TABLES.length === 0) {
			this.logger.log('No hay tablas registradas: verificación omitida');
			report.synced = true;
			return report;
		}

		if (!env.SUPABASE_DB_URL) {
			this.logger.warn(
				'SUPABASE_DB_URL ausente: verificación de schema omitida',
			);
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
					this.logger.warn(`Falta la tabla "${table.name}" (DB_SYNC=false)`);
					continue;
				}
				await sql.unsafe(table.ddl);
				report.created.push(table.name);
				this.logger.log(`Tabla "${table.name}" creada`);
			}
			report.synced = true;
			return report;
		} finally {
			await sql.end();
		}
	}
}
