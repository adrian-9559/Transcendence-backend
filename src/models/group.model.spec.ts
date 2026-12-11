import {
	addMemberSchema,
	createGroupSchema,
	groupIdParamSchema,
} from './group.model';

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

/**
 * EN: Test suite for the group creation schema.
 * ES: Suite de pruebas del esquema de creación de grupos.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('createGroupSchema', () => {
	/**
	 * EN: Accepts a name and member list.
	 * ES: Acepta un nombre y una lista de miembros.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts name and member list', () => {
		expect(
			createGroupSchema.parse({ name: '  Equipo  ', memberIds: [OTHER] }),
		).toEqual({ name: 'Equipo', memberIds: [OTHER] });
	});

	/**
	 * EN: Rejects empty, blank and overlong names.
	 * ES: Rechaza nombres ausentes, en blanco y demasiado largos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects empty name, blank name and long name', () => {
		expect(createGroupSchema.safeParse({ memberIds: [OTHER] }).success).toBe(
			false,
		);
		expect(
			createGroupSchema.safeParse({ name: '   ', memberIds: [OTHER] }).success,
		).toBe(false);
		expect(
			createGroupSchema.safeParse({ name: 'x'.repeat(51), memberIds: [OTHER] })
				.success,
		).toBe(false);
	});

	/**
	 * EN: Rejects empty lists, bad UUIDs and overlong lists.
	 * ES: Rechaza listas vacías, UUID no válidos y listas demasiado largas.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects empty member list, bad UUIDs and too many members', () => {
		expect(
			createGroupSchema.safeParse({ name: 'Equipo', memberIds: [] }).success,
		).toBe(false);
		expect(
			createGroupSchema.safeParse({ name: 'Equipo', memberIds: ['no-uuid'] })
				.success,
		).toBe(false);
		expect(
			createGroupSchema.safeParse({
				name: 'Equipo',
				memberIds: Array(51).fill(ID),
			}).success,
		).toBe(false);
	});

	/**
	 * EN: Rejects unknown fields.
	 * ES: Rechaza campos desconocidos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects unknown fields', () => {
		expect(
			createGroupSchema.safeParse({
				name: 'Equipo',
				memberIds: [OTHER],
				topic: 'fútbol',
			}).success,
		).toBe(false);
	});
});

/**
 * EN: Test suite for the add-member schema.
 * ES: Suite de pruebas del esquema para añadir miembros.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('addMemberSchema', () => {
	/**
	 * EN: Accepts a UUID userId.
	 * ES: Acepta un userId UUID.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a UUID userId', () => {
		expect(addMemberSchema.parse({ userId: OTHER })).toEqual({
			userId: OTHER,
		});
	});

	/**
	 * EN: Rejects malformed UUIDs and unknown fields.
	 * ES: Rechaza UUID malformados y campos desconocidos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects malformed UUIDs and unknown fields', () => {
		expect(addMemberSchema.safeParse({ userId: 'no-uuid' }).success).toBe(
			false,
		);
		expect(
			addMemberSchema.safeParse({ userId: OTHER, role: 'admin' }).success,
		).toBe(false);
	});
});

/**
 * EN: Test suite for the groupId param schema.
 * ES: Suite de pruebas del esquema del parámetro groupId.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('groupIdParamSchema', () => {
	/**
	 * EN: Accepts a UUID groupId.
	 * ES: Acepta un groupId UUID.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a UUID groupId', () => {
		expect(groupIdParamSchema.parse({ groupId: ID })).toEqual({ groupId: ID });
	});

	/**
	 * EN: Rejects malformed UUIDs.
	 * ES: Rechaza UUID malformados.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects malformed UUIDs', () => {
		expect(groupIdParamSchema.safeParse({ groupId: 'no-uuid' }).success).toBe(
			false,
		);
	});
});
