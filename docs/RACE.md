# RACE — carrera multijugador: cómo funciona por dentro

Carrera online de 2 pilotos sobre el mismo terreno (misma semilla),
con árbitro en el servidor. Esta guía es la del **backend**: módulos,
protocolo del WebSocket `/api/race`, reglas y logros. La guía de
integración web/Unity (menú, invitados, overlays) vive en el repo
frontend: [`docs/MULTIPLAYER.md`](https://github.com/adrian-9559/Transcendence-frontend/blob/main/docs/MULTIPLAYER.md).
Referencia rápida de la ruta en [API.md](API.md) §41.

URLs:

| Entorno    | HTTP                                              | WebSocket                                                |
| ---------- | ------------------------------------------------- | -------------------------------------------------------- |
| Local      | `http://localhost:3000`                           | `ws://localhost:3000/api/race`                           |
| Producción | `https://transcendence-backend-6pzf.onrender.com` | `wss://transcendence-backend-6pzf.onrender.com/api/race` |

---

## 1. Cómo funciona por dentro

La carrera vive en el **mismo proceso y puerto** que la API HTTP y que
el chat: `ws` atiende el upgrade solo en `/api/race`
(`src/race/race.gateway.ts`, enganchado en `src/main.ts` junto al
gateway de chat). No hay servidor ni puerto aparte, ni persistencia:
salas, cola y contadores viven **en memoria del proceso**.

```
navegador ──HTTP upgrade /api/race──▶ Express + ws (mismo :3000)
                                            │
                     ┌──────────────────────┼──────────────────────┐
                     ▼                      ▼                      ▼
               auth (token o       árbitro en memoria      relay progress
               invitado, 5 s)      (race.rooms.ts)         al rival (250 ms)
```

**Ciclo de una conexión:**

1. El cliente conecta anónimo. Empieza un temporizador de **5 s**.
2. El **primer frame debe ser el `auth`** (§2). El token no viaja en
   la URL a propósito: acabaría en los logs de acceso.
3. Auth válida → el socket queda registrado por jugador. Inválido,
   mal formado o silencio → error `unauthorized` + cierre `4401`.
4. Entrada por código (`create`/`join`) o por cola (`queue`): en
   cuanto hay 2, el árbitro crea la sesión con su **semilla** y manda
   `start` a ambos. Los dos clientes generan el mismo terreno.
5. Durante la carrera, `progress` se relaya al rival tal cual
   (throttle 250 ms por jugador) y `landed`/`crash` los juzga el
   árbitro (§5). Al cerrar la sala, cada piloto recibe su `ended`
   relativo con lo desbloqueado (§6).
6. Un barrido cada **1 s** expulsa a los inactivos (>10 s sin frames
   válidos) y aplica el fallback a los 5 min. En apagado
   (`SIGTERM`/`SIGINT`) se cierran las salas vivas y se descarga el
   `ended`/logros de cada piloto **antes** de cerrar sockets y BD.

**Dónde vive cada cosa:**

| Pieza                              | Fichero                                       |
| ---------------------------------- | --------------------------------------------- |
| Protocolo (frames y esquemas zod)  | `src/race/race.types.ts`                       |
| Árbitro y salas/cola (puro)        | `src/race/race.rooms.ts`                       |
| Conexiones y dispatch              | `src/race/race.gateway.ts`                     |
| Ruta `GET /api/race/token`         | `src/race/race.routes.ts`                      |
| Logros de carrera                  | `src/achievements/achievements.service.ts` (`recordRaceProgress`) |
| Catálogo                             | tabla `achievements` (semilla en `drizzle/0001…` + `0005_race_achievements.sql`) |

**Decisiones que condicionan al cliente:**

- **El servidor cuenta los aterrizajes.** `landed` lo manda el cliente
  al ver el resultado en Unity, pero el contador autoritativo es el
  del árbitro: un `landed` tras haber explotado se ignora (si no, se
  podría ganar el fallback explotado).
- **Una sola instancia** (plan gratuito de Render): salas y cola en
  memoria, como el chat. Un reinicio pierde las carreras en curso; el
  barrido de inactividad las cierra con las reglas de desconexión.
  Si algún día hay varias instancias, el punto a cambiar es el
  almacén (`race.rooms.ts` deja la interfaz `RaceStore`), no el
  protocolo.
- **Dos gateways, un servidor**: chat y carrera comparten el HTTP
  server con el patrón `noServer` + despacho con guardia
  (`shouldHandle`). Con `WebSocketServer({server, path})`, `ws`
  aborta con 400 los upgrades ajenos y cada gateway rompía al otro
  (carrera 400, chat "Invalid frame header"). Hay test de
  coexistencia: no volver a `{server}` sin guardia.
- **Heartbeat cada 30 s** (ping/pong del servidor), igual que el chat.
  El cliente además manda su `ping` cada **5 s** (menos que la ventana
  de inactividad de 10 s: pausar el juego no pierde la carrera); la
  inactividad que cuenta para el árbitro es *cualquier* frame válido,
  no solo el ping.

---

## 2. Conectar y autenticar

Dos formas de primer frame, ambas con la grafía del chat
(`{type:"auth",…}`) o la propia (`{t:"auth",…}`):

```json
{ "type": "auth", "token": "<access token de Supabase>" }
{ "type": "auth", "guest": { "id": "<id de pestaña>", "name": "Ada" } }
```

### Con cuenta

El token sale de `GET /api/race/token` (Bearer → valida con
`fetchAuthUser` y devuelve `{token}`). La web no usa esta ruta
directa —usa su puente de Next, porque la cookie `httpOnly` no viaja
cross-site en producción—, pero el contrato del gateway es el mismo:
primer frame con el token, validado contra Supabase al conectar.

```ts
const ws = new WebSocket('wss://…/api/race');
ws.onopen = () => {
	// PRIMERO y sin falta: el auth. Sin él en 5 s, cierre 4401.
	ws.send(JSON.stringify({ type: 'auth', token: accessToken }));
};
```

### Invitado (sin cuenta)

Sin sesión no hay token que validar: el cliente declara una identidad
efímera y el servidor la acepta tal cual, con dos saneos:

- `id`: 8–64 caracteres `[A-Za-z0-9_-]` (si no, `unauthorized`).
  El jugador queda como `guest:<id>`, un espacio de nombres que jamás
  colisiona con un UUID de Supabase.
- `name`: 1–24 caracteres (el esquema rechaza fuera de rango);
  controles fuera y espacios recortados, vacío resultante →
  `PILOTO`. Es el nombre visible en el lobby.

El invitado ocupa plaza y juega igual (aleatorio incluido), pero **no
persiste nada**: sin cuenta no hay logros ni partida guardada, y la
sala muere con la conexión. La identidad la pone el cliente (id por
pestaña en `sessionStorage`); el servidor no la firma ni la recuerda.

Al autenticar, el gateway registra el socket por jugador (un jugador
puede tener varios sockets abiertos; la sala se gobierna por
jugador, no por socket).

---

## 3. Salas, códigos y cola aleatoria

El almacén (`race.rooms.ts`) es lógica pura en memoria, con reloj y
azar inyectables para tests:

- **Por código**: `create` abre una sala en `lobby` con un código de
  **6 caracteres** `[A-Z0-9]` (asignación con reintentos acotados; si
  hay colisión se reintenta, nunca se pisa una sala viva). `join`
  mete al segundo y la sala pasa a `racing` **sin paso intermedio**:
  el gateway anuncia `joined` a los dos y después `start`.
- **Aleatorio**: `queue` deja al jugador en una cola FIFO. Al llegar
  el segundo, se crea la sala ya en `racing` con su semilla y se
  manda `start` a ambos — esa es la "sesión que crea el servidor".
  Un jugador ya en sala no puede crear/unirse a otra
  (`already-in-room`); re-encolarse es idempotente. Salir de la cola
  es cerrar el socket. **No hay rivales sintéticos**: la cola espera
  a un humano (expira a los 2 min sin actividad; los lobbies, a los
  10 min).
- **Espectadores**: `spectate` con el código de una sala viva no
  ocupa plaza: recibe `start` (al entrar o al arrancar), cada
  `rival` y un `ended` neutro al cerrar. Sus `progress`/`landed` se
  ignoran en silencio.
- **Presencia**: tras cada auth, cola y desconexión se difunde
  `{t:"queue-status",waiting,online}` cuando cambia (`online` =
  jugadores distintos con socket abierto **sin contar espectadores**)
  para que el menú sepa si hay alguien esperando (la web bloquea
  ALEATORIO sin presencia: 0 en línea).
- **Semilla**: entero de 31 bits por sala, el mismo para los dos
  clientes (cada uno genera su terreno desde ahí; si el cliente
  reintenta la escena, relee la URL y conserva el terreno).

Errores de sala (frame `{t:"error",code}`): `invalid-code` (formato
raro), `room-not-found`, `room-full`, `already-in-room`,
`not-in-room` (acción fuera de sala), `bad-frame` (JSON ilegible o
frame desconocido: no cierra la conexión) y `unauthorized`.

---

## 4. Frames en juego

| Cliente → servidor | Cuándo |
|---|---|
| `progress {landings,x,y,state,thrust?,angle?}` | Telemetría ~4 Hz; se relaya al rival como `rival` (con los aterrizajes **autoritativos** del árbitro y `playerId`) con throttle de 250 ms por jugador (si no, se descarta en silencio) |
| `landed` | Aterrizaje limpio (la web lo manda al ver el `success` de Unity); el árbitro aplica enfriamiento anti-spam |
| `crash` | Explosión al aterrizar |
| `ready` | Unity cargó y vuela: el servidor arranca el reloj y manda `go` a los dos cuando van ambos (timeout de preparación: 30 s) |
| `spectate` | Mirar una sala por código sin ocupar plaza |
| `ping` | Latido del cliente (respuesta `pong`) |

| Servidor → cliente | Campos |
|---|---|
| `rival {landings,x,y,state,playerId,thrust?,angle?}` | El `progress` del rival (aterrizajes autoritativos; los espectadores reciben a los dos pilotos identificados) |
| `go` | Ambos listos: a volar (el reloj de 5 min y la inactividad cuentan desde aquí) |
| `ended {result,reason,unlocked}` | Fin de la sala: resultado **relativo al receptor**, motivo absoluto y logros desbloqueados (§6) |

Cada frame válido refresca la actividad del jugador (también el
`ping`): la inactividad se mide sobre frames, no sobre telemetría.

---

## 5. El árbitro (reglas exactas)

Por jugador: aterrizajes limpios, si ha explotado y última actividad.
Al primer `crash` de P:

1. Rival con ≥1 aterrizaje limpio → **gana el rival**
   (`reason: landed-well` si aterriza después del crash;
   `rival-crashed-you-landed` si ya había aterrizado y el crash de P
   cierra la sala).
2. Rival con 0 → P queda `crashed` y la carrera **sigue**: si el
   rival aterriza limpio → gana el rival (`landed-well`); si el rival
   también explota → **empate** (`both-crashed`).

Desconexión o inactividad >10 s: quien se va estrellado pierde
siempre; si no, mismo árbol que el crash (rival a 0 → empate
directo, `disconnect`). Si **los dos** van inactivos a la vez,
deciden los aterrizajes (o empate). A los 5 min sin decisión: gana
quien tenga más aterrizajes limpios — un estrellado no gana por
fallback —; igual → empate (`timeout`).

---

## 6. Logros de carrera (ACH-010…013)

El catálogo vive en la tabla `achievements` (ver
[LOGROS.md del frontend](https://github.com/adrian-9559/Transcendence-frontend/blob/main/docs/LOGROS.md));
las métricas de carrera **no** vienen en `POST /api/matches`, las decide
este árbitro al cerrar la sala:

| Código | Título | Métrica | Umbrales |
|---|---|---|---|
| ACH-010 | Primer cara a cara | `racePlayed` | 1 |
| ACH-011 | Cabeza a cabeza | `raceWins` | 1 / 5 / 15 |
| ACH-012 | Aterrizaje de seda | `raceCleanLandings` | 1 / 10 / 25 |
| ACH-013 | Ni contigo ni sin ti | `raceDraws` | 1 / 3 / 10 |
| ACH-006 | Tocaorbitales | `raceHits` | 1 (recalibrado en `0006`) |
| ACH-007 | Machaca orbitales | `raceHits` | 5 / 25 / 75 (recalibrado en `0006`) |

`sendEnds` llama a `recordRaceProgress(userId, deltas)` por piloto
**con cuenta** (jugada siempre; victoria/empate según resultado;
aterrizajes limpios acumulados en la sala) dentro de la transacción
RLS de siempre, y lo desbloqueado —`{code,tier,title}`— viaja en el
frame `ended` para que la web lo enseñe. El invitado se salta el
registro por completo (no hay cuenta a la que apuntar). Un fallo al
registrar se anota en el log y la carrera se anuncia igual, sin
logros: **nunca rompe el fin de la partida**.

La siembra del catálogo va en la migración
`0005_race_achievements.sql` (idempotente, `ON CONFLICT DO NOTHING`);
en bases ya creadas hay que aplicarla (en producción ya está sembrada).

---

## 7. Tests

```bash
npm test -- src/race src/achievements   # árbitro + gateway + logros
```

- `race.rooms.spec.ts` — matriz completa del árbitro (crash con/sin
  progreso rival, doble crash, desconexión, fallback, códigos, cola,
  throttle) con reloj/azar inyectados.
- `race.gateway.spec.ts` — auth cuenta e invitado, flujo
  crear/unir/cola, relay, `ended` relativos, y la **regresión de
  coexistencia** con el gateway de chat en el mismo servidor.
- `achievements.service.spec.ts` — `recordRaceProgress` contra la BD
  de test (pglite): acumulación, niveles y deltas a cero.

Cobertura del módulo `race`: >95 % (el repo exige ≥80 % global).
Ojo en esta máquina: `npm test` a secas puede fallar por contención de
workers; `npx jest --runInBand` con
`NODE_OPTIONS=--experimental-vm-modules` es la forma fiable (así lo
corre el script `test` del `package.json`).

---

## 8. Límites y notas de producción

- **Una instancia**: salas, cola y registros de sockets en memoria.
  Reiniciar el backend = carreras en curso perdidas (el cliente del
  rival ve el cierre y el árbitro hubiera aplicado desconexión).
- **Sin persistencia**: nada de la carrera se guarda salvo los logros
  de cuentas reales (§6). El historial de partidas de cada descenso
  lo sigue registrando Unity por su vía (`POST /api/matches`,
  `mode:"race"`), invitado no incluido.
- **El token solo vale validado**: un invitado puede declararse el
  nombre que quiera (incluido el de un piloto real): no se le atribuye
  nada, pero no hay verificación de identidad que enseñar en el lobby.
- **Orden por socket**: los frames se procesan en cadena por
  conexión; un `create` enviado en el mismo tick que el `auth` no se
  pierde (garantía del gateway, cubierta por test).

## 9. Problemas típicos

| Síntoma | Causa |
|---|---|
| `400` al abrir `/api/race` | Otro `WebSocketServer({server})` en el proceso abortando upgrades ajenos (§1). |
| Cierre `4401` inmediato | Auth mal formada, token caducado o invitado con id fuera de `[A-Za-z0-9_-]{8,64}`. |
| `room-full` al unirte | La sala ya tiene 2 jugadores (o ya arrancó). |
| El rival nunca se mueve | El relay va con throttle y solo en `racing`; si el rival no ha recibido `start`, no hay telemetría que relayar. |
| Sin logros al ganar | El ganador jugaba como invitado (§6) o el registro falló y quedó en el log (`Race achievements could not be recorded…`). |
