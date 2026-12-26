import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Molecule — Atoms Demo",
  description: "Build apps by describing them. Dynamic lead and worker agents generate persistent web apps.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
