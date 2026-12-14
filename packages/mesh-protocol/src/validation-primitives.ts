import type { MeshProtocolErrorCode } from './contracts.js';

export const maximumAcceptanceWindowMs = 15 * 60 * 1_000;
export const maximumLeaseDurationMs = 24 * 60 * 60 * 1_000;

const rfc3339Pattern =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;

export class ValidationFailure extends Error {
  constructor(
    readonly code: MeshProtocolErrorCode,
    readonly path: string
  ) {
    super(code);
  }
}

export function fail(code: MeshProtocolErrorCode, path: string): never {
  throw new ValidationFailure(code, path);
}

export function parseRfc3339(input: string, path: string): bigint {
  const match = rfc3339Pattern.exec(input);
  if (!match) return fail('invalid_timestamp', path);
  const [
    ,
    yearText,
    monthText,
    dayText,
    hourText,
    minuteText,
    secondText,
    fractionText = '',
    zone,
    offsetSign,
    offsetHourText,
    offsetMinuteText
  ] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  if (
    year < 1970 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return fail('invalid_timestamp', path);
  }
  let offsetMinutes = 0;
  if (zone !== 'Z') {
    const offsetHours = Number(offsetHourText);
    const offsetMinute = Number(offsetMinuteText);
    if (offsetHours > 23 || offsetMinute > 59) {
      return fail('invalid_timestamp', path);
    }
    offsetMinutes =
      (offsetHours * 60 + offsetMinute) * (offsetSign === '+' ? 1 : -1);
  }
  const milliseconds =
    Date.UTC(year, month - 1, day, hour, minute, second) -
    offsetMinutes * 60_000;
  const fractionNanoseconds = BigInt(fractionText.padEnd(9, '0'));
  return BigInt(milliseconds) * 1_000_000n + fractionNanoseconds;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}
