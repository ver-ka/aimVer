'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { loadBackend } from '../../account/client';
import { COUNTRY_CODES, countryName } from '../../account/countries';
import { handleChangeAllowedAt } from '../../account/handle';
import { easternDay } from '../../time/eastern';
import { BIO_MAX, type OwnProfile } from '../../account/profile';
import { isActive } from '../../account/supporter';
import { PLATFORMS } from '../../account/socials';
import { emitLocal } from '../../sync/hooks';
import { PLATFORM_LABEL } from '../copy';
import { SocialGlyph } from '../u/parts/icons';
import { DeleteIcon, SignOutIcon } from '../components/icons';
import { Button } from '../components/Button';
import { refreshAccount, signOut } from '../components/useAccount';
import { AvatarPicker } from './AvatarPicker';
import { BadgePicker } from './BadgePicker';
import { BannerPicker } from './BannerPicker';
import { NameColourPicker } from './NameColourPicker';
import { ERROR_TEXT, exportFileName, formOf, patchOf, type EditorField, type EditorForm } from './logic';
import { DASH } from '../components/dash';

type FieldError = { field: EditorField; error: 'invalid' | 'taken' | 'cooldown' };
type CallError = 'offline' | 'failed';

/** Capital letters become small ones as they are typed, as in the claim. */
const lower = (v: string) => v.replace(/[A-Z]/g, (c) => c.toLowerCase());
/** The first BIO_MAX code points: the bio stops there, an emoji counting once. */
const capBio = (v: string) => Array.from(v).slice(0, BIO_MAX).join('');
const codePoints = (v: string) => Array.from(v).length;

let countries: readonly (readonly [string, string])[] | null = null;
/** The countries by name. */
function countryOptions(): readonly (readonly [string, string])[] {
  countries ??= COUNTRY_CODES.map((c) => [c, countryName(c)] as const).sort((a, b) => a[1].localeCompare(b[1]));
  return countries;
}

/** The signed-in account: the profile's fields and save, then export, delete and sign out. */
export function Editor({ profile }: { profile: OwnProfile }) {
  // Whether `delete` is waiting for `confirm`; here so that any edit of the form disarms it.
  const [armed, setArmed] = useState(false);
  return (
    <>
      <ProfileForm profile={profile} onEdit={() => setArmed(false)} />
      <Actions profile={profile} armed={armed} setArmed={setArmed} />
    </>
  );
}

