import {
	addMemberSchema,
	createGroupSchema,
	groupIdParamSchema,
} from './group.model';

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

describe('createGroupSchema', () => {
	it('accepts name and member list', () => {
		expect(
			createGroupSchema.parse({ name: '  Equipo  ', memberIds: [OTHER] }),
		).toEqual({ name: 'Equipo', memberIds: [OTHER] });
	});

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

describe('addMemberSchema', () => {
	it('accepts a UUID userId', () => {
		expect(addMemberSchema.parse({ userId: OTHER })).toEqual({
			userId: OTHER,
		});
	});

	it('rejects malformed UUIDs and unknown fields', () => {
		expect(addMemberSchema.safeParse({ userId: 'no-uuid' }).success).toBe(
			false,
		);
		expect(
			addMemberSchema.safeParse({ userId: OTHER, role: 'admin' }).success,
		).toBe(false);
	});
});

describe('groupIdParamSchema', () => {
	it('accepts a UUID groupId', () => {
		expect(groupIdParamSchema.parse({ groupId: ID })).toEqual({ groupId: ID });
	});

	it('rejects malformed UUIDs', () => {
		expect(groupIdParamSchema.safeParse({ groupId: 'no-uuid' }).success).toBe(
			false,
		);
	});
});
