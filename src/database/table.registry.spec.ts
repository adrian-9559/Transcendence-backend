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

	describe('profiles table', () => {
		const profiles = TABLES.find((table) => table.name === 'profiles');

		it('is registered', () => {
			expect(profiles).toBeDefined();
		});

		it('references auth.users with cascade delete', () => {
			expect(profiles?.ddl).toMatch(/REFERENCES auth\.users\s*\(id\)/i);
			expect(profiles?.ddl).toMatch(/ON DELETE CASCADE/i);
		});

		it('enables RLS with own-row policies for select, insert and update', () => {
			expect(profiles?.ddl).toMatch(/ENABLE ROW LEVEL SECURITY/i);
			for (const action of ['SELECT', 'INSERT', 'UPDATE']) {
				expect(profiles?.ddl).toMatch(
					new RegExp(`FOR ${action}[\\s\\S]*auth\\.uid\\(\\) = user_id`, 'i'),
				);
			}
		});

		it('has no delete policy (only cascade or service_role can delete)', () => {
			expect(profiles?.ddl).not.toMatch(/FOR DELETE/i);
		});

		it('constrains theme and avatar values with CHECKs', () => {
			expect(profiles?.ddl).toMatch(/CHECK \(theme IS NULL OR theme IN/i);
			expect(profiles?.ddl).toMatch(/CHECK \(avatar_shape IS NULL OR/i);
			expect(profiles?.ddl).toMatch(/CHECK \(avatar_eyes IS NULL OR/i);
		});
	});
});