function ProfileForm({ profile, onEdit }: { profile: OwnProfile; onEdit: () => void }) {
  const [form, setForm] = useState<EditorForm>(() => formOf(profile));
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [saveError, setSaveError] = useState<'invalid' | CallError | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  // When the page opened: the handle stays locked until its cooldown ends, read again on the next visit.
  const [openedAt] = useState(() => Date.now());
  // Whether the player is a supporter (the name colour's presets open), as of the profile read.
  const active = isActive(profile.supporterUntil, new Date(openedAt));
  const id = useId();

  const allowedAt = handleChangeAllowedAt(profile.handleChangedAt);
  const locked = openedAt < allowedAt;
  const check = patchOf(form, profile);
  const dirty = !check.ok || Object.keys(check.patch).length > 0;

  function edit(next: Partial<EditorForm>): void {
    setForm((f) => ({ ...f, ...next }));
    setFieldError(null);
    setSaveError(null);
    setSaved(false);
    onEdit();
  }

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (busy) return;
    if (!check.ok) {
      setFieldError({ field: check.field, error: 'invalid' });
      return;
    }
    if (Object.keys(check.patch).length === 0) return;
    setBusy(true);
    setFieldError(null);
    setSaveError(null);
    try {
      const b = await loadBackend();
      const res = b === null ? ({ ok: false, error: 'offline' } as const) : await b.updateProfile(check.patch);
      if (res.ok) {
        // The navbar and this page read the new profile; the form shows it as stored.
        await refreshAccount();
        setForm(formOf(res.data));
        setSaved(true);
      } else if (res.error === 'taken' || res.error === 'cooldown') {
        setFieldError({ field: 'handle', error: res.error });
      } else {
        setSaveError(res.error);
      }
    } catch {
      setSaveError('failed');
    } finally {
      setBusy(false);
    }
  }

  /** The error beside a field, if it is this field's. */
  const errorOf = (field: EditorField) => (fieldError?.field === field ? fieldError.error : null);
  const errId = (field: EditorField) => `${id}-${field}-err`;
  const untilId = `${id}-handle-until`;
  const inputProps = (field: EditorField) => {
    const err = errorOf(field);
    // The locked handle is described by the date it opens again.
    const plain = field === 'handle' && locked ? untilId : undefined;
    return {
      id: `${id}-${field}`,
      'aria-invalid': err !== null,
      'aria-describedby': err === null ? plain : errId(field),
    };
  };
  const err = (field: EditorField): ReactNode => {
    const e = errorOf(field);
    return e === null ? null : (
      <span className="ac-err" id={errId(field)} role="alert" data-testid={`${field}-error`}>
        {ERROR_TEXT[e]}
      </span>
    );
  };
  // What the player types is their own text: marked, so the copy rule leaves it be.
  const text = { type: 'text', className: 'ac-input', autoComplete: 'off', autoCapitalize: 'none', spellCheck: false, 'data-player': '' } as const;

  return (
    <form className="panel ac-form" onSubmit={(e) => void save(e)} noValidate>
      <Row label="handle" htmlFor={`${id}-handle`} aux={err('handle') ?? (locked && <span className="ac-dim" id={untilId} data-testid="handle-until">locked until <span className="ac-fig">{easternDay(allowedAt)}</span></span>)}>
        <input {...text} {...inputProps('handle')} value={form.handle} maxLength={16} disabled={locked} onChange={(e) => edit({ handle: lower(e.target.value) })} />
      </Row>
      <Row
        label="bio"
        htmlFor={`${id}-bio`}
        aux={
          err('bio') ?? (
            <span className="ac-count" data-testid="bio-count">
              {codePoints(form.bio)} / {BIO_MAX}
            </span>
          )
        }
      >
        <input {...text} {...inputProps('bio')} value={form.bio} onChange={(e) => edit({ bio: capBio(e.target.value) })} />
      </Row>
      <Row
        label="country"
        htmlFor={`${id}-country`}
        aux={
          err('country') ??
          (form.country !== '' && COUNTRY_CODES.includes(form.country) && (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="ac-flag" src={`/flags/${form.country}.svg`} alt="" width={20} height={15} />
          ))
        }
      >
        <select className="ac-input" {...inputProps('country')} value={form.country} onChange={(e) => edit({ country: e.target.value })}>
          <option value="">{DASH}</option>
          {form.country !== '' && !COUNTRY_CODES.includes(form.country) && <option value={form.country}>{form.country}</option>}
          {countryOptions().map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </Row>

      <fieldset className="ac-set">
        <legend className="dhead">socials</legend>
        {PLATFORMS.map((p) => (
          <Row key={p} label={PLATFORM_LABEL[p]} glyph={<SocialGlyph platform={p} />} htmlFor={`${id}-${p}`} aux={err(p)}>
            <input {...text} {...inputProps(p)} value={form.socials[p]} onChange={(e) => edit({ socials: { ...form.socials, [p]: e.target.value } })} />
          </Row>
        ))}
      </fieldset>

      <fieldset className="ac-set">
        <legend className="dhead">show on profile</legend>
        <Row label="setup">
          <OnOff label="setup" value={form.showSetup} onPick={(v) => edit({ showSetup: v })} />
        </Row>
      </fieldset>

      <AvatarPicker handle={profile.handle} url={profile.avatarUrl} custom={profile.avatarCustom} hidden={profile.avatarHidden} />

      <BannerPicker url={profile.bannerUrl} set={profile.bannerSet} hidden={profile.bannerHidden} active={active} />

      <BadgePicker handle={profile.handle} value={form.badge} onPick={(v) => edit({ badge: v })} />

      <NameColourPicker value={form.nameColour} active={active} onPick={(v) => edit({ nameColour: v })} />

      <div className="ac-save">
        <Button type="submit" kind="primary" disabled={busy || !dirty}>
          {saveError === 'offline' || saveError === 'failed' ? 'retry' : 'save'}
        </Button>
        {saveError !== null ? (
          <span className="ac-err" role="alert" data-testid="save-error">
            {ERROR_TEXT[saveError]}
          </span>
        ) : (
          saved && (
            <span className="ac-dim" role="status" data-testid="saved">
              saved
            </span>
          )
        )}
      </div>
    </form>
  );
}

/** A label (after its glyph, if any) over its control, with a slot beside it for a count, a date or an error. */
function Row({ label, glyph, htmlFor, aux, children }: { label: string; glyph?: ReactNode; htmlFor?: string; aux?: ReactNode; children: ReactNode }) {
  return (
    <div className="ac-f">
      {htmlFor === undefined ? (
        <span className="ac-l">{label}</span>
      ) : (
        <label className="ac-l" htmlFor={htmlFor}>
          {glyph}
          {label}
        </label>
      )}
      <div className="ac-c">{children}</div>
      <div className="ac-a">{aux}</div>
    </div>
  );
}

function OnOff({ label, value, onPick }: { label: string; value: boolean; onPick: (v: boolean) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {([true, false] as const).map((v) => (
        <button key={String(v)} type="button" aria-pressed={v === value} onClick={() => onPick(v)}>
          {v ? 'on' : 'off'}
        </button>
      ))}
    </div>
  );
}

/** How long `confirm` stays disabled after `delete` is pressed, so a double click cannot delete. */
const ARM_MS = 400;

/**
 * Export, delete and sign out. Local data stays on each. `delete` asks first: in its place `cancel`,
 * then `confirm` (disabled for ARM_MS). It disarms on Escape, when focus or a press leaves the group,
 * after a failed delete, and on any edit of the form (`armed` lives in Editor for that).
 */
