import type { Metadata } from "next";
import { Inter, Kantumruy_Pro, Moul, Koulen, Dangrek } from "next/font/google";
import "./globals.css";
import SessionWrapper from "@/components/SessionWrapper";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const kantumruyPro = Kantumruy_Pro({
  subsets: ["khmer", "latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-kantumruy",
  display: "swap",
});

const moul = Moul({
  subsets: ["khmer", "latin"],
  weight: ["400"],
  variable: "--font-moul",
  display: "swap",
});

const koulen = Koulen({
  subsets: ["khmer", "latin"],
  weight: ["400"],
  variable: "--font-koulen",
  display: "swap",
});

const dangrek = Dangrek({
  subsets: ["khmer", "latin"],
  weight: ["400"],
  variable: "--font-dangrek",
  display: "swap",
});

export const metadata: Metadata = {
  title: "YouTube Creator Studio — 4-Stage Production & Bulk Scheduler",
  description:
    "Download, cut clips with Clipper Pro Khmer, design Khmer thumbnails & titles, and auto-schedule uploads to YouTube.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="km"
      className={`${kantumruyPro.variable} ${moul.variable} ${koulen.variable} ${dangrek.variable} ${inter.variable}`}
    >
      <body className={kantumruyPro.className}>
        <SessionWrapper>{children}</SessionWrapper>
      </body>
    </html>
  );
}
