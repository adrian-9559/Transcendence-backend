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

		it('allows the mono theme in the CHECK list', () => {
			expect(profiles?.ddl).toContain(`'mono'`);
		});
	});

	describe('friendships table', () => {
		const friendships = TABLES.find((table) => table.name === 'friendships');

		it('is registered', () => {
			expect(friendships).toBeDefined();
		});

		it('references auth.users twice with cascade delete', () => {
			expect(friendships?.ddl).toMatch(/REFERENCES auth\.users\s*\(id\)/gi);
			expect(
				(friendships?.ddl.match(/REFERENCES auth\.users/gi) ?? []).length,
			).toBe(2);
			expect(friendships?.ddl).toMatch(/ON DELETE CASCADE/i);
		});

		it('has a directed pair key and no self-friendships', () => {
			expect(friendships?.ddl).toMatch(
				/PRIMARY KEY\s*\(\s*requester_id\s*,\s*addressee_id\s*\)/i,
			);
			expect(friendships?.ddl).toMatch(/requester_id\s*<>\s*addressee_id/i);
		});

		it('enables RLS with involved-party policies', () => {
			expect(friendships?.ddl).toMatch(/ENABLE ROW LEVEL SECURITY/i);
			for (const action of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
				expect(friendships?.ddl).toMatch(
					new RegExp(`FOR ${action}[\\s\\S]*auth\\.uid\\(\\)`, 'i'),
				);
			}
		});

		it('restricts writes to the owning side', () => {
			expect(friendships?.ddl).toMatch(
				/FOR INSERT WITH CHECK\s*\(\s*auth\.uid\(\)\s*=\s*requester_id\s*\)/i,
			);
			expect(friendships?.ddl).toMatch(
				/FOR UPDATE USING\s*\(\s*auth\.uid\(\)\s*=\s*addressee_id\s*\)/i,
			);
		});
	});

	describe('messages table', () => {
		const messages = TABLES.find((table) => table.name === 'messages');

		it('is registered', () => {
			expect(messages).toBeDefined();
		});

		it('references auth.users twice with cascade delete', () => {
			expect(
				(messages?.ddl.match(/REFERENCES auth\.users/gi) ?? []).length,
			).toBe(2);
			expect(messages?.ddl).toMatch(/ON DELETE CASCADE/i);
		});

		it('limits body length and forbids self-messages', () => {
			expect(messages?.ddl).toMatch(/char_length\(body\) BETWEEN 1 AND 1000/i);
			expect(messages?.ddl).toMatch(/sender_id\s*<>\s*recipient_id/i);
		});

		it('indexes the ordered conversation pair', () => {
			expect(messages?.ddl).toMatch(
				/CREATE INDEX IF NOT EXISTS messages_conversation_idx/i,
			);
		});

		it('enables RLS with involved-party read and sender-only write', () => {
			expect(messages?.ddl).toMatch(/ENABLE ROW LEVEL SECURITY/i);
			expect(messages?.ddl).toMatch(
				/FOR SELECT USING\s*\(\s*auth\.uid\(\)\s*=\s*sender_id\s*OR\s*auth\.uid\(\)\s*=\s*recipient_id\s*\)/i,
			);
			expect(messages?.ddl).toMatch(
				/FOR INSERT WITH CHECK\s*\(\s*auth\.uid\(\)\s*=\s*sender_id\s*\)/i,
			);
		});

		it('has no update or delete policy (messages are immutable)', () => {
			expect(messages?.ddl).not.toMatch(/FOR UPDATE/i);
			expect(messages?.ddl).not.toMatch(/FOR DELETE/i);
		});
	});
});
