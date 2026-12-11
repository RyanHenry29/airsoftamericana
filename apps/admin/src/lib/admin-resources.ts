// language: TS, file: apps/admin/src/lib/admin-resources.ts, target: Next.js admin
// Registro único de recursos do painel (padrão collection/resource do Payload/Refine):
// a navegação e qualquer tela nova leem daqui — label, rota e ícone num lugar só.
import {
  Bell,
  Boxes,
  ChartColumn,
  CreditCard,
  FolderTree,
  Home,
  Images,
  LayoutTemplate,
  MessageCircleQuestionMark,
  Package,
  PackagePlus,
  ScrollText,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store,
  Tags,
  TicketPercent,
  TriangleAlert,
  Users,
  type LucideIcon,
} from "lucide-react";

export type AdminNavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  auditOnly?: boolean;
};

export type AdminNavGroup = {
  label?: string;
  items: AdminNavItem[];
};

/**
 * Menu organizado pela tarefa do dia a dia de quem opera a loja — palavra
 * simples, letra normal, agrupado pelo que se faz junto. Rotas técnicas
 * antigas (importar CSV, assistente de IA) saíram do menu: são botões dentro
 * de Produtos, onde o trabalho acontece.
 */
export const ADMIN_GROUPS: AdminNavGroup[] = [
  {
    items: [
      { href: "/dashboard", label: "Início", icon: Home, exact: true },
      { href: "/notifications", label: "Notificações", icon: Bell },
    ],
  },
  {
    items: [
      { href: "/orders", label: "Pedidos", icon: ShoppingBag },
    ],
  },
  {
    label: "Produtos",
    items: [
      { href: "/products", label: "Lista de produtos", icon: Package, exact: true },
      { href: "/products/new", label: "Cadastrar produto", icon: PackagePlus },
      { href: "/inventory", label: "Estoque", icon: Boxes },
      { href: "/categories", label: "Categorias", icon: FolderTree },
      { href: "/brands", label: "Marcas", icon: Tags },
    ],
  },
  {
    label: "Vendas e promoções",
    items: [
      { href: "/cupons", label: "Cupons de desconto", icon: TicketPercent },
      { href: "/reviews", label: "Avaliações", icon: Star },
      { href: "/questions", label: "Perguntas", icon: MessageCircleQuestionMark },
      { href: "/reports", label: "Relatórios", icon: ChartColumn },
    ],
  },
  {
    label: "Aparência da loja",
    items: [
      { href: "/banners", label: "Banners da home", icon: Images },
      { href: "/homepage-sections", label: "Destaques da home", icon: LayoutTemplate },
    ],
  },
  {
    items: [{ href: "/customers", label: "Clientes", icon: Users }],
  },
  {
    label: "Financeiro",
    items: [
      { href: "/gateways", label: "Recebimentos", icon: CreditCard },
      { href: "/chargebacks", label: "Contestações", icon: TriangleAlert },
    ],
  },
  {
    label: "Configurações",
    items: [
      { href: "/settings", label: "Dados da loja", icon: Store },
      { href: "/users", label: "Usuários", icon: Users },
      { href: "/fraud", label: "Segurança", icon: ShieldCheck },
      { href: "/auditoria", label: "O que mudou e por quê", icon: ScrollText, auditOnly: true },
    ],
  },
];

/** Sub-passos de Pedidos exibidos sob o item (filtro rápido por status). */
export const ORDER_STEPS: Array<{ status: string; label: string }> = [
  { status: "aguardando_pagamento", label: "Novos" },
  { status: "pagamento_aprovado", label: "Pagos" },
  { status: "separacao", label: "Em separação" },
  { status: "enviado", label: "Enviados" },
  { status: "entregue", label: "Entregues" },
  { status: "cancelado", label: "Cancelados" },
];

/** Papéis com leitura de auditoria na matriz da API (módulo audit:read). */
export const AUDIT_ROLES = new Set(["superadmin", "gerente", "financeiro", "somente-leitura"]);
