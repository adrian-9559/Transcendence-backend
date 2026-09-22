import { HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from './health.controller';
import { SupabaseService } from '../supabase/supabase.service';

/**
 * The controller is tested with a mocked SupabaseService (no network).
 * Real connectivity is covered by test/health.e2e-spec.ts.
 */
describe('HealthController', () => {
  let controller: HealthController;
  const ping = jest.fn();

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [{ provide: SupabaseService, useValue: { ping } }],
    }).compile();
    controller = module.get<HealthController>(HealthController);
    ping.mockReset();
  });

  it('returns ok when supabase is reachable', async () => {
    ping.mockResolvedValue(true);
    await expect(controller.check()).resolves.toEqual({
      status: 'ok',
      supabase: 'connected',
    });
  });

  it('throws 503 when supabase is unreachable', async () => {
    ping.mockResolvedValue(false);
    await expect(controller.check()).rejects.toMatchObject({
      status: HttpStatus.SERVICE_UNAVAILABLE,
    });
  });
});
