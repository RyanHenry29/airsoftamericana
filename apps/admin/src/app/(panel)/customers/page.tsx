"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";

type Customer = { id: string; name: string; email: string; cpf?: string | null; phone?: string | null; createdAt?: string };

/**
 * Defesa em profundidade na renderização: a API já devolve CPF/telefone
 * mascarados; se um valor completo chegar aqui, a lista nunca o exibe.
 * (Espelho de maskCpf/maskPhone de @airsoft/shared.)
 */
function maskCpf(cpf: string | null | undefined): string {
  if (!cpf) return "—";
  if (cpf.includes("*")) return cpf;
  const digits = cpf.replace(/\D/g, "");
  return digits.length === 11 ? `***.***.***-${digits.slice(-2)}` : "CPF inválido";
}

function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "—";
  if (phone.includes("*")) return phone;
  const formatted = phone.startsWith("+55") ? phone : `+55 ${phone}`;
  const m = formatted.match(/^\+55 \((\d{2})\) (\d{4,5})-(\d{4})$/);
  if (!m) return "***";
  const [, ddd, head, tail] = m;
  return `+55 (${ddd}) ${head!.length === 5 ? head!.slice(0, 1) : ""}****-${tail}`;
}

function maskEmail(email: string | null | undefined): string {
  if (!email) return "—";
  if (email.includes("*")) return email;
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  const visible = local.slice(0, Math.min(2, local.length));
  const maskedLocal = `${visible}${"*".repeat(Math.max(2, local.length - visible.length))}`;
  const dot = domain.lastIndexOf(".");
  if (dot <= 0) return `${maskedLocal}@***`;
  const domainName = domain.slice(0, dot);
  const tld = domain.slice(dot);
  const domainVisible = domainName.slice(0, Math.min(1, domainName.length));
  const maskedDomain = `${domainVisible}${"*".repeat(Math.max(2, domainName.length - domainVisible.length))}`;
  return `${maskedLocal}@${maskedDomain}${tld}`;
}

export default function CustomersPage() {
  const [items, setItems] = useState<Customer[]>([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<unknown>(null);
  const [error, setError] = useState("");
  useGateRedirect(failure);

  async function load(term = "") {
    setLoading(true);
    setError("");
    try {
      const path = term.trim()
        ? `/api/admin/customers?q=${encodeURIComponent(term.trim())}`
        : "/api/admin/customers";
      const json = await adminJson<{ items?: Customer[] }>(path);
      setItems(json.items ?? []);
      setFailure(null);
    } catch (e) {
      setFailure(e);
      setError(messageOf(e, "Falha ao carregar clientes."));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  if (loading) {
    return (
      <main className="px-6 pb-24">
        <div className="grid grid-cols-1 gap-4">
          <div className="h-24 bg-[#0a0a0a] border border-[#111]" />
          <div className="h-24 bg-[#0a0a0a] border border-[#111]" />
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <main className="px-6 py-24 text-center">
        <div className="font-mono font-black text-6xl uppercase tracking-tighter text-destructive mb-6">
          ERR
        </div>
        <h1 className="font-display font-black text-4xl md:text-5xl uppercase leading-none tracking-tighter text-white mb-6">
          Erro ao carregar
        </h1>
        <p className="text-muted-foreground font-mono text-xs mb-10 max-w-md mx-auto">{error}</p>
      </main>
    );
  }

  return (
    <main className="px-6 pb-24">
      <div className="admin-section-head">
        <div>
          <span className="admin-section-head__kicker">Operação</span>
          <h1 className="admin-section-head__title">Clientes</h1>
          <p className="admin-section-head__subtitle">Base de clientes da loja · {items.length} encontrado(s)</p>
        </div>
        <Link href="/customers/new" className="btn-primary px-8 py-3">
          NOVO CLIENTE
        </Link>
      </div>

      <form
        className="mb-10 flex gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          load(q);
        }}
      >
        <input
          className="input flex-1"
          placeholder="Buscar por nome ou e-mail..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="Buscar clientes"
        />
        <button type="submit" className="btn-secondary px-6 py-3">
          Buscar
        </button>
      </form>

      {items.length === 0 ? (
        <div className="admin-empty">
          <div className="admin-empty__num">0</div>
          <h2 className="admin-empty__title">Nenhum cliente ainda</h2>
          <p className="admin-empty__text">Clientes aparecem aqui quando se cadastram na loja ou quando você cadastra manualmente.</p>
          <Link href="/customers/new" className="btn-primary px-8 py-3">CADASTRAR CLIENTE</Link>
        </div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Nome</th>
                <th>E-mail</th>
                <th>CPF</th>
                <th>Telefone</th>
                <th>Cadastro</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} className="group">
                  <td className="font-mono text-sm font-bold text-white">{c.name}</td>
                  <td className="font-mono text-sm text-muted-foreground">{maskEmail(c.email)}</td>
                  <td className="font-mono text-sm text-muted-foreground">{maskCpf(c.cpf)}</td>
                  <td className="font-mono text-sm text-muted-foreground">{maskPhone(c.phone)}</td>
                  <td className="font-mono text-sm text-muted-foreground">
                    {c.createdAt ? new Date(c.createdAt).toLocaleDateString("pt-BR") : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
