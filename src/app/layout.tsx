import type { Metadata, Viewport } from 'next';
import { Anek_Devanagari } from 'next/font/google';
import { I18nProvider } from '@/lib/i18n/provider';
import { ThemeProvider } from '@/lib/theme/provider';
import { ServiceWorker } from '@/components/ServiceWorker';
import './globals.css';

/**
 * Anek Devanagari, from Ek Type. Self-hosted by next/font at build time, so there is no CDN
 * request and no system fallback — which matters because fallback shaping is where collapsed
 * conjuncts and dropped matras come from.
 *
 * Anek *Latin* used to be loaded alongside it, chosen because the two were designed as one
 * superfamily. Latin is now Helvetica, so that webfont would be downloaded and never drawn;
 * it is dropped rather than shipped unused. Helvetica needs no loading — it is a system stack.
 */
const anekDeva = Anek_Devanagari({
  subsets: ['devanagari', 'latin'],
  variable: '--font-anek-deva',
  display: 'swap',
});

export const metadata: Metadata = {
  manifest: '/manifest.webmanifest',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'Bill' },
  icons: { icon: '/icon.svg', apple: '/icon.svg' },
  title: 'Bill — तपाईंका सबै बिल, एकै ठाउँमा',
  description:
    'Save cash bills, enroll them in the taxpayer prize programme, and never miss a claim deadline. An independent service, not affiliated with the Government of Nepal.',
};

export const viewport: Viewport = {
  // The starting value only; the theme provider keeps it in step with the resolved theme.
  themeColor: '#F7F7F5',
  width: 'device-width',
  initialScale: 1,
};

/**
 * Stamp the saved theme before the first paint.
 *
 * This has to be a blocking inline script rather than an effect. React cannot run early
 * enough: the document paints with the stylesheet's default palette first, so a user who
 * chose dark would get a white flash on every single navigation — the most visible possible
 * bug in a theme switcher, and the reason this pattern exists.
 *
 * It reads the same key and accepts the same values as `lib/theme/store.ts`, and stays
 * deliberately tiny because it is on the critical path. `system` writes nothing, which is
 * what hands control to `prefers-color-scheme`.
 */
const THEME_SCRIPT = `try{var t=localStorage.getItem('bill.theme');if(t==='dark'||t==='light')document.documentElement.setAttribute('data-theme',t)}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // Nepali is the default. The provider swaps `lang` on the client, and the CSS
  // selects type metrics off it.
  return (
    /*
      `suppressHydrationWarning` is required here, not decorative.
      The theme script below deliberately mutates `data-theme` on this element before React
      hydrates, so the server HTML (no attribute) and the live DOM (an attribute) disagree by
      design. Without this React reports an attribute mismatch on every load — which is a real
      error in the overlay and trains everyone to ignore the overlay. It is scoped to this
      element's attributes and does not hide mismatches anywhere else.
    */
    <html
      lang="ne"
      suppressHydrationWarning
      className={anekDeva.variable}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh antialiased">
        <ThemeProvider>
          <I18nProvider>
            {children}
            <ServiceWorker />
          </I18nProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
