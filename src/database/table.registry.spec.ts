import { TABLES } from './table.registry';

/**
 * Impone la convención del registro para que la herramienta sea segura:
 * DDL idempotente y nombres válidos. Pasa en vacío y protege las
 * tablas futuras.
 */
describe('TABLES registry', () => {
	it('is an array', () => {
		expect(Array.isArray(TABLES)).toBe(true);
	});

	if (TABLES.length === 0) {
		it('allows an empty registry', () => {
			expect(TABLES).toEqual([]);
		});
	} else {
		it.each(TABLES)('table "$name" follows the convention', (table) => {
			expect(table.name).toMatch(/^[a-z_][a-z0-9_]*$/);
			expect(table.ddl).toMatch(/CREATE TABLE/i);
			expect(table.ddl).toMatch(/IF NOT EXISTS/i);
		});
	}
});
