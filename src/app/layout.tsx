import type { Metadata } from 'next';
import { JetBrains_Mono } from 'next/font/google';
import localFont from 'next/font/local';
import './globals.css';
import './ui.css';
import { SESSION_HINT_SCRIPT } from '../account/sessionHint';
import { MODE_SCRIPT } from './mode';
import { siteUrl } from '../server/site';
import { DisplayMarks } from './components/DisplayMarks';
import { Footer } from './components/Footer';
import { Navbar } from './components/Navbar';
import { SyncMount } from './components/SyncMount';

// The wordmark's face (the navbar's aimVer), self-hosted by next/font: Lexend Deca 400 (SIL OFL 1.1, its
// notice and license kept in the file), cut to the wordmark's letters a, i, m, V, e and r (1.3 KB, not 14).
const wordmark = localFont({ src: './fonts/lexend-deca-wordmark.woff2', weight: '400', variable: '--font-wordmark' });

// The page's face: JetBrains Mono (SIL OFL 1.1) 400/500/600, latin, fetched at build and self-hosted by next/font; globals.css falls back to the system monospaces.
const ui = JetBrains_Mono({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-ui', adjustFontFallback: false });

export const metadata: Metadata = {
  // Share tags carry absolute URLs: the site's own origin (pre-flight B3: the e2e server sets URL to its port).
  metadataBase: new URL(siteUrl()),
  title: 'aimVer',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The inline script marks <html data-session> before the first paint (sessionHint.ts); the
    // attribute is the browser's, so React keeps it.
    <html lang="en" className={`${wordmark.variable} ${ui.variable}`} suppressHydrationWarning>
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
