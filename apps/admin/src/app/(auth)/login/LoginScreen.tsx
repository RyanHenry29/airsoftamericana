import Image from "next/image";
import { Boxes, CreditCard, ShoppingBag } from "lucide-react";
import { AdminLoginForm } from "./AdminLoginForm";

/**
 * Tela de autenticação independente do layout administrativo.
 *
 * Usada em `/` e `/login` (mesma composição, sem duplicação de regra). Não
 * renderiza sidebar, menu de gestão ou qualquer navegação interna — este
 * bloco só existe antes da sessão ser estabelecida.
 */
export function LoginScreen() {
  return (
    <main className="grid min-h-screen grid-cols-1 bg-background text-foreground lg:grid-cols-[1.05fr_1fr]">
      {/* Área institucional primeiro em todas as larguras: identidade da
          marca antes do formulário (no desktop, coluna esquerda). */}
      <section className="relative flex flex-col justify-between border-b border-border p-6 sm:p-10 lg:border-b-0 lg:border-r lg:p-14">
        <div>
          <Image
            src="/logo.png"
            alt="Airsoft Americana"
            width={64}
            height={64}
            className="h-12 w-12 object-contain lg:h-16 lg:w-16"
          />
          <p className="mt-4 font-mono text-xs uppercase tracking-[0.28em] text-primary lg:mt-8">
            Painel Administrativo
          </p>
          <h1 className="mt-3 text-4xl font-black uppercase leading-none tracking-tight sm:text-5xl lg:text-6xl">
            Airsoft <span className="text-primary">Americana</span>
          </h1>
          <span className="mt-4 block h-px w-24 bg-primary lg:mt-5" aria-hidden="true" />
          <p className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground lg:mt-5">
            Gestão de catálogo, estoque, pedidos, pagamentos e antifraude.
            Identidade tática, operação profissional.
          </p>

          <ul className="mt-10 hidden max-w-md list-none space-y-4 p-0 lg:block">
            <li className="flex items-center gap-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center border border-border bg-muted text-primary">
                <Boxes size={20} strokeWidth={2} aria-hidden />
              </span>
              <span>
                <span className="block text-sm font-bold text-foreground">Catálogo e estoque</span>
                <span className="block text-xs text-muted-foreground mt-0.5">Produtos, categorias e quanto tem de cada um</span>
              </span>
            </li>
            <li className="flex items-center gap-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center border border-border bg-muted text-primary">
                <ShoppingBag size={20} strokeWidth={2} aria-hidden />
              </span>
              <span>
                <span className="block text-sm font-bold text-foreground">Pedidos e expedição</span>
                <span className="block text-xs text-muted-foreground mt-0.5">Separar, enviar e acompanhar o rastreio</span>
              </span>
            </li>
            <li className="flex items-center gap-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center border border-border bg-muted text-primary">
                <CreditCard size={20} strokeWidth={2} aria-hidden />
              </span>
              <span>
                <span className="block text-sm font-bold text-foreground">Pagamentos</span>
                <span className="block text-xs text-muted-foreground mt-0.5">Recebimentos e problemas com pagamento</span>
              </span>
            </li>
          </ul>
        </div>

        <div className="mt-6 lg:mt-10">
          <p className="font-mono text-[0.7rem] uppercase tracking-[0.2em] text-muted-foreground">
            www.airsoftamericana.com.br
          </p>
          <p className="mt-2 font-mono text-[0.7rem] uppercase tracking-[0.2em] text-muted-foreground">
            Uso interno · operadores autorizados
          </p>
        </div>
      </section>

      {/* Área de autenticação — abaixo da identidade no celular/tablet e
          coluna direita no desktop (ordem natural do DOM). */}
      <section className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm">
          <h2 className="text-2xl font-black uppercase tracking-tight text-foreground">
            Acesso ao Painel
          </h2>
          <p className="mb-7 mt-1 font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground">
            Identifique-se para continuar
          </p>
          <AdminLoginForm />
        </div>
      </section>
    </main>
  );
}
