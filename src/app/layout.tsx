import type { Metadata } from 'next';
import './globals.css';
import './ui.css';
import { DisplayMarks } from './components/DisplayMarks';
import { Navbar } from './components/Navbar';
import { SyncMount } from './components/SyncMount';

export const metadata: Metadata = {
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
