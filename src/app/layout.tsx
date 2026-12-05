import type { Metadata } from 'next';
import { Lexend_Deca } from 'next/font/google';
import './globals.css';
import './ui.css';
import { SESSION_HINT_SCRIPT } from '../account/sessionHint';
import { MODE_SCRIPT } from './mode';
import { siteUrl } from '../server/site';
import { DisplayMarks } from './components/DisplayMarks';
import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { SyncMount } from './components/SyncMount';

// The wordmark's face (the navbar's aimVer), self-hosted by next/font.
const wordmark = Lexend_Deca({ subsets: ['latin'], weight: '400', variable: '--font-wordmark' });

export const metadata: Metadata = {
  // Share tags carry absolute URLs: the site's own origin (pre-flight B3: the e2e server sets URL to its port).
  metadataBase: new URL(siteUrl()),
  title: 'aimver',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The inline script marks <html data-session> before the first paint (sessionHint.ts); the
    // attribute is the browser's, so React keeps it.
    <html lang="en" className={wordmark.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SESSION_HINT_SCRIPT }} />
        {/* Light or dark before the first paint (mode.ts), so the page never flashes the wrong palette. */}
        <script dangerouslySetInnerHTML={{ __html: MODE_SCRIPT }} />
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
