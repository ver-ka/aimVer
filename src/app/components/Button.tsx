import Link from 'next/link';
import type { ButtonHTMLAttributes, ComponentProps, ReactElement, ReactNode } from 'react';

export type ButtonKind = 'primary' | 'secondary';

const cls = (kind: ButtonKind, extra?: string) => ['btn', kind === 'primary' ? 'primary' : '', extra ?? ''].filter((c) => c !== '').join(' ');

/** A text button, its icon (if any) before the text. Secondary is outlined; primary is the page's one filled action. */
export function Button({ kind = 'secondary', icon, className, type = 'button', children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: ButtonKind; icon?: ReactNode }): ReactElement {
  return (
    <button {...rest} type={type} className={cls(kind, className)}>
      {icon}
      {children}
    </button>
  );
}

/** The same look on a link. */
export function ButtonLink({ kind = 'secondary', icon, className, children, ...rest }: ComponentProps<typeof Link> & { kind?: ButtonKind; icon?: ReactNode }): ReactElement {
  return (
    <Link {...rest} className={cls(kind, className)}>
      {icon}
      {children}
    </Link>
  );
}

/** An icon with no visible text (it takes a `ref`): the label is its accessible name and its tooltip (data-tip, not title). */
export function IconButton({ label, icon, className, type = 'button', ...rest }: ComponentProps<'button'> & { label: string; icon: ReactNode }): ReactElement {
  return (
    <button {...rest} type={type} className={className ? `btn-icon ${className}` : 'btn-icon'} aria-label={label} data-tip={label}>
      {icon}
    </button>
  );
}

export function IconLink({ label, icon, className, ...rest }: ComponentProps<typeof Link> & { label: string; icon: ReactNode }): ReactElement {
  return (
    <Link {...rest} className={className ? `btn-icon ${className}` : 'btn-icon'} aria-label={label} data-tip={label}>
      {icon}
    </Link>
  );
}
