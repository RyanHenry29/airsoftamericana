import { z } from "zod";
import {
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  CHARGEBACK_STATUSES,
  RISK_LEVELS,
} from "./domain.js";

// ------------------------------------------------------------- Auth
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email("E-mail inválido — confere o formato")
  .max(254, "E-mail longo demais");
/** Senha de criação/redefinição: 8–128 com letra e número (sem exigir maiúscula/símbolo). */
export const passwordSchema = z
  .string()
  .min(8, "Mínimo de 8 caracteres")
  .max(128, "Máximo de 128 caracteres")
  .regex(/[A-Za-z]/, "A senha precisa ter pelo menos 1 letra")
  .regex(/\d/, "A senha precisa ter pelo menos 1 número");

/** Dígitos verificadores do CPF (11 dígitos); sequências repetidas são recusadas à parte. */
function isValidCpfDigits(digits: string): boolean {
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;
  const checkDigit = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(digits[i]) * (length + 1 - i);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return checkDigit(9) === Number(digits[9]) && checkDigit(10) === Number(digits[10]);
}

/** CPF do cliente: tamanho primeiro (11 dígitos), verificadores depois. */
const cpfSchema = z
  .string()
  .regex(/^\d{11}$/, "CPF deve conter 11 dígitos")
  .refine(isValidCpfDigits, "CPF inválido — confira os dígitos");

/** No login basta a senha existir — a política de senha vale na criação. */
export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Digite a senha"),
  /** "Manter conectado": false vira cookie de sessão (some ao fechar o navegador). */
  remember: z.boolean().optional(),
});

export const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Coloque seu nome completo")
    .max(120, "Nome longo demais")
    .transform((v) => v.replace(/\s+/g, " "))
    .refine((v) => v.split(" ").filter(Boolean).length >= 2, "Digite nome e sobrenome"),
  email: emailSchema,
  password: passwordSchema,
  cpf: cpfSchema.optional().or(z.literal("")),
  phone: z.string().trim().max(20, "Telefone longo demais").optional(),
});

/** Edição dos próprios dados na conta (PUT /api/auth/me). */
export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, "Coloque seu nome completo").max(120, "Nome longo demais"),
  cpf: cpfSchema.optional().or(z.literal("")),
  phone: z.string().trim().max(20, "Telefone longo demais").optional().or(z.literal("")),
});

// ------------------------------------------------------------- Endereço
export const addressSchema = z.object({
  recipient: z.string().trim().min(2).max(120),
  zip: z.string().regex(/^\d{8}$/, "CEP deve conter 8 dígitos"),
  street: z.string().trim().min(3).max(160),
  number: z.string().trim().min(1).max(20),
  complement: z.string().trim().max(120).optional().or(z.literal("")),
  neighborhood: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().length(2, "Use a sigla UF"),
  country: z.string().trim().length(2).default("BR"),
});

/** Endereço salvo na conta do cliente (CRUD /api/customer/addresses). */
export const savedAddressSchema = addressSchema.extend({
  isDefault: z.boolean().optional(),
});

// ------------------------------------------------------------- Carrinho / Checkout
export const cartItemSchema = z.object({
  variantId: z.string().min(1),
  quantity: z.number().int().min(1).max(999),
});

export const couponSchema = z.object({
  code: z.string().trim().min(3).max(40).toUpperCase(),
});

/**
 * O checkout envia apenas *intenções*. Preço, desconto, frete e total
 * são SEMPRE recalculados no servidor.
 */
export const checkoutSchema = z.object({
  items: z.array(cartItemSchema).min(1).max(100),
  address: addressSchema,
  paymentMethod: z.enum(PAYMENT_METHODS),
  /**
   * Parcelas escolhidas no cartão (intenção do cliente). Limite genérico aqui;
   * o teto e a parcela mínima das Configurações são validados no servidor
   * (PRE-03 em services/checkout.ts). Omitido = 1x à vista.
   */
  installments: z
    .number()
    .int("Número de parcelas inválido (entre 1 e 24)")
    .min(1, "Número de parcelas inválido (entre 1 e 24)")
    .max(24, "Número de parcelas inválido (entre 1 e 24)")
    .optional(),
  /** Serviço de frete escolhido pelo cliente (PAC, SEDEX, local). Recalculado no servidor. */
  shippingService: z.string().trim().max(20).optional(),
  couponCode: z.string().trim().max(40).optional(),
  customerNotes: z.string().trim().max(500).optional(),
  /** Aceite dos termos — versionado, com timestamp e IP gravados no pedido. */
  acceptedTerms: z.literal(true, {
    message: "É preciso aceitar os termos de compra",
  }),
  /** Confirmação 18+ — obrigatória quando o carrinho contém itens com restrição etária. */
  ageConfirmed: z.boolean().optional(),
  /** Nascimento para a verificação 18+ no checkout (CHK-04); gravado no cliente. */
  birthDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Data de nascimento inválida")
    .optional(),
  /** Compra como visitante (CHK-01): cria/reusa cliente sem senha pelo e-mail. */
  guest: z
    .object({
      name: z.string().trim().min(2).max(120),
      email: emailSchema,
      cpf: cpfSchema.optional(),
      phone: z.string().trim().max(20).optional(),
    })
    .optional(),
});

/** Avaliação de produto por comprador (PDP-04) — nasce pendente de moderação. */
export const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  title: z.string().trim().max(120).optional(),
  body: z.string().trim().min(3).max(1000),
  /** "Recomenda o produto?" (estilo ML/Shopee) — opcional; null quando não respondido. */
  recommended: z.boolean().optional(),
  /**
   * Foto da avaliação em base64 puro ou dataURL. Teto de caracteres para caber
   * 2 MB decodificados (ceil(2_097_152 * 4 / 3) ≈ 2_796_204 + prefixo dataURL);
   * o tamanho decodificado é revalidado na rota.
   */
  photo: z.string().max(2_800_000).optional(),
});

