import { SupabaseService } from './supabase.service';

/**
 * Hermetic unit tests: dummy env + mocked fetch, zero network.
 * createClient() never makes requests on construction.
 */
describe('SupabaseService', () => {
  const OLD_ENV = process.env;

  beforeEach(() => {
    process.env = {
      ...OLD_ENV,
      SUPABASE_URL: 'https://test.supabase.co',
      SUPABASE_ANON_KEY: 'test-key',
      PORT: '3000',
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = OLD_ENV;
  });

  it('creates a client from env', () => {
    const svc = new SupabaseService();
    expect(svc.client).toBeDefined();
  });

  it('ping() returns true on HTTP 200', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true } as Response);
    await expect(new SupabaseService().ping()).resolves.toBe(true);
  });

  it('ping() returns false on network failure', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('down'));
    await expect(new SupabaseService().ping()).resolves.toBe(false);
  });
});
