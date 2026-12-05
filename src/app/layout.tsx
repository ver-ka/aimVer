import type { Metadata } from 'next';
import './globals.css';
import './ui.css';
import { SESSION_HINT_SCRIPT } from '../account/sessionHint';
import { siteUrl } from '../server/site';
import { DisplayMarks } from './components/DisplayMarks';
import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { SyncMount } from './components/SyncMount';

export const metadata: Metadata = {
  // Share tags carry absolute URLs: the site's own origin (pre-flight B3: the e2e server sets URL to its port).
  metadataBase: new URL(siteUrl()),
  title: 'aimver',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The inline script marks <html data-session> before the first paint (sessionHint.ts); the
    // attribute is the browser's, so React keeps it.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SESSION_HINT_SCRIPT }} />
      </head>
      <body>
        <DisplayMarks />
        <Navbar />
        <SyncMount />
        {children}
        <Footer />
      </body>
    </html>
  );
}
