# Tests — cómo escribir los tuyos

Infraestructura: Jest 30 + ts-jest + `supertest` + **PGlite** (Postgres
real en WebAssembly, como base de datos de los tests). Umbral de
cobertura **80% bloqueante** en branches/functions/lines/statements
(`test:cov` falla por debajo; `src/main.ts` y `src/testing/` quedan
excluidos por ser arranque y utilidades de test).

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

## 2. Testear datos: PGlite (no dobles)

Los tests que tocan la base de datos usan **PGlite**: Postgres
compilado a WebAssembly, con los mismos roles y las mismas políticas
RLS que producción. No es un doble: **rechaza** lo que un usuario no
puede ver, así que un test que dice "el usuario A no ve los mensajes de
B" comprueba el aislamiento de verdad.

Se expone por un socket TCP local para poder usar **el mismo driver
que producción** (`postgres` + `drizzle-orm/postgres-js`): lo que se
prueba es el código que se ejecuta.

```ts
import { createTestDatabase, createAuthUser } from '../testing/pglite';
import { closeTestDatabase, useTestDatabase } from '../testing/database';

describe('profiles.repository', () => {
	let testDb: TestDatabase;

	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, ME);   // el "auth" de mentira
		useTestDatabase(testDb);                 // apunta la capa de datos real
	});

	afterAll(async () => {
		await closeTestDatabase();   // cierra el pool
		await testDb.close();        // cierra PGlite
	});

	it('does not see the row of another user (RLS)', async () => {
		await testDb.sql`insert into profiles (user_id, theme) values (${THEM}, 'violet')`;

		const view = await asUser(testDb, ME, (db) => findProfile(db, ME));

		expect(view).toEqual({
			name: null,
			theme: null,
			avatar: null,
			avatarUrl: null,
			level: 1,
		});
	});
});
```

Piezas (`src/testing/`):

| Helper | Para qué |
| --- | --- |
| `createTestDatabase()` | Levanta PGlite con el esquema y las políticas de producción |
| `createAuthUser(sql, id)` | Crea el usuario en `auth.users` (para las FK) |
| `useTestDatabase(testDb)` | Apunta la capa de datos real a la base de test |
| `closeTestDatabase()` | Cierra el pool |
| `asUser(testDb, id, fn)` / `asAdmin(testDb, fn)` | Equivalentes en test de `withUserDb` / `withAdminDb` |

Lo que **sí** va doble es Supabase Auth (es HTTP): `getUser`,
`listUsers`, `getUserById`… se simulan con `jest.fn()`.

Detalle completo (cómo se emula la RLS, cómo escribir un repositorio,
qué no hacer): **[ORM.md](ORM.md)** §8-§9.

> **Nota**: PGlite carga su WASM con `import()` dinámico, así que
> necesita `--experimental-vm-modules`. Los scripts de `package.json` ya
> lo incluyen; si lanzas Jest a mano, pon la variable de entorno.

## 3. Tester una ruta (supertest tipado)

No llames a `request(app)` a pelo: su `res.body` es `any` y eslint lo
marca. Usa el cliente de `src/testing/api.client.ts`, que devuelve la
envoltura tipada (`{ success, data, error }`, ver [API.md](API.md) §2)
y te da `data()` y `apiError()` para leer cada mitad sin castear.

```ts
import { createApp } from '../app';
import { api, apiError, data } from '../testing/api.client';

const client = api(createApp());

it('200 con la sesión', async () => {
	const res = await client
		.post('/api/auth/login')
		.send({ email: 'ada@example.com', password: 'secreto' });

	expect(res.status).toBe(200);
	expect(data<LoginResponse>(res).session.accessToken).toEqual(
		expect.any(String),
	);
});

it('401 genérico sin filtrar si el email existe', async () => {
	const res = await client
		.post('/api/auth/login')
		.send({ email, password: 'mala' });

	expect(res.status).toBe(401);
	expect(apiError(res)).toEqual({
		code: 'INVALID_CREDENTIALS',
		message: 'Invalid email or password',
	});
});
```

