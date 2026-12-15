import type { Metadata, Viewport } from "next";
import { InstallProvider } from "@/components/fleet/install";
import "./globals.css";
export const viewport: Viewport = {
  themeColor: "#101014",
  viewportFit: "cover",
};
export const metadata: Metadata = {
  title: "Serverspace · Rete locale",
  description: "Risorse, container e servizi della rete locale.",
  appleWebApp: {
    capable: true,
    title: "Serverspace",
    statusBarStyle: "black-translucent",
  },
  robots: { index: false, follow: false },
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="it" className="dark h-full antialiased">
      <body className="min-h-full">
        <InstallProvider>{children}</InstallProvider>
      </body>
    </html>
  );
}
