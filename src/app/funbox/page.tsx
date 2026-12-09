import type { Metadata } from 'next';
import { FunboxClient } from './FunboxClient';

export const metadata: Metadata = { title: 'funbox · aimVer' };

export default function FunboxPage() {
  return <FunboxClient />;
}