function Actions({ profile, armed, setArmed }: { profile: OwnProfile; armed: boolean; setArmed: (v: boolean) => void }) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<CallError | null>(null);
  const [ready, setReady] = useState(false);
  /** `delete`'s width when it was pressed: `cancel`'s space takes at least that, so it covers where `delete` was. */
  const [armWidth, setArmWidth] = useState<number | undefined>(undefined);
  // Once deleteAccount answers ok this stays true: the account is gone, whatever signing out does.
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<CallError | null>(null);
  const groupRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  /** Focus goes back to `delete` on the next disarm (cancel, Escape, a failed delete), not on a form edit. */
  const refocus = useRef(false);
  /** A press inside the group is under way: a browser that does not focus buttons on click blurs `cancel` first. */
  const pressing = useRef(false);

  useEffect(() => {
    if (!armed) {
      if (refocus.current) deleteRef.current?.focus();
      refocus.current = false;
      return;
    }
    // Armed: focus on `cancel` (the safe choice); `confirm` opens after ARM_MS; a press elsewhere disarms.
    cancelRef.current?.focus();
    const timer = setTimeout(() => setReady(true), ARM_MS);
    const down = (e: PointerEvent) => {
      if (!groupRef.current?.contains(e.target as Node)) setArmed(false);
    };
    // A press that started in the group and ends outside it.
    const up = () => {
      pressing.current = false;
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('pointerup', up);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointerup', up);
      pressing.current = false;
    };
  }, [armed, setArmed]);

  function arm(): void {
    setArmWidth(deleteRef.current?.offsetWidth);
    setReady(false);
    setDeleteError(null);
    setArmed(true);
  }

  function disarm(): void {
    refocus.current = true;
    setArmed(false);
  }

  async function download(): Promise<void> {
    setExporting(true);
    setExportError(null);
    try {
      const b = await loadBackend();
      const res = b === null ? ({ ok: false, error: 'offline' } as const) : await b.exportAll();
      if (!res.ok) {
        setExportError(res.error);
        return;
      }
      const url = URL.createObjectURL(new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = exportFileName(profile.handle, new Date());
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      setExportError('failed');
    } finally {
      setExporting(false);
    }
  }

  async function remove(): Promise<void> {
    setDeleting(true);
    setDeleteError(null);
    let error: CallError | null;
    try {
      const b = await loadBackend();
      const res = b === null ? ({ ok: false, error: 'offline' } as const) : await b.deleteAccount();
      error = res.ok ? null : res.error;
    } catch {
      error = 'failed';
    }
    if (error !== null) {
      setDeleteError(error);
      setDeleting(false);
      disarm();
      return;
    }
    // Deleted. The sync engine drops this account's queue; then signed out (if the backend has not
    // already), and this page goes. Nothing after this point can bring the buttons back.
    emitLocal({ kind: 'account-deleted', userId: profile.id });
    try {
      await signOut();
    } catch {
      // signOut never rejects; and the account is gone either way.
    }
  }

  return (
    <div className="ac-acts">
      <div className="ac-act">
        <Button disabled={exporting || deleting} onClick={() => void download()}>
          export data
        </Button>
        {exportError !== null && (
          <span className="ac-err" role="alert" data-testid="export-error">
            {ERROR_TEXT[exportError]}
          </span>
        )}
      </div>
      <div
        className="ac-act"
        role="group"
        aria-label="delete account"
        ref={groupRef}
        onPointerDown={() => {
          pressing.current = true;
        }}
        onPointerUp={() => {
          pressing.current = false;
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && armed && !deleting) {
            e.preventDefault();
            disarm();
          }
        }}
        onBlur={(e) => {
          if (!armed || deleting || pressing.current) return;
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setArmed(false);
        }}
      >
        {armed ? (
          <>
            {/* `cancel` takes the place of `delete`, so a second click of a double click lands on it. */}
            {/* The space `delete` took cancels too (the second click of a double click lands there), with `cancel` at its end, beside the confirm. */}
            <span className="ac-arm" style={{ minWidth: armWidth }} onClick={deleting ? undefined : disarm}>
              <Button ref={cancelRef} disabled={deleting}>
                cancel
              </Button>
            </span>
            <Button className="ac-danger on" icon={<DeleteIcon size={14} />} disabled={deleting || !ready} onClick={() => void remove()}>
              delete forever
            </Button>
          </>
        ) : (
          <Button className="ac-danger" ref={deleteRef} icon={<DeleteIcon size={14} />} disabled={deleting} onClick={arm}>
            delete account
          </Button>
        )}
        {deleteError !== null && (
          <span className="ac-err" role="alert" data-testid="delete-error">
            {ERROR_TEXT[deleteError]}
          </span>
        )}
      </div>
      <Button className="ac-end" icon={<SignOutIcon size={14} />} disabled={deleting} onClick={() => void signOut()}>
        sign out
      </Button>
    </div>
  );
}
