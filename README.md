# Transcendence-backend (privado)

Todo el código del backend vive aquí: API, juego, chat y autenticación.
Stack: Express 5 + TypeScript + Supabase (Postgres gestionado).

Repo independiente pero integrado como submódulo en
[`Transcendence`](https://github.com/adrian-9559/Transcendence) (padre).

## Despliegue

API en producción: <https://transcendence-backend-6pzf.onrender.com>

- `GET /health` — liveness (200 siempre).
- `GET /health/ready` — liveness + conectividad Supabase.
- Detalle del despliegue: [docs/DEPLOY.md](docs/DEPLOY.md).

## Documentación

- **[docs/USO.md](docs/USO.md)** — alcance del repo, mapa de ramas
  (`main`, `develop`, `test`, `autenticacion`), flujo de PRs y convención
  de commits. Léelo antes de tu primer `commit`.
- **[docs/SUPABASE.md](docs/SUPABASE.md)** — conexión, env vars, política
  de keys y troubleshooting de la base de datos.
- **[docs/TESTS.md](docs/TESTS.md)** — cómo escribir tus propios tests
  (plantillas unit/e2e) y checklist pre-merge.
- **[docs/API.md](docs/API.md)** — contrato HTTP: envoltura `{ success, data,
  error }`, rutas disponibles y códigos de error.
- **[docs/SCHEMA-SYNC.md](docs/SCHEMA-SYNC.md)** — herramienta de
  verificación y creación de tablas al arrancar.
- La operativa de submódulos (punteros, clonado) está en la
  [guía de equipo del padre](https://github.com/adrian-9559/Transcendence/blob/main/docs/GUIA-EQUIPO.md).
