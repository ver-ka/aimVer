import type { ReactElement } from 'react';
import { COUNTRY_CODES, countryName } from '../../account/countries';

/** A country's flag (/flags/<code>.svg) at 20 x 15, its alt the code (`named`: the country's name); nothing without a known code. */
export function Flag({ code, named = false }: { code: string | null; named?: boolean }): ReactElement | null {
  if (code === null || !COUNTRY_CODES.includes(code)) return null;
  // A local static file at a fixed size: next/image adds nothing here.
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="flag" src={`/flags/${code}.svg`} alt={named ? countryName(code) : code} width={20} height={15} />;
}
