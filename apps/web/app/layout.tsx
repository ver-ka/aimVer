import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sens Finder",
  description: "Measure the cm/360 your muscle memory is calibrated to.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
