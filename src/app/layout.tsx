import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Milo — Atoms Demo",
  description: "Describe an app and Milo builds it with dynamic worker agents, real Postgres data and versions.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
