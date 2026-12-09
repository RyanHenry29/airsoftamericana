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
    <html lang="pt-BR">
      <body className="bg-[#000] text-white font-sans antialiased">{children}</body>
    </html>
  );
}
