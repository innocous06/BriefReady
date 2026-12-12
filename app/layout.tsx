import type { Metadata } from "next";
import { DM_Sans, Fira_Code, Fraunces } from "next/font/google";
import { Providers } from "@/components/Providers";
import "./globals.css";

const dmSans = DM_Sans({
  subsets: ["latin"],
  variable: "--font-dm-sans",
  display: "swap",
});

const firaCode = Fira_Code({
  subsets: ["latin"],
  variable: "--font-fira-code",
  display: "swap",
});

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  display: "swap",
});

export const metadata: Metadata = {
  title: "BriefReady - Scope Redliner for Freelancers",
  description:
    "Turn unstructured client requests into grounded, editable project briefs, deliverables checklists, and prioritized client questions without presenting assumptions as facts.",
};

const THEME_INIT_SCRIPT = `(function(){try{var k='briefready_theme';var s=localStorage.getItem(k);if(s==='dark'){document.documentElement.classList.add('dark');}else{document.documentElement.classList.remove('dark');}}catch(e){}try{if(sessionStorage.getItem('briefready_intro_seen')==='1'||(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)){document.documentElement.setAttribute('data-intro-done','1');}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${dmSans.variable} ${firaCode.variable} ${fraunces.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="studio-grid-surface min-h-full flex flex-col text-foreground">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
