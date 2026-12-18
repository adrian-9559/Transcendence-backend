// Crea (o restablece) el usuario demo para probar Transcendence en local.
//
// Lo ejecuta `make demo` dentro del contenedor backend (ver Makefile del
// repo padre), o en desarrollo con `npm run demo:user` en este repo.
//
// Credenciales configurables por entorno (valores por defecto pensados
// solo para pruebas locales):
//   DEMO_USER_EMAIL      demo@transcendence.dev
//   DEMO_USER_PASSWORD   Demo42!2026
//   DEMO_USER_NAME       Demo Pilot
//
// Dos caminos:
//   - Con SUPABASE_SERVICE_ROLE_KEY: Admin API de Supabase (crea el
//     usuario ya confirmado, o le restablece la contraseña si existe).
//   - Sin service role: registro normal con la anon key; si el proyecto
//     exige confirmación por email, avisa y sale con código 3.
//
// El alta se hace en el proyecto de Supabase que apunte SUPABASE_URL.
// Si SUPABASE_DB_URL está definida, también se asegura la fila de
// `profiles` (nombre visible) — el backend la crearía al entrar, pero
// dejarla lista evita un perfil vacío en el primer login.

import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

// Node >= 22 (la imagen Docker) ya trae WebSocket global; en Node < 22
// supabase-js lo exige y se le pasa el paquete `ws` (dependencia del
// backend) como transporte.
const WebSocketImpl =
	globalThis.WebSocket ?? (await import('ws')).default;
globalThis.WebSocket ??= WebSocketImpl;

const EMAIL = (process.env.DEMO_USER_EMAIL || 'demo@transcendence.dev').trim().toLowerCase();
const PASSWORD = process.env.DEMO_USER_PASSWORD || 'Demo42!2026';
const DISPLAY_NAME = (process.env.DEMO_USER_NAME || 'Demo Pilot').trim().slice(0, 50) || 'Demo Pilot';
const SUPABASE_URL = (process.env.SUPABASE_URL || '').trim();
const ANON_KEY = (process.env.SUPABASE_ANON_KEY || '').trim();
const SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const DB_URL = (process.env.SUPABASE_DB_URL || '').trim();

const LOGIN_URL = (
	process.env.FRONTEND_URL ||
	process.env.NEXT_PUBLIC_SITE_URL ||
	'http://localhost:5500'
).replace(/\/$/, '');

function fail(message, code = 2) {
	console.error(`\nERROR: ${message}`);
	process.exit(code);
}

function printReady(note) {
	console.log(`\n${note}`);
	console.log('Usuario demo listo para probar Transcendence:');
	console.log(`  email:    ${EMAIL}`);
	console.log(`  password: ${PASSWORD}`);
	console.log(`  login:    ${LOGIN_URL}/signin`);
}

/** Busca un usuario por email vía Admin API (paginando). */
async function findUserByEmail(admin) {
	for (let page = 1; page <= 10; page += 1) {
		const { data, error } = await admin.auth.admin.listUsers({
			page,
			perPage: 1000,
		});
		if (error) throw new Error(`listUsers: ${error.message}`);
		const found = data.users.find(
			(u) => (u.email || '').toLowerCase() === EMAIL,
		);
		if (found) return found;
		if (data.users.length < 1000) return null;
	}
	return null;
}

/** Deja creada/actualizada la fila de profiles si hay conexión directa. */
async function ensureProfile(userId) {
	if (!DB_URL || !userId) return;
	try {
		const { default: postgres } = await import('postgres');
		const sql = postgres(DB_URL, { max: 1 });
		try {
			await sql`
				INSERT INTO profiles (user_id, name)
				VALUES (${userId}, ${DISPLAY_NAME})
				ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name
			`;
		} finally {
			await sql.end();
		}
	} catch (error) {
		// No fatal: el backend crea la fila de perfil al primer login.
		console.warn(
			`Aviso: no se pudo asegurar la fila de profiles (${error.message}). ` +
				'El backend la creará al iniciar sesión.',
		);
	}
}

