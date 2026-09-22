import { validateEnv } from './env.validation';

const valid = {
  SUPABASE_URL: 'https://test.supabase.co',
  SUPABASE_ANON_KEY: 'test-key',
  PORT: '3000',
};

describe('validateEnv', () => {
  it('accepts a valid env', () => {
    expect(validateEnv({ ...valid })).toMatchObject({
      SUPABASE_URL: valid.SUPABASE_URL,
      PORT: 3000,
    });
  });

  it('rejects an invalid SUPABASE_URL', () => {
    expect(() =>
      validateEnv({ ...valid, SUPABASE_URL: 'not-a-url' }),
    ).toThrow(/SUPABASE_URL/);
  });

  it('rejects a missing SUPABASE_ANON_KEY', () => {
    const rest: Record<string, string | undefined> = { ...valid };
    delete rest.SUPABASE_ANON_KEY;
    expect(() => validateEnv(rest)).toThrow(/SUPABASE_ANON_KEY/);
  });
});
