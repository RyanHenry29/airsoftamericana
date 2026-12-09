/**
 * Layout das telas de autenticação (login, MFA, convite).
 *
 * Sem sidebar, sem navegação administrativa, sem shell do painel: a tela de
 * acesso é independente do layout interno. Qualquer elemento de gestão
 * (produtos, pedidos, estoque, clientes) é invariavelmente um vazamento de
 * pré-autenticação — por isso este layout não renderiza o AdminNav.
 */
export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
