import type { Metadata } from 'next';
import { RoomsClient } from './RoomsClient';

export const metadata: Metadata = { title: 'rooms · aimVer' };

export default function RoomsPage() {
  return <RoomsClient />;
}
