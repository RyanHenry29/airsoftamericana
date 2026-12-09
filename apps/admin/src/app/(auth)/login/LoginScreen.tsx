import Image from "next/image";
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
    <main className="grid min-h-screen grid-cols-1 bg-black text-white lg:grid-cols-[1.05fr_1fr]">
      {/* Área institucional — identidade da loja, sem dados operacionais */}
      <section className="relative flex flex-col justify-between border-b border-[#111] p-7 sm:p-10 lg:border-b-0 lg:border-r lg:p-14">
        <div>
          <Image
            src="/logo.png"
            alt="Airsoft Americana"
            width={64}
            height={64}
            className="h-16 w-16 object-contain"
          />
          <p className="mt-8 font-mono text-xs uppercase tracking-[0.28em] text-[#8bcf16]">
            Painel Administrativo
          </p>
          <h1 className="mt-3 text-4xl font-black uppercase leading-none tracking-tight sm:text-5xl lg:text-6xl">
            Airsoft <span className="text-[#8bcf16]">Americana</span>
          </h1>
          <span className="mt-5 block h-px w-24 bg-[#8bcf16]" aria-hidden="true" />
          <p className="mt-5 max-w-md text-base leading-relaxed text-[#9aa09a]">
            Gestão de catálogo, estoque, pedidos, pagamentos e antifraude.
            Identidade tática, operação profissional.
          </p>
        </div>

        <div className="mt-10">
          <p className="font-mono text-[0.7rem] uppercase tracking-[0.2em] text-[#444]">
            www.airsoftamericana.com.br
          </p>
          <p className="mt-2 font-mono text-[0.7rem] uppercase tracking-[0.2em] text-[#333]">
            Uso interno · operadores autorizados
          </p>
        </div>
      </section>

      {/* Área de autenticação — formulário único, hierarquia direta */}
      <section className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm">
          <h2 className="text-2xl font-black uppercase tracking-tight text-white">
            Acesso ao Painel
          </h2>
          <p className="mb-7 mt-1 font-mono text-xs uppercase tracking-[0.18em] text-[#666]">
            Identifique-se para continuar
          </p>
          <AdminLoginForm />
        </div>
      </section>
    </main>
  );
}
