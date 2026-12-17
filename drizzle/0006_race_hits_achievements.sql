-- ACH-006/007 dejan de depender de golpes entre jugadores (mecánica
-- inexistente en el juego) y pasan a contar contactos en carrera:
-- el árbitro del WebSocket mide la proximidad entre naves (métrica
-- raceHits). Se recalibran los umbrales a lo alcanzable en una sala.
UPDATE "achievements" SET "metric" = 'raceHits', "scope" = 'global', "mode" = NULL,
  "description" = 'Choca con tu rival al menos una vez en una carrera.'
  WHERE "code" = 'ACH-006';
UPDATE "achievements" SET "metric" = 'raceHits', "scope" = 'global', "mode" = NULL,
  "tiers" = '[5,25,75]', "description" = 'Choca con tu rival 5 / 25 / 75 veces en carreras.'
  WHERE "code" = 'ACH-007';
