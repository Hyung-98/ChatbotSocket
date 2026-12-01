import type { Metadata } from 'next';
import './globals.css';
import 'highlight.js/styles/github-dark-dimmed.css';
import 'katex/dist/katex.min.css';
import { Providers } from '@/components/Providers';

export const metadata: Metadata = {
  title: 'AI 챗봇',
  description: 'Gemini 기반 AI 개인 비서 챗봇',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('theme');if(t==='dark'||(!t&&matchMedia('(prefers-color-scheme:dark)').matches)){document.documentElement.classList.add('dark')}}catch(e){}})()`,
          }}
        />
      </head>
      <body className="antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