/** Pergunta de cliente na PDP (PDP-08) — nasce pendente de moderação. */
export const questionSchema = z.object({
  question: z.string().trim().min(3).max(500),
});

// ------------------------------------------------------------- Estoque (admin)
export const stockMovementSchema = z.object({
  variantId: z.string().min(1),
  type: z.enum(["entrada", "saida", "ajuste", "transferencia"]),
  quantity: z.number().int().min(1).max(100000),
  reason: z.string().trim().min(3).max(300),
});

// ------------------------------------------------------------- Volume de pedidos (admin)
export const orderVolumeLimitsSchema = z.object({
  maxOrdersPerDay: z.number().int().min(0).max(100000),
  maxRevenuePerDayCents: z.number().int().min(0),
  maxOrdersPerCustomerPerDay: z.number().int().min(0).max(1000),
  maxOrderValueCents: z.number().int().min(0),
  actionWhenExceeded: z.enum(["bloquear_checkout", "revisao_manual"]),
  enabled: z.boolean(),
});

// ------------------------------------------------------------- Status
export const orderStatusSchema = z.object({
  status: z.enum(ORDER_STATUSES),
  reason: z.string().trim().max(300).optional(),
});

export const paymentStatusSchema = z.object({
  status: z.enum(PAYMENT_STATUSES),
});

export const chargebackStatusSchema = z.object({
  status: z.enum(CHARGEBACK_STATUSES),
  note: z.string().trim().max(1000).optional(),
});

export const riskLevelSchema = z.object({
  level: z.enum(RISK_LEVELS),
  reason: z.string().trim().min(3).max(500),
});

// ------------------------------------------------------------- Produtos (admin)
export const productVariantSchema = z.object({
  sku: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  priceCents: z.number().int().min(0),
  promoPriceCents: z.number().int().min(0).nullable().optional(),
  stockPhysical: z.number().int().min(0).default(0),
  stockMin: z.number().int().min(0).default(0),
  weightGrams: z.number().int().min(0).default(0),
  active: z.boolean().default(true),
});

export const productVideoSchema = z.object({
  url: z.string().trim().url().max(500),
  type: z.enum(["youtube", "vimeo", "mp4", "external"]),
  title: z.string().trim().max(160).optional().default(""),
});

export const CONDICAO_VALUES = ["novo", "usado", "seminovo"] as const;
export type Condicao = (typeof CONDICAO_VALUES)[number];

export const productSchema = z.object({
  name: z.string().trim().min(2).max(160),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]+$/, "Slug: apenas letras minúsculas, números e hífen")
    .min(2)
    .max(160),
  description: z.string().trim().max(20000).default(""),
  categoryId: z.string().min(1),
  brandId: z.string().min(1).optional(),
  /** Restrição 18+ por categoria/produto (conformidade legal). */
  // Sem default: omitido = herda a restrição da categoria (CAT-12) no servidor.
  ageRestricted: z.boolean().optional(),
  featured: z.boolean().default(false),
  published: z.boolean().default(false),
  variants: z.array(productVariantSchema).min(1),
  // FASE 3A (opcionais para compatibilidade; validados no servidor)
  condicao: z.enum(CONDICAO_VALUES).optional().default("novo"),
  estadoConservacao: z.string().trim().max(120).optional().default(""),
  acessoriosIncluidos: z.string().trim().max(1000).optional().default(""),
  garantiaDias: z.number().int().min(0).max(3650).optional().default(30),
  tags: z.string().trim().max(500).optional().default(""),
  seoTitle: z.string().trim().max(200).optional().default(""),
  seoDescription: z.string().trim().max(320).optional().default(""),
  shortDescription: z.string().trim().max(500).optional().default(""),
  costCents: z.number().int().min(0).nullable().optional(),
  videos: z.array(productVideoSchema).max(12).optional().default([]),
  technical: z.record(z.string().trim().min(1).max(60), z.string().trim().max(500)).optional().default({}),
});

// ------------------------------------------------------------- Pagamentos — gateway (admin)
export const gatewayConfigSchema = z.object({
  provider: z.enum(["sandbox", "mercadopago", "pagbank", "cielo"]),
  /** Credenciais cifradas no servidor; aqui chegam em texto puro e nunca voltam. */
  credentials: z.record(z.string(), z.string()),
  enabled: z.boolean().default(true),
  methods: z.array(z.enum(PAYMENT_METHODS)).min(1),
  /** Captura posterior: pagar só depois da análise antifraude. */
  captureAfterReview: z.boolean().default(false),
  require3ds: z.boolean().default(false),
});

/** Admin cria cliente manualmente (senha opcional — vira conta sem login). */
export const adminCustomerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: emailSchema,
  password: passwordSchema.optional(),
  cpf: cpfSchema.optional().or(z.literal("")),
  phone: z.string().trim().max(20).optional(),
  notes: z.string().trim().max(1000).optional().or(z.literal("")),
});

export type AdminCustomerInput = z.infer<typeof adminCustomerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type SavedAddressInput = z.infer<typeof savedAddressSchema>;
export type CheckoutInput = z.infer<typeof checkoutSchema>;
export type ReviewInput = z.infer<typeof reviewSchema>;
export type QuestionInput = z.infer<typeof questionSchema>;
export type AddressInput = z.infer<typeof addressSchema>;
export type ProductInput = z.infer<typeof productSchema>;
export type GatewayConfigInput = z.infer<typeof gatewayConfigSchema>;
export type OrderVolumeLimitsInput = z.infer<typeof orderVolumeLimitsSchema>;
