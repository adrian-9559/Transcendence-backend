# Transcendence-backend (privado)

Todo el código del backend vive aquí: API, juego, chat y autenticación.
Stack: Express 5 + TypeScript + Drizzle ORM + Supabase (Postgres
gestionado + Auth).

Repo independiente pero integrado como submódulo en
[`Transcendence`](https://github.com/adrian-9559/Transcendence) (padre).

## Arranque rápido

```bash
cp .env.example .env   # rellena tus valores; .env jamás se commitea
npm install
npm run start:dev      # http://localhost:3000 (+ recarga)
curl http://localhost:3000/health   # {"status":"ok",...}
```

## Despliegue

API en producción: <https://transcendence-backend-6pzf.onrender.com>

- `GET /health` — liveness (200 siempre).
- `GET /health/ready` — liveness + conectividad Supabase.
- Detalle del despliegue: [docs/DEPLOY.md](docs/DEPLOY.md).

## Documentación

**Si vienes del frontend** (integrar login/registro):

- **[docs/AUTH.md](docs/AUTH.md)** — qué mandar y qué recibes en cada
  flujo de autenticación, con ejemplos listos para copiar.
- **[docs/PERFIL.md](docs/PERFIL.md)** — guía de configuración del
  usuario: nombre, correo, tema, avatar, foto y nivel en una página.
- **[docs/CHAT.md](docs/CHAT.md)** — cómo funciona el chat (protocolo,
  persistencia, reconexión) y cómo integrarlo desde el frontend.
- **[docs/RACE.md](docs/RACE.md)** — la carrera multijugador por dentro:
  salas y cola aleatoria, árbitro, invitados sin cuenta, protocolo
  WebSocket y logros ACH-010…013.
- **[docs/API.md](docs/API.md)** — referencia ruta por ruta del contrato
  HTTP (`{ success, data, error }`) y códigos de error.
- **[docs/Routes-API.md](docs/Routes-API.md)** — índice rápido de todas
  las rutas (método, auth, request y respuesta en una página).
- **[docs/LEADERBOARD.md](docs/LEADERBOARD.md)** — cómo registrar una
  partida con todas sus estadísticas (incluido `fuel`) y cómo leer el
  ranking con todos sus filtros, con ejemplos listos para copiar.

**Si vas a desarrollar aquí** (backend):

- **[docs/USO.md](docs/USO.md)** — alcance del repo, mapa de ramas,
  flujo de PRs y convención de commits. Léelo antes de tu primer
  `commit`. Incluye variables de entorno y scripts.
- **[docs/TESTS.md](docs/TESTS.md)** — cómo escribir tests (plantillas
  unit/e2e) y checklist pre-merge (cobertura ≥80%).
- **[docs/TECNOLOGIAS.md](docs/TECNOLOGIAS.md)** — qué es cada pieza
  del stack (incluidos los WebSockets) y cómo se usa aquí.

**Datos y despliegue:**

- **[docs/ORM.md](docs/ORM.md)** — la capa de datos: Drizzle, la
  conexión directa a Postgres, cómo se preserva la RLS, el esquema, las
  migraciones y cómo se escriben repositorios y tests.
- **[docs/SUPABASE.md](docs/SUPABASE.md)** — conexión, env vars, política
  de keys y troubleshooting de la base de datos.
- **[docs/ENV.md](docs/ENV.md)** — contrato completo de variables de
  entorno: cuáles son obligatorias, defectos y qué pasa si falta cada una.
- La operativa de submódulos (punteros, clonado) está en la
  [guía de equipo del padre](https://github.com/adrian-9559/Transcendence/blob/main/docs/GUIA-EQUIPO.md).

## Licencia

El código de este repo está bajo la **licencia MIT** (ver
[`LICENSE`](LICENSE), © 2026 idiaz-ca, adiescr, agarcia,
simgarci), la misma en los tres repos del proyecto. Las
dependencias npm conservan sus propias licencias
(`package.json` / `package-lock.json`); el mapa completo de
terceros del proyecto está en la ficha de licencias del
frontend (`frontend/docs/LICENCIAS.md` en el repo padre).
