import { Controller, Get, HttpException, HttpStatus } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';

@Controller('health')
export class HealthController {
  constructor(private readonly supabase: SupabaseService) {}

  @Get()
  async check() {
    const connected = await this.supabase.ping();
    if (!connected) {
      throw new HttpException(
        { status: 'error', supabase: 'unreachable' },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return { status: 'ok', supabase: 'connected' };
  }
}
