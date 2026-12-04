import type { Metadata } from 'next';
import './globals.css';
import './ui.css';
import { siteUrl } from '../server/site';
import { DisplayMarks } from './components/DisplayMarks';
import { Navbar } from './components/Navbar';
import { SyncMount } from './components/SyncMount';

export const metadata: Metadata = {
  // Share tags carry absolute URLs: the site's own origin (pre-flight B3: the e2e server sets URL to its port).
  metadataBase: new URL(siteUrl()),
  title: 'aimver',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <DisplayMarks />
        <Navbar />
        <SyncMount />
        {children}
      </body>
    </html>
  );
}
