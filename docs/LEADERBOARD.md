# Partidas y leaderboard — guía completa

Cómo se **registra** una partida con todas sus estadísticas y cómo se
**lee** el ranking con todos sus filtros, paso a paso y con ejemplos
listos para copiar. Es la guía de uso; el contrato exacto (con todos
los códigos de error) está en [API.md](API.md) §27 y §38, y el índice
rápido de rutas en [Routes-API.md](Routes-API.md).

Base local: `http://localhost:3000` · Producción:
<https://transcendence-backend-6pzf.onrender.com>

**Índice**

1. [El flujo en dos pasos](#1-el-flujo-en-dos-pasos)
2. [Registrar una partida: `POST /api/matches`](#2-registrar-una-partida-post-apimatches)
3. [Leer el ranking: `GET /api/leaderboard`](#3-leer-el-ranking-get-apileaderboard)
4. [Recetas: los casos de uso típicos](#4-recetas-los-casos-de-uso-típicos)
5. [Del final de la partida al podio (frontend)](#5-del-final-de-la-partida-al-podio-frontend)
6. [Preguntas frecuentes](#6-preguntas-frecuentes)

---

## 1. El flujo en dos pasos

```
┌──────────────────┐   POST /api/matches     ┌─────────────────────┐
│ El juego termina │ ──────────────────────► │  matches (una fila) │
│ y el cliente     │   stats + fuel + mode   │  + progreso logros  │
│ manda las stats  │ ◄────────────────────── │  + level recalculado│
└──────────────────┘   201 + unlocked[]      └──────────┬──────────┘
                                                       │
                     GET /api/leaderboard              │ lee en vivo
┌──────────────────┐ ──────────────────────► ┌──────────▼──────────┐
│ Cualquier página │   métrica + filtros     │  AGGREGADO POR      │
│ (ranking, podio) │ ◄────────────────────── │  PILOTO (rank, value)│
└──────────────────┘   200 + entries[]       └─────────────────────┘
```

- **Registrar** escribe: una fila en `matches` por partida, el progreso
  de los logros y el `level` si sube.
- **Leer** no guarda nada: el ranking se calcula **en vivo** con las
  filas que ya existen. No hay tabla resumen que se desvíe ni caché que
  caduche: lo que se escribe arriba, abajo se lee.

---

## 2. Registrar una partida: `POST /api/matches`

### 2.1 Autenticación

Cabecera obligatoria en todas las llamadas:

```
Authorization: Bearer <accessToken>
Content-Type: application/json
```

El token identifica al piloto: **no** se puede registrar una partida en
nombre de otro (el `user_id` sale del token, nunca del body). Sin token
o con él caducado → `401`.

### 2.2 Campos del body

Objeto **estricto**: una clave que no esté en la lista (o mal
escrita) → `400`. Todo lo opcional cuenta como `0` si no llega, salvo
`timeMs`.

| Campo                | Tipo                    | Obligatorio | Descripción                                     |
| -------------------- | ----------------------- | :---------: | ----------------------------------------------- |
| `mode`               | `landing` \| `race`     |     ✅      | Modo de la partida. Decide qué logros aplican  |
| `timeMs`             | número > 0              |     ✅      | Duración en milisegundos. No desbloquea nada    |
| `score`              | número ≥ 0              |      —      | Puntuación. Alimenta `totalScore` (nivel)       |
| `maxSpeed`           | número ≥ 0              |      —      | Velocidad punta alcanzada                       |
| `avgSpeed`           | número ≥ 0              |      —      | Velocidad media (típico de `landing`)           |
| `distance`           | número ≥ 0              |      —      | Distancia recorrida                             |
| `terrainTons`        | número ≥ 0              |      —      | Toneladas de terreno (típico de `landing`)      |
| `asteroidsDestroyed` | entero ≥ 0              |      —      | Asteroides destruidos (típico de `race`)        |
| `playerHits`         | entero ≥ 0              |      —      | Golpes a otros jugadores                        |
| `hitAllPlayers`      | boolean                 |      —      | ¿Golpeó a **todos** los jugadores de la partida?|
| `fuel`               | número ≥ 0              |      —      | Combustible medido en la partida                |

Notas importantes:

- **`fuel` no desbloquea ningún logro**: se guarda para poder rankear
  por él (`?metric=fuel`) y para consultas posteriores. Si no lo
  mandas, se guarda `0` (igual que el resto de campos ausentes).
- Los decimales están permitidos en todos los campos numéricos salvo
  `asteroidsDestroyed` y `playerHits`, que tienen que ser enteros.
- Un valor negativo, `NaN`, `Infinity` o un `mode` desconocido → `400`
  con detalle por campo en `error.details`.
- El body no puede pasar de 100 KB (`413`), aunque una partida real
  no llega ni de lejos.

### 2.3 Ejemplos

**Mínimo** (solo lo obligatorio; el resto cuenta como 0):

```bash
curl -X POST http://localhost:3000/api/matches \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"mode":"race","timeMs":60000}'
```

**Completo** (lo que manda un cliente real al terminar):

```bash
curl -X POST http://localhost:3000/api/matches \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{
    "mode": "landing",
    "score": 41200,
    "maxSpeed": 1840,
    "avgSpeed": 468,
    "distance": 12400,
    "terrainTons": 3500,
    "asteroidsDestroyed": 0,
    "playerHits": 14,
    "hitAllPlayers": true,
    "fuel": 37.5,
    "timeMs": 84200
  }'
```

**Desde JavaScript** (el frontend al cerrar la pantalla de resultados):

```ts
const res = await fetch(`${API_URL}/api/matches`, {
	method: 'POST',
	headers: {
		Authorization: `Bearer ${accessToken}`,
		'Content-Type': 'application/json',
	},
	body: JSON.stringify({
		mode: 'race',
		score: stats.score,
		maxSpeed: stats.maxSpeed,
		distance: stats.distance,
		asteroidsDestroyed: stats.asteroids,
		playerHits: stats.hits,
		hitAllPlayers: stats.hitEveryone,
		fuel: stats.fuel,
		timeMs: stats.durationMs,
	}),
});
const { data } = await res.json(); // { match, unlocked }
```

### 2.4 Qué hace el servidor con esos datos

Tres cosas, en una sola transacción:

1. **Inserta la fila** en `matches` con el `user_id` del token.
2. **Actualiza el progreso de los logros** leyendo el catálogo de la
   base (no del código):
   - logros `global` → **suman** (`distance`, `terrainTons`,
     `playerHits`, `totalScore`…), salvo `maxSpeed`, que se queda con
     el mayor;
   - logros `match` → **mejor marca**: solo sube, nunca baja, y solo
     cuenta si el `mode` de la partida encaja con el del logro
     (`null` = ambos modos);
   - una métrica que el catálogo no usa se ignora sin error.
3. **Recalcula el `level`** desde el `totalScore` acumulado con los
   umbrales `LEVEL_THRESHOLDS` (solo sube; el cliente nunca envía el
   nivel).

### 2.5 Respuesta

`201`:

```json
{
	"success": true,
	"data": {
		"match": { "id": "…", "recordedAt": "2026-12-09T18:04:11.000Z" },
		"unlocked": [{ "code": "ACH-001", "tier": 2 }]
	},
	"error": null
}
```

- `match.id` → identificador de la partida registrada.
- `unlocked` → niveles desbloqueados **en esta llamada** (`tier` es la
  posición 1-based dentro de `tiers`). **Vacío no significa error**: si
  la partida no desbloqueó nada, la partida sí se registró.

**Errores**: `400` (mode desconocido, campo inválido, clave extra,
cuerpo ilegible) · `401` (sin token o caducado) · `413` (body > 100 KB)
· `503`.

### 2.6 Buenas prácticas para el cliente

- **Manda las stats al terminar**, antes de mostrar el podio: así el
  leaderboard que se pinte después ya las incluye.
- **No reenvíes** la misma partida si la respuesta fue `201`: cada
  llamada crea una fila nueva y duplicaría el acumulado.
- Si la red falla, reintenta con el **mismo body**: el servidor no
  tiene idempotencia por `match.id`, así que un doble envío sí cuenta
  dos veces. Guarda en local un "pendiente de enviar" y márcalo como
  enviado solo con el `201`.
- Pinta `unlocked` como celebración; si viene vacío, no muestres nada.
- No mandes `level`: el servidor lo calcula y lo guarda él solo.

---

## 3. Leer el ranking: `GET /api/leaderboard`

### 3.1 Autenticación

```
Authorization: Bearer <accessToken>
```

El token es **opcional**. Con token, el ranking trae además tu
posición (`me`) y admite `scope=friends`. Sin token (invitado, PLAY AS
GUEST en la web) se sirve el ranking público con `me: null`; solo
`scope=friends` exige sesión y sin token responde `401`. Una cabecera
`Authorization` mal formada o un token caducado siguen dando `401`.

### 3.2 Filtros (query string)

Todos opcionales y combinables entre sí (salvo las exclusiones
indicadas). Sin ninguna query, `GET /api/leaderboard` devuelve el
ranking completo por puntuación acumulada.

| Parámetro | Valores                                     | Por defecto | Para qué sirve                                             |
| --------- | ------------------------------------------- | :---------: | ---------------------------------------------------------- |
| `metric`  | ver [§3.3](#33-métricas-y-cómo-se-agregan)  | `score`     | Ordena el ranking por esa métrica                          |
| `mode`    | `all` \| `landing` \| `race`                | `all`       | Solo partidas de ese modo                                  |
| `period`  | `all` \| `day` \| `week` \| `month`         | `all`       | Ventana rodante desde ahora (24 h / 7 d / 30 d)            |
| `from`    | ISO (`2026-12-01` o `2026-12-01T10:00:00Z`) | —           | Límite inferior **inclusivo** de fecha                     |
| `to`      | ISO (igual que `from`)                      | —           | Límite superior **exclusivo** de fecha                     |
| `scope`   | `all` \| `friends`                          | `all`       | Todos los pilotos o solo tus amigos aceptados              |
| `limit`   | entero 1–100                                | `50`        | Tamaño de la página                                        |
| `offset`  | entero 0–100000                             | `0`         | Desplazamiento dentro del ranking                          |

Reglas de combinación (si se rompen → `400`):

- `period` y `from`/`to` son **excluyentes**: una ventana rodante y un
  rango fijo dicen cosas distintas y no se pueden mezclar.
- `from` debe ser **anterior** a `to`.
- Las fechas se normalizan a UTC en la respuesta (`filters.from` /
  `filters.to`); `2026-12-01` se interpreta como
  `2026-12-01T00:00:00.000Z`.

### 3.3 Métricas y cómo se agregan

El ranking agrupa **las partidas de cada piloto** con la regla que
corresponde. Elegir bien la métrica es la mitad del filtro:

| `metric`             | Agregación                     | Bueno para…                                    |
| -------------------- | ------------------------------ | ---------------------------------------------- |
| `score` (defecto)    | suma de `score`                | Ranking general (es el `totalScore` del nivel) |
| `bestScore`          | máximo de `score`              | "quién ha hecho la mejor partida"              |
| `distance`           | suma                           | Quién más kilómetros acumula                   |
| `terrainTons`        | suma                           | Quién mueve más terreno (landing)              |
| `playerHits`         | suma                           | Quién más golpes reparte                       |
| `asteroidsDestroyed` | suma                           | Quién destruye más asteroides (race)           |
| `maxSpeed`           | máximo de `maxSpeed`           | El piloto más rápido punta                     |
| `avgSpeed`           | máximo de `avgSpeed`           | La mejor velocidad media de una partida        |
| `fuel`               | suma de `fuel`                 | Consumo/acumulado de combustible              |
| `timeMs`             | suma de `timeMs`               | Quién lleva más horas de juego                 |
| `matchesPlayed`      | recuento de partidas           | Quién ha jugado más partidas                   |

Detalle de los `max`: `maxSpeed` y `avgSpeed` comparan **mejores
marcas**, no sumas (sumar velocidades no significa nada). `bestScore`
es el `max(score)` de una sola partida; `score` es la suma de todas.

### 3.4 Ejemplos de filtros

```bash
# Ranking general (el de la portada)
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3000/api/leaderboard"

# Top 10 de carreras de este mes por mejor puntuación
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3000/api/leaderboard?metric=bestScore&mode=race&period=month&limit=10"

# Rango de fechas concreto (from inclusivo, to exclusivo)
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3000/api/leaderboard?from=2026-11-01&to=2026-12-01"

# Mis amigos, por distancia total, página 2 de 20
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3000/api/leaderboard?scope=friends&metric=distance&limit=20&offset=20"
```

### 3.5 `scope=friends`

- Incluye **tus amistades aceptadas y a ti mismo** (si no, no podrías
  ver tu propia posición en el podio de amigos).
- Una solicitud **pendiente** no cuenta: solo `status = "accepted"`.
- El `total` y los `rank` se recalculan **dentro** de ese conjunto:
  ser el 1.º de tus amigos no te hace el 1.º global.

### 3.6 Ranking, empates y paginación

- **Orden**: valor de la métrica descendente. Los empates se rompen
  por nombre ascendente (`null` al final) y después por `id`, así la
  paginación es estable entre llamadas.
- **Empates**: quien tiene el mismo valor **comparte posición**, con
  el sistema 1, 1, 3 (el siguiente puesto se salta los empatados).
- **`total`** es el nº de pilotos que entran con esos filtros (no el nº
  de filas de la página): es lo que usa el paginador para saber si hay
  más páginas.
- **`me`** trae tu posición dentro del ranking **completo**, aunque tu
  fila no caiga en la página pedida (p. ej. `offset` grande). Es
  `null` si no tienes ninguna partida que compute con esos filtros.
- Con `offset` más allá del final, `entries` viene vacío pero `total`
  y `me` siguen siendo correctos: no es un error.

### 3.7 Respuesta

```json
{
	"success": true,
	"data": {
		"entries": [
			{
				"rank": 1,
				"pilot": {
					"id": "22222222-2222-4222-8222-222222222222",
					"name": "Bravo",
					"level": 5,
					"avatar": { "shape": "Hex flat", "eyes": "Stars", "color": "violet" },
					"avatarUrl": null
				},
				"value": 150000,
				"matchesPlayed": 12
			}
		],
		"total": 37,
		"limit": 50,
		"offset": 0,
		"filters": {
			"metric": "score",
			"mode": "all",
			"period": "all",
			"from": null,
			"to": null,
			"scope": "all"
		},
		"me": { "rank": 7, "value": 41200, "matchesPlayed": 3 }
	},
	"error": null
}
```

| Campo                                | Tipo                                     | Significado                                            |
| ------------------------------------ | ---------------------------------------- | ------------------------------------------------------ |
| `entries[].rank`                     | entero ≥ 1                               | Posición (empates compartida)                          |
| `entries[].pilot.id`                 | UUID                                     | Id del piloto (para enlazar a su perfil)               |
| `entries[].pilot.name`               | string \| null                           | Nombre visible; `null` si aún no lo fijó               |
| `entries[].pilot.level`              | entero ≥ 1                               | Nivel; `1` en cuentas sin fila en `profiles`           |
| `entries[].pilot.avatar`             | `{shape, eyes, color}` \| null           | Avatar generado; `null` si usa foto o no tiene fila    |
| `entries[].pilot.avatarUrl`          | string \| null                           | URL pública de la foto; `null` si usa avatar generado  |
| `entries[].value`                    | number                                   | Valor de `metric` ya agregado                          |
| `entries[].matchesPlayed`            | entero ≥ 1                               | Partidas que entraron en el cálculo                    |
| `total`                              | entero ≥ 0                               | Pilotos en el ranking con estos filtros                |
| `filters`                            | objeto                                   | Eco de los filtros aplicados (para pintar la cabecera) |
| `me`                                 | `{rank, value, matchesPlayed}` \| null   | Tu posición global; `null` sin partidas                |

Filas ausentes en el perfil: un piloto sin fila en `profiles` sale con
`name: null`, `avatar: null`, `avatarUrl: null` y `level: 1`. Nunca
rompe la respuesta.

### 3.8 Errores

| Estado | `error.code`     | Cuándo                                                       |
| ------ | ---------------- | ------------------------------------------------------------ |
| `400`  | `BAD_REQUEST`    | `metric`/`mode`/`period`/`scope` desconocidos, `limit` fuera de 1–100, `offset` negativo, `period` junto a `from`/`to`, `from` ≥ `to`, fecha ilegible |
| `401`  | `UNAUTHORIZED`   | `scope=friends` sin cabecera `Authorization`, esquema mal formado o token caducado |
| `503`  | `SERVICE_UNAVAILABLE` | La base de datos no responde                            |

Un filtro desconocido **no** se ignora en silencio: `?metrick=score`
(no `metric`) simplemente no es un filtro y se usa el defecto; en
cambio un valor inválido dentro de un filtro sí da `400`.

### 3.9 Rendimiento y privacidad

- El ranking se calcula **en vivo** sobre `matches` con dos índices
  (`matches_user_id_idx`, `matches_created_at_idx`) y un tope de
  `limit ≤ 100`: no hay tabla que mantener ni caché que invalidar.
- Se ejecuta con el rol `service_role`, porque la RLS solo deja leer
  las partidas **propias** y un ranking, por definición, lee las de
  otros. Ese acceso está justificado y **solo** devuelve agregados
  públicos: posición, valor, nº de partidas, nombre, nivel y avatar.
  Nunca sale una partida individual de otro piloto ni su correo.
- Si un piloto borra su cuenta, sus partidas se caen en cascada y
  desaparece del ranking.

---

## 4. Recetas: los casos de uso típicos

**Podio de la portada (top 3 general)**

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3000/api/leaderboard?limit=3"
```

**"¿Cuánto llevo yo?" con mis amigos**

```jsonc
// GET /api/leaderboard?scope=friends&limit=50&offset=0
// → data.me = { "rank": 2, "value": 300, "matchesPlayed": 4 }
```

**Mejor marca personal de la temporada** (desde el cliente, sin red extra): pide
`?metric=bestScore&scope=friends` y busca tu `id` en `entries`, o mira
`me.value`.

**Ranking semanal por velocidad punta**

```bash
curl -H "Authorization: Bearer $TOKEN" \
  "http://localhost:3000/api/leaderboard?metric=maxSpeed&period=week"
```

**Páginas de un paginador**

```
página N (base 0) → ?limit=20&offset=(N * 20)
hay más páginas   → offset + limit < total
```

**Exportar el ranking completo** (máx 100 por llamada):

```bash
for offset in 0 100 200; do
  curl -s -H "Authorization: Bearer $TOKEN" \
    "http://localhost:3000/api/leaderboard?limit=100&offset=$offset" >> ranking.jsonl
done
```

---

## 5. Del final de la partida al podio (frontend)

1. **Al terminar la partida**, monta el body con todas las stats
   (incluido `fuel`) y envía `POST /api/matches` (§2.3).
2. **Espera el `201`**: pinta `unlocked` como celebración y actualiza
   el nivel si el perfil lo trae nuevo (`GET /api/auth/me`).
3. **Al abrir la pantalla de ranking**, llama a
   `GET /api/leaderboard` con el filtro que corresponda a la pestaña
   (general / por modo / semana / amigos).
4. **Pinta `entries`** con `rank`, `pilot.name` (o un placeholder si
   es `null`), `pilot.level`, `pilot.avatar` o `pilot.avatarUrl`, y
   `value` formateado según `filters.metric`.
5. **Resalta tu fila**: si `me` no está en la página, añade una fila
   "tú" al final o en la posición que indique `me.rank`.
6. **Pagina con `limit`/`offset`** usando `total`; mientras
   `offset + limit < total` hay más páginas.
7. **Maneja los estados**: sin `entries` (nadie ha jugado con esos
   filtros) → estado vacío; `401` → refresca el token; `400` → revisa
   la query (casi siempre un filtro mal combinado).

---

## 6. Preguntas frecuentes

**¿Por qué `fuel` no desbloquea logros?**
Porque el catálogo de logros (tabla `achievements`) no tiene ninguna
métrica `fuel` hoy, y `recordMatch` solo conoce las métricas del
`switch` de `contributionFor` (`src/matches/matches.service.ts`): una
métrica desconocida se ignora sin error. Para que `fuel` desbloquee
algo harían falta dos cosas: una fila en `achievements` con
`metric = 'fuel'` (desde una migración) y su `case` en ese `switch`.
Mientras tanto, `fuel` sí es rankeable desde ya (`?metric=fuel`).

**¿Puedo registrar una partida sin todas las stats?**
Sí: solo `mode` y `timeMs` son obligatorios. Lo que no llegue cuenta
como `0`, y `0` no sube ningún logro (el servidor no guarda filas de
ceros).

**¿Se puede registrar una partida de otro piloto?**
No. El `user_id` sale del token validado contra Supabase Auth.

**¿Por qué `to` es exclusivo?**
Para que los rangos no se solapen ni se pierdan partidas al encadenar
ventanas: `from=2026-11-01&to=2026-12-01` cubre noviembre entero sin
incluir nada de diciembre.

**¿Qué pasa si dos pilotos empatan?**
Comparten posición (1, 1, 3) y se ordena por nombre; el desempate es
estable, así que un piloto no "salta" de página entre dos llamadas.

**¿El leaderboard cambia en tiempo real?**
Se calcula en cada petición, así que lo que registres con
`POST /api/matches` se ve en la siguiente llamada. No hay push: si
quieres refrescar, vuelve a pedirlo.

**¿Por qué a veces `me` viene y la página no me incluye?**
Porque `me` es tu posición en el ranking **completo** y la página es
solo una ventana (`limit`/`offset`). Útil para el "vas el 7.º" de
cualquier pantalla.
