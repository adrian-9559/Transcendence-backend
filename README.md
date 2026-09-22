# Transcendence-backend (submódulo, repo privado independiente)

Todo el código del backend vive aquí. Stack aún sin definir: este README solo
cubre el uso Git correcto del submódulo.

## Uso correcto

```bash
# entrar al hijo y trabajar en rama
cd backend
git checkout -b feat/mi-cambio
# ... editar ...
git add -A && git commit -m "feat: ..." && git push -u origin feat/mi-cambio
# PR en GitHub contra Transcendence-backend, merge a main
```

Después de cada merge, alguien debe actualizar el puntero en el repo padre
(ver `Transcendence/README.md` §3).

## Prohibido

- No editar código de frontend o SQL suelto aquí.
- No commitear `.env` ni secretos.
