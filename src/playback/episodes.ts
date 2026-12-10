import type { EpisodeWatch } from "../types/api";
import { resumePosition } from "./progress.ts";
export function nextEpisode(
  items: EpisodeWatch[],
  id: string,
): EpisodeWatch | undefined {
  const index = items.findIndex((item) => item.id === id);
  return index < 0 ? undefined : items[index + 1];
}
export function continueEpisode(
  items: EpisodeWatch[],
): EpisodeWatch | undefined {
  const latest = items
    .filter((item) => item.watchedAt)
    .sort((a, b) => (b.watchedAt ?? "").localeCompare(a.watchedAt ?? ""))[0];
  if (!latest) return items[0];
  if (
    resumePosition(
      latest.positionSeconds,
      latest.durationSeconds,
      latest.completed,
    ) > 0
  )
    return latest;
  const finished = latest.completed || latest.positionSeconds > 0;
  return finished
    ? (nextEpisode(items, latest.id) ??
        items.find((item) => !item.completed) ??
        items[0])
    : latest;
}
