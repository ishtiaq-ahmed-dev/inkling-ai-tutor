import type { Metadata, Viewport } from "next";
import { Kalam } from "next/font/google";
import "./globals.css";

const hand = Kalam({ weight: ["400", "700"], subsets: ["latin", "latin-ext"], variable: "--font-hand", display: "swap" });

export const metadata: Metadata = {
  title: "Margin",
  description: "A math tutor that lives in your notebook. Write, drop in your homework, and just ask out loud.",
  applicationName: "Margin",
  appleWebApp: { capable: true, title: "Margin", statusBarStyle: "default" },
  icons: { icon: "/icon.svg", apple: "/apple-touch-icon.png" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#fbfbf9",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={hand.variable}>
      <body>{children}</body>
    </html>
  );
}