Mockea el módulo entero, no el método suelto: así el test no abre red.

```ts
jest.mock('../supabase/supabase.client', () => ({
	getSupabaseClient: jest.fn(),
	resetSupabaseClient: jest.fn(),
	pingSupabase: jest.fn(),
}));

jest.mocked(getSupabaseClient).mockReturnValue({
	auth: { signInWithPassword, getUser },
} as never);
```

Los doubles de Supabase Auth (usuario y sesión) están en
`src/testing/supabase.fixtures.ts`.

## 4. Unit de función pura

Sin dependencias externas: casos válido/inálido. Ejemplo real:
`src/config/env.validation.spec.ts`.

```ts
import { validateEnv } from './env.validation';

describe('validateEnv', () => {
	it('accepts a valid env', () => {
		expect(
			validateEnv({
				SUPABASE_URL: 'https://test.supabase.co',
				SUPABASE_ANON_KEY: 'k',
			}),
		).toMatchObject({ PORT: 3000 });
	});
});
```

## 5. Unit de servicio con dependencia externa

**Prohibida la red.** Env dummy + `fetch` mockeado. Ejemplo real:
`src/supabase/supabase.client.spec.ts`.

```ts
describe('pingSupabase', () => {
	it('returns false on a network failure', async () => {
		jest.spyOn(global, 'fetch').mockRejectedValue(new Error('down'));
		await expect(pingSupabase()).resolves.toBe(false);
	});

	it('returns false when the env is invalid', async () => {
		process.env.SUPABASE_URL = 'no-es-una-url';
		await expect(pingSupabase()).resolves.toBe(false);
	});
});
```

Claves: el constructor usa el env dummy (nunca el `.env` real) y cada
test restaura los mocks (`resetSupabaseClient()`, `jest.restoreAllMocks()`)
para no contaminar a los demás.

## 6. Unit de middleware

Los middlewares se prueban con dobles de `req`/`res` y un `next` spy.
`src/testing/express.fixtures.ts` da un `res` con `status()` encadenable,
que es como lo usa `sendOk`.

```ts
const spy = jest.fn<(err?: unknown) => void>();
requireAuth()(fakeReq({ authorization: 'Bearer abc' }), fakeRes(), spy);
await new Promise(process.nextTick);

expect((spy.mock.calls[0]?.[0] as ApiError).status).toBe(401);
```

## 7. E2E con app real

`supertest` contra `createApp()` en memoria. Los que necesiten Supabase
leen el `.env` y **se saltan sin credenciales** (`describe.skip`) para no
acoplar el CI a la nube. Ejemplo real: `test/health.e2e-spec.ts`.

```ts
const email = process.env.TEST_USER_EMAIL;
const password = process.env.TEST_USER_PASSWORD;
const describeIf = email && password ? describe : describe.skip;

describeIf('Auth (e2e)', () => {
	const client = api(createApp());

	it('acepta credenciales válidas', async () => {
		const res = await client.post('/api/auth/login').send({ email, password });
		expect(res.status).toBe(200);
	});
});
```

Para activarlo en local, crea un usuario en Supabase Dashboard →
Authentication y pon en tu `.env` (variables documentadas en
[USO.md](USO.md) §5):

```
TEST_USER_EMAIL=ada@example.com
TEST_USER_PASSWORD=una-contrasena-de-prueba
```

Nunca commitees esas credenciales.

## 8. Checklist pre-merge

1. `npx prettier --check "src/**/*.ts" "test/**/*.ts"` en verde (tabs).
2. `npm run lint` sin errores.
3. `npm run test:cov` en verde (≥80%).
4. `npm run test:e2e` en verde.
5. Si tocaste el esquema: `npm run db:generate` genera la migración y
   `npm run db:migrate` la aplica (ver [ORM.md](ORM.md) §7).
6. Toda rama de apartado mergea a `develop` solo con el punto 3 en verde
   (flujo de ramas y PRs en [USO.md](USO.md) §§2–3).
