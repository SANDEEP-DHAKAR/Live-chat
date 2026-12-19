import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Kavach — Safe Live Chat",
  description:
    "Instagram-style safe live messenger with private chat links, message requests, vanish mode, safe lounge, and 1-on-1 match.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased bg-black text-neutral-100 selection:bg-[#0095f6]/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
