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
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("aa-theme");if(t==="light"||t==="dark"){document.documentElement.dataset.theme=t}}catch(e){}`,
          }}
        />
        {children}
      </body>
    </html>
  );
}
