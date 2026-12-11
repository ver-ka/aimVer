import type { ReactElement } from 'react';

// A supporter's custom banner: their own image (PublicProfile.banner, or OwnProfile.bannerUrl in the
// account's preview), cropped to fill its strip (object-fit: cover) and decorative (alt=""). Its URL is
// built from the project's origin and the player's id alone (storageBannerUrl), or is the fake's data:
// URL of the stored bytes. Styles: `.pf-banner` on the profile's head (under a scrim), `.ac-bn-art` in
// the account's banner picker.

export function Banner({ url, className, testId }: { url: string; className: string; testId?: string }): ReactElement {
  return (
    <div className={className} aria-hidden="true" data-testid={testId}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="" decoding="async" />
    </div>
  );
}
