import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Notepass",
  description: "Self-hosted internal IT documentation & credential vault",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="bg-slate-950 text-slate-100 antialiased">{children}</body>
    </html>
  );
}
