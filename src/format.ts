export function formatTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  if (hours > 0) {
    return `${hours}:${mins.toString().padStart(2, "0")}:${secs
      .toString()
      .padStart(2, "0")}`;
  }
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export const PARKRUN_DISTANCE_KM = 5;

export function formatPace(
  seconds: number,
  distanceKm = PARKRUN_DISTANCE_KM,
): string {
  const totalSecs = Math.round(seconds / distanceKm);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}/km`;
}

export function formatTopPercent(percent: number): string {
  return percent < 1 ? "Top <1%" : `Top ${Math.round(percent)}%`;
}
