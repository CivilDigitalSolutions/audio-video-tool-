import { PERSON, objectName } from './objects';
import type { Box, CctvFile, CctvResult, Decision, ReviewFilter, Sighting } from './types';

export const DECISION_LABELS: Record<Decision, string> = {
  relevant: 'Relevant',
  again: 'Check again',
  no: 'Not relevant',
  mistake: 'False alarm',
};
export const DECISIONS = Object.keys(DECISION_LABELS) as Decision[];

export const NO_FILTER: ReviewFilter = { from: '', to: '', decision: 'all', label: 'all' };

/** True when enough of something is inside the area, or it fills much of a small one. */
export function inArea(item: Box, area: Box): boolean {
  const width = Math.min(item.x + item.width, area.x + area.width) - Math.max(item.x, area.x);
  const height = Math.min(item.y + item.height, area.y + area.height) - Math.max(item.y, area.y);
  if (width <= 0 || height <= 0) return false;
  return width * height >= 0.25 * Math.min(item.width * item.height, area.width * area.height);
}

const DAY = 86_400;
const secondsOfDay = (time: string) => {
  const [h = 0, m = 0] = time.split(':').map(Number);
  return h * 3600 + m * 60;
};

/** Whether any of a sighting falls between two times on the recorder's clock. Null if the clock is not known. */
export function inHours(sighting: Sighting, file: Pick<CctvFile, 'startedAt'> | undefined, from: string, to: string): boolean | null {
  const began = file?.startedAt ? Date.parse(`${file.startedAt}Z`) / 1000 : NaN;
  if (Number.isNaN(began)) return null;
  const opens = secondsOfDay(from || '00:00');
  const length = (secondsOfDay(to || '24:00') - opens + DAY) % DAY || DAY;
  const wrap = (seconds: number) => ((seconds % DAY) + DAY) % DAY;
  const sinceOpening = wrap(began + sighting.start - opens);
  return sinceOpening < length || sinceOpening + (sighting.end - sighting.start) >= DAY;
}

/** The sightings that match the filter, and how many were left out only because their time of day is not known. */
export function applyFilter(sightings: Sighting[], files: CctvFile[], { from, to, decision, label }: ReviewFilter) {
  const byId = new Map(files.map((f) => [f.id, f]));
  let unknownTime = 0;
  const shown = sightings.filter((s) => {
    if (label !== 'all' && s.label !== label) return false;
    const decided = s.review?.decision ?? null;
    if (decision === 'open' ? decided !== null : decision !== 'all' && decided !== decision) return false;
    if (!from && !to) return true;
    const inside = inHours(s, byId.get(s.fileId), from, to);
    if (inside === null) unknownTime++;
    return inside === true;
  });
  return { shown, unknownTime };
}

export function describeFilter({ from, to, decision, label }: ReviewFilter): string {
  const parts = [
    ...(label === 'all' ? [] : [objectName(label)]),
    ...(from || to ? [`recorder time ${from || '00:00'} to ${to || '24:00'}`] : []),
    ...(decision === 'open' ? ['not reviewed'] : decision === 'all' ? [] : [`marked ${DECISION_LABELS[decision].toLowerCase()}`]),
  ];
  return parts.join(', ');
}

export function describeArea(area: Box | null): string {
  if (!area) return 'Whole picture';
  const p = (n: number) => `${Math.round(n * 100)}%`;
  return `${p(area.x)} from left, ${p(area.y)} from top, ${p(area.width)} wide, ${p(area.height)} high`;
}

/** Fills in what scans saved by earlier versions did not have. */
export function upgrade(saved: CctvResult): CctvResult {
  return {
    ...saved,
    settings: { ...saved.settings, lookFor: saved.settings.lookFor ?? [PERSON], fingerprints: saved.settings.fingerprints ?? false },
    files: saved.files.map((f) => ({ ...f, area: f.area ?? null, modified: f.modified ?? '', sha256: f.sha256 ?? null, scannedWith: f.scannedWith ?? '' })),
    // Earlier versions looked only for people, and called the count "people".
    sightings: saved.sightings.map((s) => ({ ...s, label: s.label ?? PERSON, stayed: s.stayed ?? false, count: s.count ?? (s as { people?: number }).people ?? 1 })),
    log: saved.log ?? [],
    reviewer: saved.reviewer ?? '',
  };
}