async function main() {
	if (!SUPABASE_URL || !ANON_KEY) {
		fail(
			'Faltan SUPABASE_URL y/o SUPABASE_ANON_KEY en el entorno ' +
				'(copia backend/.env.example a .env y rellénalo).',
		);
	}

	// Preflight: mensaje claro si el proyecto de Supabase no es alcanzable
	// (placeholder en .env, sin red…) en vez de un «fetch failed» críptico.
	try {
		const base = SUPABASE_URL.replace(/\/$/, '');
		const res = await fetch(`${base}/auth/v1/health`, {
			headers: { apikey: ANON_KEY },
		});
		if (!res.ok) {
			fail(`Supabase responde ${res.status} en /auth/v1/health (revisa SUPABASE_URL y SUPABASE_ANON_KEY del .env).`);
		}
	} catch (error) {
		fail(
			`No se alcanza Supabase en ${SUPABASE_URL}: ${error.cause?.message || error.message}. ` +
				'¿Está rellenado el .env con el proyecto real?',
		);
	}

	const authOptions = {
		global: { WebSocket: WebSocketImpl },
		realtime: { transport: WebSocketImpl },
		auth: { autoRefreshToken: false, persistSession: false },
	};
	let userId = null;

	if (SERVICE_ROLE_KEY) {
		const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, authOptions);

		const existing = await findUserByEmail(admin).catch((error) => {
			fail(`No se pudo listar usuarios con la service role: ${error.message}`);
		});

		if (existing) {
			const { error } = await admin.auth.admin.updateUserById(existing.id, {
				password: PASSWORD,
				email_confirm: true,
				user_metadata: { display_name: DISPLAY_NAME, name: DISPLAY_NAME },
			});
			if (error) fail(`No se pudo restablecer el usuario demo: ${error.message}`);
			userId = existing.id;
			await ensureProfile(userId);
			printReady(`El usuario demo ya existía; contraseña restablecida (${existing.id}).`);
			return;
		}

		const { data, error } = await admin.auth.admin.createUser({
			email: EMAIL,
			password: PASSWORD,
			email_confirm: true,
			user_metadata: { display_name: DISPLAY_NAME, name: DISPLAY_NAME },
		});
		if (error) {
			fail(`No se pudo crear el usuario demo con la Admin API: ${error.message}`);
		}
		userId = data.user.id;
		await ensureProfile(userId);
		printReady(`Usuario demo creado (${userId}).`);
		return;
	}

	// Sin service role: registro normal con la anon key.
	const client = createClient(SUPABASE_URL, ANON_KEY, authOptions);
	const { data, error } = await client.auth.signUp({
		email: EMAIL,
		password: PASSWORD,
		options: { data: { display_name: DISPLAY_NAME, name: DISPLAY_NAME } },
	});
	userId = data?.user?.id ?? null;

	if (error && /already|registered|exists/i.test(error.message)) {
		// Ya registrado: comprobar que las credenciales demo entran.
		const { data: session, error: signInError } =
			await client.auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
		if (signInError || !session?.user) {
			fail(
				'El usuario demo ya existe pero no se puede entrar con estas ' +
					'credenciales (¿cambiaste la contraseña?). Define ' +
					'SUPABASE_SERVICE_ROLE_KEY para restablecerla automáticamente.',
				3,
			);
		}
		userId = session.user.id;
		await ensureProfile(userId);
		printReady(`El usuario demo ya existía; credenciales verificadas (${userId}).`);
		return;
	}
	if (error) {
		fail(`No se pudo registrar el usuario demo: ${error.message}`, 3);
	}
	if (!data?.session) {
		fail(
			'Supabase creó la cuenta pero exige confirmación por email antes ' +
				'del primer login. Define SUPABASE_SERVICE_ROLE_KEY en .env ' +
				'para crear el usuario demo ya confirmado.',
			3,
		);
	}

	await ensureProfile(userId);
	printReady(`Usuario demo creado (${userId}).`);
}

await main();
