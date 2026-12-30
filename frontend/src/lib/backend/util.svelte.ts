import { get } from '@profidev/pleiades/backend';

export const size_to_gib = (size: number) => size / 1024 / 1024 / 1024;

export const sendCliCode = async (code: string) =>
  await get(`http://localhost:16401?code=${code}`);

const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600e3],
  ['month', 30 * 24 * 3600e3],
  ['day', 24 * 3600e3],
  ['hour', 3600e3],
  ['minute', 60e3]
];
// No explicit locale: navigator is not available during SSR
const relativeFormat = new Intl.RelativeTimeFormat(undefined, {
  numeric: 'auto'
});

/** `date` relative to `now`, e.g. "in 3 days" or "5 minutes ago". */
export const relativeTime = (date: Date | string, now = Date.now()) => {
  const diff = new Date(date).getTime() - now;
  const [unit, ms] = units.find(([, size]) => Math.abs(diff) >= size) ?? [
    'second',
    1e3
  ];
  return relativeFormat.format(Math.round(diff / ms), unit);
};
