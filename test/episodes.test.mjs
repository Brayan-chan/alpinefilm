import test from "node:test";
import assert from "node:assert/strict";
import { continueEpisode, nextEpisode } from "../src/playback/episodes.ts";
const chapter = (id, seasonNumber, number, extra = {}) => ({
  id,
  title: id,
  seasonId: "s" + seasonNumber,
  seasonNumber,
  number,
  durationSeconds: 100,
  positionSeconds: 0,
  completed: false,
  watchedAt: null,
  ...extra,
});
test("elige el primero y continúa entre temporadas sin saltar al primero accidentalmente", () => {
  const items = [chapter("a", 1, 1), chapter("b", 1, 2), chapter("c", 2, 1)];
  assert.equal(continueEpisode(items).id, "a");
  assert.equal(nextEpisode(items, "b").id, "c");
  assert.equal(nextEpisode(items, "missing"), undefined);
  assert.equal(nextEpisode(items, "c"), undefined);
  assert.equal(continueEpisode([]), undefined);
});
test("reanuda el último capítulo visto y pasa al siguiente si terminó", () => {
  const items = [
    chapter("a", 1, 1, { positionSeconds: 30, watchedAt: "2026-01-01" }),
    chapter("b", 1, 2, { positionSeconds: 50, watchedAt: "2026-01-02" }),
    chapter("c", 2, 1),
  ];
  assert.equal(continueEpisode(items).id, "b");
  items[1].completed = true;
  assert.equal(continueEpisode(items).id, "c");
  items[1].completed = false;
  items[1].positionSeconds = 100;
  assert.equal(continueEpisode(items).id, "c");
});
test("al completar toda la serie permite volver a empezar", () => {
  const items = [
    chapter("a", 1, 1, {
      completed: true,
      positionSeconds: 100,
      watchedAt: "2026-01-01",
    }),
    chapter("b", 1, 2, {
      completed: true,
      positionSeconds: 100,
      watchedAt: "2026-01-02",
    }),
  ];
  assert.equal(continueEpisode(items).id, "a");
});
