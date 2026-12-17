-- Logros de la carrera multijugador: misma convención que la semilla
-- de 0001 (INSERT idempotente sobre el catálogo; el motor de
-- matches los ignora porque su metric no viene en el payload: los
-- alimenta el árbitro de race al terminar cada carrera).
INSERT INTO "achievements" ("code", "title", "description", "tiers", "unit", "scope", "mode", "metric") VALUES
('ACH-010', 'Primer cara a cara', 'Termina tu primera carrera multijugador.', '[1]', 'RACES', 'global', NULL, 'racePlayed'),
('ACH-011', 'Cabeza a cabeza', 'Gana 1 / 5 / 15 carreras multijugador.', '[1,5,15]', 'WINS', 'global', NULL, 'raceWins'),
('ACH-012', 'Aterrizaje de seda', 'Aterriza limpio 1 / 10 / 25 veces en modo carrera.', '[1,10,25]', 'LANDINGS', 'global', NULL, 'raceCleanLandings'),
('ACH-013', 'Ni contigo ni sin ti', 'Empata 1 / 3 / 10 carreras multijugador.', '[1,3,10]', 'DRAWS', 'global', NULL, 'raceDraws')
ON CONFLICT ("code") DO NOTHING;
