# Tests — cómo escribir los tuyos

Infraestructura: Jest 30 + ts-jest + `@nestjs/testing` + `supertest` +
`pg-mem` (reservado para SQL directo). Umbral de cobertura **80%
bloqueante** en branches/functions/lines/statements (`test:cov` falla
por debajo; `src/main.ts` y `*.module.ts` excluidos por convención Nest).

```bash
npm test            # unitarios (*.spec.ts junto al código)
npm run test:watch  # unitarios en modo watch
npm run test:e2e    # end-to-end (test/*.e2e-spec.ts, app real)
npm run test:cov    # cobertura; falla bajo el 80%
npx jest src/health # solo una carpeta/archivo
npx jest -t "ping"  # solo tests cuyo nombre coincida
```

## 1. Dónde va cada test

- `src/**/*.spec.ts` — unitarios, **junto al archivo que prueban**.
- `test/*.e2e-spec.ts` — end-to-end contra la app real.

## 2. Unit de función pura

Sin dependencias externas: casos válido/inválido. Ejemplo real:
`src/config/env.validation.spec.ts`.

```ts
import { validateEnv } from './env.validation';

describe('validateEnv', () => {
	it('accepts a valid env', () => {
		expect(
			validateEnv({
				SUPABASE_URL: 'https://test.supabase.co',
				SUPABASE_ANON_KEY: 'test-key',
				PORT: '3000',
			}),
		).toMatchObject({ PORT: 3000 });
	});

	it('rejects an invalid SUPABASE_URL', () => {
		expect(() =>
			validateEnv({ SUPABASE_URL: 'not-a-url', SUPABASE_ANON_KEY: 'k' }),
		).toThrow(/SUPABASE_URL/);
	});
});
```

## 3. Unit de servicio con dependencia externa

**Prohibida la red.** Env dummy + `fetch` mockeado. Ejemplo real:
`src/supabase/supabase.service.spec.ts`.

```ts
import { SupabaseService } from './supabase.service';

describe('SupabaseService', () => {
	const OLD_ENV = process.env;

	beforeEach(() => {
		process.env = {
			...OLD_ENV,
			SUPABASE_URL: 'https://test.supabase.co',
			SUPABASE_ANON_KEY: 'test-key',
		};
	});

	afterEach(() => jest.restoreAllMocks());
	afterAll(() => {
		process.env = OLD_ENV;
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
```

Claves: el constructor usa el env dummy (nunca el `.env` real),
`createClient()` no hace red al construirse, y cada test restaura
los mocks para no contaminar a los demás.

## 4. Unit de controlador

Se mockea el servicio con `useValue` en el módulo de test. Ejemplo
real: `src/health/health.controller.spec.ts`.

```ts
import { Test, TestingModule } from '@nestjs/testing';
import { HealthController } from './health.controller';
import { SupabaseService } from '../supabase/supabase.service';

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
});
```

## 5. E2E con app real

`supertest` contra la app levantada en memoria. Los que necesiten
Supabase leen el `.env` y **se saltan sin credenciales**
(`describe.skip`) para no acoplar el CI a la nube. Ejemplo real:
`test/health.e2e-spec.ts`.

```ts
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Server } from 'http';
import request from 'supertest';
import { AppModule } from '../src/app.module';

const hasEnv = !!process.env.SUPABASE_URL && !!process.env.SUPABASE_ANON_KEY;
const describeIf = hasEnv ? describe : describe.skip;

describeIf('Health (e2e)', () => {
	let app: INestApplication;

	beforeAll(async () => {
		const moduleFixture: TestingModule = await Test.createTestingModule({
			imports: [AppModule],
		}).compile();
		app = moduleFixture.createNestApplication();
		await app.init();
	});

	afterAll(async () => {
		await app.close();
	});

	it('/health (GET)', () =>
		request(app.getHttpServer() as Server)
			.get('/health')
			.expect(200)
			.expect({ status: 'ok', supabase: 'connected' }));
});
```

## 6. Checklist pre-merge

1. `npx prettier --check "src/**/*.ts" "test/**/*.ts"` en verde (tabs).
2. `npx eslint "{src,apps,libs,test}/**/*.ts"` sin errores.
3. `npm run test:cov` en verde (≥80%).
4. `npm run test:e2e` en verde.
5. Toda rama de apartado mergea a `develop` solo con el punto 3 en verde.
