import type { ReactElement } from 'react';
import { COUNTRY_CODES, countryName } from '../../account/countries';

/** A country's flag (/flags/<code>.svg) at 20 x 15, its alt the country's name; nothing without a known code. Loaded lazily, as avatars are. */
export function Flag({ code }: { code: string | null }): ReactElement | null {
  if (code === null || !COUNTRY_CODES.includes(code)) return null;
  // A local static file at a fixed size: next/image adds nothing here.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="flag" src={`/flags/${code}.svg`} alt={countryName(code)} width={20} height={15} loading="lazy" decoding="async" />;
}
