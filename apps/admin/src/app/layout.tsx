import "./globals.css";

export const metadata = {
  title: "Airsoft Americana - Painel Administrativo",
  description: "Painel administrativo da loja Airsoft Americana",
  icons: {
    icon: "/icon.png",
    apple: "/apple-icon.png",
  },
};

/**
 * Root layout mínimo: só html/body + tokens globais.
 *
 * A sidebar do painel NÃO mora aqui — ela vive em `(panel)/layout.tsx` e é
 * aplicada exclusivamente às rotas autenticadas. As telas de autenticação
 * (`(auth)`) renderizam sem navegação interna: o menu administrativo jamais
 * aparece antes do login.
 */
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <body className="bg-background text-foreground font-sans antialiased">
        <a
          href="#conteudo"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[9999] focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-[#111] focus:shadow-lg"
        >
          Pular para o conteúdo
        </a>
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("aa-theme");if(t==="light"||t==="dark"){document.documentElement.dataset.theme=t}}catch(e){}`,
          }}
        />
        <div id="conteudo" tabIndex={-1} className="outline-none">
          {children}
        </div>
      </body>
    </html>
  );
}
