// language: TS, file: apps/api/src/db/migrate.ts
// Migrações em PASSOS nomeados e coordenados (AUD-03): cada passo tem checksum
// sha256 automático, execução transacional com registro no migration_ledger,
// coordenação por advisory lock (multi-instância) e recuperação de passos
// interrompidos. Cada statement usa IF NOT EXISTS: reexecutar é seguro em
// dev, test e prod. Compatível com Postgres e PGlite (PG13+).
import { sql } from "drizzle-orm";
import { pathToFileURL } from "node:url";
import type { Db } from "./index.js";
import { syncSchemaColumns } from "./sync-columns.js";
import { syncNotNull } from "./sync-not-null.js";
import { migrateLegacyRoles } from "./migrate-roles.js";
import { runMigrationSteps, type MigrationStep, type MigrationRunSummary } from "./migration-ledger.js";

/**
 * Revisões dos passos de código: hash sha256 (truncado) do conteúdo do
 * módulo no momento do refactor. BUMPE O valor quando alterar o módulo —
 * o ledger recusa checksum divergente.
 *
 * O hash é CANÔNICO (CRLF/CR normalizados para LF antes do sha256): o
 * mesmo módulo é LF no checkout do Linux e CRLF no Windows com
 * core.autocrlf=true, e bytes crus davam revisões diferentes em cada
 * plataforma. O CI quebrava e um banco migrado no Windows era recusado
 * no Linux (MigrationChecksumError).
 *
 * O hash é conferido por teste (migration-revisions.test.ts): editar o
 * módulo sem bumpar a revisão quebra o CI.
 */
export const SYNC_SCHEMA_COLUMNS_REVISION = "sha256:9d147164d4641561237876c21c57b5c0";
export const MIGRATE_LEGACY_ROLES_REVISION = "sha256:eff4b2ceee87358c3e90462a547757b4";
export const SYNC_NOT_NULL_REVISION = "sha256:01d4b838779e13c493bea98a57899ccb";

/**
 * Passos de migração, em ordem. Passos SQL: statements executados dentro de
 * uma transação única com o registro no ledger (aplicada ou nada). Passos de
 * código: função `run` idempotente, revision explícito.
 */
export const MIGRATION_STEPS: MigrationStep[] = [
  {
    name: "001_core_users_auth",
    description: "Core: users & auth",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "users" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "email" varchar(254) NOT NULL,
      "password_hash" text NOT NULL,
      "name" varchar(120) NOT NULL,
      "role" varchar(32) NOT NULL DEFAULT 'atendimento',
      "mfa_enabled" boolean NOT NULL DEFAULT false,
      "totp_secret" text,
      "active" boolean NOT NULL DEFAULT true,
      "last_login_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "users_email_idx" ON "users" ("email");`,
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_last_used_step" integer;`,
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "needs_role_review" boolean NOT NULL DEFAULT false;`,
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "passkey_credential_id" text;`,
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "passkey_public_key" text;`,
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "passkey_sign_count" integer NOT NULL DEFAULT 0;`,
      `ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "passkey_aaguid" text;`,
      `
    CREATE TABLE IF NOT EXISTS "sessions" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "token_hash" text,
      "refresh_token_hash" text,
      "user_agent" text,
      "ip" varchar(45),
      "expires_at" timestamptz NOT NULL,
      "idle_expires_at" timestamptz,
      "last_seen_at" timestamptz,
      "revoked_at" timestamptz,
      "mfa_verified_at" timestamptz,
      "mfa_challenge" text,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "token_hash" text;`,
      `ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "idle_expires_at" timestamptz;`,
      `ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "last_seen_at" timestamptz;`,
      `ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "revoked_at" timestamptz;`,
      `ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "mfa_verified_at" timestamptz;`,
      `ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "mfa_challenge" text;`,
      `ALTER TABLE "sessions" ALTER COLUMN "refresh_token_hash" DROP NOT NULL;`,
      `
    CREATE INDEX IF NOT EXISTS "sessions_user_idx" ON "sessions" ("user_id");`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "sessions_token_hash_idx" ON "sessions" ("token_hash");`,
      `
    CREATE TABLE IF NOT EXISTS "mfa_recovery_codes" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "code_hash" text NOT NULL,
      "used_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `CREATE INDEX IF NOT EXISTS "mfa_recovery_codes_user_idx" ON "mfa_recovery_codes" ("user_id");`,
      `
    CREATE TABLE IF NOT EXISTS "webauthn_credentials" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "credential_id" text NOT NULL,
      "public_key" text NOT NULL,
      "counter" bigint NOT NULL DEFAULT 0,
      "transports" text,
      "label" varchar(120),
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "last_used_at" timestamptz
    );`,
      `CREATE INDEX IF NOT EXISTS "webauthn_credentials_user_idx" ON "webauthn_credentials" ("user_id");`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "webauthn_credentials_cred_idx" ON "webauthn_credentials" ("credential_id");`,
      `
    CREATE TABLE IF NOT EXISTS "admin_invites" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "email" varchar(254) NOT NULL,
      "role" varchar(32) NOT NULL,
      "token_hash" text NOT NULL,
      "expires_at" timestamptz NOT NULL,
      "used_at" timestamptz,
      "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "admin_invites_token_hash_idx" ON "admin_invites" ("token_hash");`,
      `CREATE INDEX IF NOT EXISTS "admin_invites_email_idx" ON "admin_invites" ("email");`,
      `
    CREATE TABLE IF NOT EXISTS "auth_lockouts" (
      "key" varchar(320) PRIMARY KEY,
      "fail_count" integer NOT NULL DEFAULT 0,
      "locked_until" timestamptz,
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
    ],
  },
  {
    name: "002_clientes",
    description: "Clientes",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "customers" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "name" varchar(120) NOT NULL,
      "email" varchar(254) NOT NULL,
      "password_hash" text,
      "cpf" varchar(11),
      "phone" varchar(20),
      "born_at" timestamptz,
      "age_verified_at" timestamptz,
      "notes" text,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "customers_email_idx" ON "customers" ("email");`,
      `
    CREATE INDEX IF NOT EXISTS "customers_cpf_idx" ON "customers" ("cpf");`,
      `
    CREATE TABLE IF NOT EXISTS "customer_addresses" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
      "recipient" varchar(120) NOT NULL,
      "zip" varchar(8) NOT NULL,
      "street" varchar(160) NOT NULL,
      "number" varchar(20) NOT NULL,
      "complement" varchar(120),
      "neighborhood" varchar(80) NOT NULL,
      "city" varchar(80) NOT NULL,
      "state" varchar(2) NOT NULL,
      "country" varchar(2) NOT NULL DEFAULT 'BR',
      "is_default" boolean NOT NULL DEFAULT false
    );`,
      `
    CREATE INDEX IF NOT EXISTS "customer_addresses_customer_idx" ON "customer_addresses" ("customer_id");`,
      `
    CREATE TABLE IF NOT EXISTS "customer_avatars" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
      "mime" varchar(64) NOT NULL,
      "bytes" bytea NOT NULL,
      "size_bytes" integer NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "customer_avatars_customer_uniq" ON "customer_avatars" ("customer_id");`,
      `
    CREATE TABLE IF NOT EXISTS "password_resets" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
      "token_hash" varchar(64) NOT NULL,
      "expires_at" timestamptz NOT NULL,
      "used_at" timestamptz,
      "requested_ip" varchar(45),
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "password_resets_token_idx" ON "password_resets" ("token_hash");`,
      `
    CREATE INDEX IF NOT EXISTS "password_resets_customer_idx" ON "password_resets" ("customer_id");`,
    ],
  },
  {
    name: "003_catalogo_brands_categories_products_vari",
    description: "Catálogo: brands, categories, products, variants",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "brands" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "name" varchar(120) NOT NULL,
      "slug" varchar(140) NOT NULL,
      "description" text,
      "logo_url" text,
      "active" boolean NOT NULL DEFAULT true,
      "position" integer NOT NULL DEFAULT 0,
      "seo_title" varchar(160),
      "seo_description" varchar(320),
      "seo_canonical" text,
      "seo_og_image" text,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `ALTER TABLE "brands" ADD COLUMN IF NOT EXISTS "seo_title" varchar(160);`,
      `ALTER TABLE "brands" ADD COLUMN IF NOT EXISTS "seo_description" varchar(320);`,
      `ALTER TABLE "brands" ADD COLUMN IF NOT EXISTS "seo_canonical" text;`,
      `ALTER TABLE "brands" ADD COLUMN IF NOT EXISTS "seo_og_image" text;`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "brands_slug_idx" ON "brands" ("slug");`,
      `
    CREATE INDEX IF NOT EXISTS "brands_active_idx" ON "brands" ("active");`,
      `
    CREATE INDEX IF NOT EXISTS "brands_position_idx" ON "brands" ("position");`,
      `
    CREATE TABLE IF NOT EXISTS "categories" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "name" varchar(120) NOT NULL,
      "slug" varchar(140) NOT NULL,
      "description" text,
      "age_restricted" boolean NOT NULL DEFAULT false,
      "active" boolean NOT NULL DEFAULT true,
      "parent_id" uuid REFERENCES "categories"("id") ON DELETE SET NULL,
      "position" integer NOT NULL DEFAULT 0,
      "image_url" text,
      "seo_title" varchar(160),
      "seo_description" varchar(320),
      "seo_canonical" text,
      "seo_og_image" text,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "seo_title" varchar(160);`,
      `ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "seo_description" varchar(320);`,
      `ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "seo_canonical" text;`,
      `ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "seo_og_image" text;`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "categories_slug_idx" ON "categories" ("slug");`,
      `
    CREATE INDEX IF NOT EXISTS "categories_parent_idx" ON "categories" ("parent_id");`,
      `
    CREATE INDEX IF NOT EXISTS "categories_active_idx" ON "categories" ("active");`,
      `
    CREATE TABLE IF NOT EXISTS "products" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "name" varchar(160) NOT NULL,
      "slug" varchar(180) NOT NULL,
      "short_description" text,
      "description" text,
      "technical_description" text,
      "category_id" uuid NOT NULL REFERENCES "categories"("id") ON DELETE RESTRICT,
      "brand_id" uuid REFERENCES "brands"("id") ON DELETE SET NULL,
      "age_restricted" boolean NOT NULL DEFAULT true,
      "featured" boolean NOT NULL DEFAULT false,
      "published" boolean NOT NULL DEFAULT false,
      "active" boolean NOT NULL DEFAULT true,
      "condicao" varchar(20) DEFAULT 'novo',
      "cost_cents" integer,
      "tags" text,
      "seo_title" varchar(200),
      "seo_description" varchar(320),
      "seo_canonical" text,
      "seo_og_image" text,
      "videos" jsonb,
      "updated_at" timestamptz NOT NULL DEFAULT now(),
      "published_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "technical_description" text;`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "cost_cents" integer;`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "tags" text;`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "seo_title" varchar(200);`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "seo_description" varchar(320);`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "seo_canonical" text;`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "seo_og_image" text;`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "videos" jsonb;`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "published_at" timestamptz;`,
      `ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "active" boolean NOT NULL DEFAULT true;`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "products_slug_idx" ON "products" ("slug");`,
      `
    CREATE INDEX IF NOT EXISTS "products_category_idx" ON "products" ("category_id");`,
      `
    CREATE INDEX IF NOT EXISTS "products_brand_idx" ON "products" ("brand_id");`,
      `
    CREATE INDEX IF NOT EXISTS "products_active_idx" ON "products" ("published", "active");`,
      `
    CREATE TABLE IF NOT EXISTS "product_variants" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
      "sku" varchar(64) NOT NULL,
      "name" varchar(120) NOT NULL,
      "price_cents" integer NOT NULL,
      "promo_price_cents" integer,
      "weight_grams" integer NOT NULL DEFAULT 0,
      "active" boolean NOT NULL DEFAULT true,
      "condicao" varchar(20) DEFAULT 'novo',
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "promo_price_cents" integer;`,
      `ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "weight_grams" integer NOT NULL DEFAULT 0;`,
      `ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "active" boolean NOT NULL DEFAULT true;`,
      `ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();`,
      `ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "condicao" varchar(20) DEFAULT 'novo';`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "product_variants_sku_idx" ON "product_variants" ("sku");`,
      `
    CREATE INDEX IF NOT EXISTS "product_variants_product_idx" ON "product_variants" ("product_id");`,
      `
    CREATE INDEX IF NOT EXISTS "product_variants_active_idx" ON "product_variants" ("active");`,
      `
    CREATE TABLE IF NOT EXISTS "product_images" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
      "url" text NOT NULL,
      "alt" text,
      "kind" varchar(20) NOT NULL DEFAULT 'image',
      "position" integer NOT NULL DEFAULT 0,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "product_images_product_idx" ON "product_images" ("product_id");`,
      `ALTER TABLE "product_images" ADD COLUMN IF NOT EXISTS "kind" varchar(20) NOT NULL DEFAULT 'image';`,
      `
    CREATE TABLE IF NOT EXISTS "product_specs" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
      "key" varchar(80) NOT NULL,
      "value" text NOT NULL,
      "position" integer NOT NULL DEFAULT 0,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "product_specs_product_idx" ON "product_specs" ("product_id");`,
      `
    CREATE TABLE IF NOT EXISTS "related_products" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
      "related_product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
      "position" integer NOT NULL DEFAULT 0,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "related_products_pair_idx" ON "related_products" ("product_id", "related_product_id");`,
    ],
  },
  {
    name: "004_cms",
    description: "CMS",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "banner_images" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "mime" varchar(64) NOT NULL,
      "bytes" bytea NOT NULL,
      "size_bytes" integer NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "banner_images_created_idx" ON "banner_images" ("created_at");`,
      `
    CREATE TABLE IF NOT EXISTS "banners" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "title" varchar(160) NOT NULL,
      "subtitle" varchar(240) DEFAULT '',
      "eyebrow" varchar(80) DEFAULT '',
      "cta_label" varchar(60) DEFAULT '',
      "image_desktop" text,
      "image_mobile" text,
      "image_upload_id" uuid REFERENCES "banner_images"("id") ON DELETE SET NULL,
      "link" text,
      "kind" varchar(20) NOT NULL DEFAULT 'hero',
      "starts_at" timestamptz,
      "ends_at" timestamptz,
      "active" boolean NOT NULL DEFAULT true,
      "position" integer NOT NULL DEFAULT 0,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "banners_active_idx" ON "banners" ("active");`,
      `
    CREATE INDEX IF NOT EXISTS "banners_position_idx" ON "banners" ("position");`,
      `
    ALTER TABLE "banners" ADD COLUMN IF NOT EXISTS "image_upload_id" uuid REFERENCES "banner_images"("id") ON DELETE SET NULL;`,
      `
    CREATE INDEX IF NOT EXISTS "banners_image_upload_idx" ON "banners" ("image_upload_id");`,
      `
    CREATE TABLE IF NOT EXISTS "homepage_sections" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "kind" varchar(40) NOT NULL,
      "title" varchar(120) DEFAULT '',
      "subtitle" varchar(240) DEFAULT '',
      "position" integer NOT NULL DEFAULT 0,
      "active" boolean NOT NULL DEFAULT true,
      "config" jsonb NOT NULL DEFAULT '{}'::jsonb
    );`,
      `
    CREATE INDEX IF NOT EXISTS "homepage_sections_position_idx" ON "homepage_sections" ("position");`,
      `
    DELETE FROM "homepage_sections" WHERE "kind" IN ('benefits', 'institutional', 'newsletter');`,
    ],
  },
  {
    name: "005_estoque",
    description: "Estoque",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "inventory" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "variant_id" uuid NOT NULL REFERENCES "product_variants"("id") ON DELETE CASCADE,
      "physical" integer NOT NULL DEFAULT 0,
      "reserved" integer NOT NULL DEFAULT 0,
      "min_quantity" integer NOT NULL DEFAULT 0,
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "inventory_variant_idx" ON "inventory" ("variant_id");`,
      `
    CREATE TABLE IF NOT EXISTS "inventory_movements" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "variant_id" uuid NOT NULL REFERENCES "product_variants"("id") ON DELETE CASCADE,
      "type" varchar(20) NOT NULL,
      "quantity" integer NOT NULL,
      "physical_before" integer NOT NULL,
      "physical_after" integer NOT NULL,
      "reserved_before" integer NOT NULL,
      "reserved_after" integer NOT NULL,
      "reason" text,
      "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "inventory_movements_variant_idx" ON "inventory_movements" ("variant_id");`,
      `
    CREATE INDEX IF NOT EXISTS "inventory_movements_type_idx" ON "inventory_movements" ("type");`,
      `
    CREATE INDEX IF NOT EXISTS "inventory_movements_created_idx" ON "inventory_movements" ("created_at");`,
    ],
  },
  {
    name: "006_carrinho",
    description: "Carrinho (after product_variants)",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "carts" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "customer_id" uuid REFERENCES "customers"("id") ON DELETE CASCADE,
      "session_key" varchar(64),
      "coupon_code" varchar(40),
      "expires_at" timestamptz,
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "carts_customer_idx" ON "carts" ("customer_id");`,
      `
    CREATE INDEX IF NOT EXISTS "carts_session_idx" ON "carts" ("session_key");`,
      `
    CREATE TABLE IF NOT EXISTS "cart_items" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "cart_id" uuid NOT NULL REFERENCES "carts"("id") ON DELETE CASCADE,
      "variant_id" uuid NOT NULL REFERENCES "product_variants"("id") ON DELETE RESTRICT,
      "quantity" integer NOT NULL
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "cart_items_cart_variant_idx" ON "cart_items" ("cart_id", "variant_id");`,
    ],
  },
  {
    name: "007_pedidos",
    description: "Pedidos",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "orders" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "number" varchar(20) NOT NULL,
      "customer_id" uuid NOT NULL REFERENCES "customers"("id"),
      "status" varchar(32) NOT NULL DEFAULT 'aguardando_pagamento',
      "subtotal_cents" integer NOT NULL,
      "discount_cents" integer NOT NULL DEFAULT 0,
      "shipping_cents" integer NOT NULL DEFAULT 0,
      "total_cents" integer NOT NULL,
      "coupon_code" varchar(40),
      "payment_method" varchar(32),
      "address_json" jsonb NOT NULL,
      "customer_notes" text,
      "terms_version" varchar(20),
      "terms_accepted_at" timestamptz,
      "terms_ip" varchar(45),
      "volume_day" varchar(10),
      "risk_level" varchar(16),
      "risk_score" integer DEFAULT 0,
      "risk_reasons" jsonb,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "orders_status_check" CHECK ("status" IN ('aguardando_pagamento','pagamento_em_processamento','em_analise_antifraude','aguardando_revisao_manual','pagamento_aprovado','separacao','preparando_envio','enviado','entregue','cancelado','reembolsado','em_disputa','chargeback_recebido')),
      CONSTRAINT "orders_payment_method_check" CHECK ("payment_method" IN ('pix','cartao','boleto')),
      CONSTRAINT "orders_risk_level_check" CHECK ("risk_level" IN ('baixo','medio','alto'))
    );`,
      `
    CREATE TABLE IF NOT EXISTS "order_items" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
      "variant_id" uuid,
      "sku" varchar(64) NOT NULL,
      "name" varchar(160) NOT NULL,
      "quantity" integer NOT NULL,
      "unit_price_cents" integer NOT NULL,
      "total_cents" integer NOT NULL
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "orders_number_idx" ON "orders" ("number");`,
      `
    CREATE INDEX IF NOT EXISTS "orders_customer_idx" ON "orders" ("customer_id");`,
      `
    CREATE INDEX IF NOT EXISTS "orders_status_idx" ON "orders" ("status");`,
      `
    CREATE INDEX IF NOT EXISTS "orders_created_idx" ON "orders" ("created_at");`,
      `
    CREATE INDEX IF NOT EXISTS "orders_volume_day_idx" ON "orders" ("volume_day");`,
      `
    CREATE TABLE IF NOT EXISTS "order_status_history" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
      "from_status" varchar(32),
      "to_status" varchar(32) NOT NULL,
      "actor_type" varchar(20) NOT NULL,
      "actor_id" uuid,
      "reason" text,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "order_status_history_order_idx" ON "order_status_history" ("order_id");`,
    ],
  },
  {
    name: "008_pagamentos",
    description: "Pagamentos",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "payments" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
      "provider" varchar(32) NOT NULL,
      "method" varchar(32) NOT NULL,
      "status" varchar(32) NOT NULL DEFAULT 'pendente',
      "amount_cents" integer NOT NULL,
      "authorized_cents" integer,
      "provider_transaction_id" varchar(128),
      "payload" text,
      "expires_at" timestamptz,
      "captured_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "payments_order_idx" ON "payments" ("order_id");`,
      `
    CREATE INDEX IF NOT EXISTS "payments_status_idx" ON "payments" ("status");`,
      `
    CREATE INDEX IF NOT EXISTS "payments_provider_idx" ON "payments" ("provider");`,
      `
    CREATE TABLE IF NOT EXISTS "payment_events" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "payment_id" uuid REFERENCES "payments"("id") ON DELETE CASCADE,
      "type" varchar(40) NOT NULL,
      "payload" jsonb NOT NULL,
      "processed_at" timestamptz
    );`,
      `
    ALTER TABLE "payment_events" ALTER COLUMN "payment_id" DROP NOT NULL;`,
      `
    ALTER TABLE "payment_events" ALTER COLUMN "processed_at" DROP NOT NULL;`,
      `
    ALTER TABLE "payment_events" ALTER COLUMN "processed_at" DROP DEFAULT;`,
      `
    ALTER TABLE "payment_events" ADD COLUMN IF NOT EXISTS "attempts" integer NOT NULL DEFAULT 0;`,
      `
    ALTER TABLE "payment_events" ADD COLUMN IF NOT EXISTS "last_attempt_at" timestamptz;`,
      `
    ALTER TABLE "payment_events" ADD COLUMN IF NOT EXISTS "last_error" text;`,
      `
    ALTER TABLE "payment_events" ADD COLUMN IF NOT EXISTS "dead_letter" boolean NOT NULL DEFAULT false;`,
      `
    ALTER TABLE "payment_events" ADD COLUMN IF NOT EXISTS "lease_expires_at" timestamptz;`,
      `
    ALTER TABLE "payment_events" ADD COLUMN IF NOT EXISTS "lease_token" varchar(64);`,
      `
    ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "not_found_first_seen_at" timestamptz;`,
      `
    CREATE TABLE IF NOT EXISTS "system_locks" (
      "name" varchar(64) PRIMARY KEY,
      "lease_token" varchar(64),
      "lease_expires_at" timestamptz,
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    INSERT INTO "system_locks" ("name") VALUES ('payment_maintenance') ON CONFLICT DO NOTHING;`,
      `
    CREATE INDEX IF NOT EXISTS "payment_events_payment_idx" ON "payment_events" ("payment_id");`,
      `
    CREATE TABLE IF NOT EXISTS "refunds" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "payment_id" uuid NOT NULL REFERENCES "payments"("id") ON DELETE CASCADE,
      "amount_cents" integer NOT NULL,
      "status" varchar(20) NOT NULL DEFAULT 'pendente',
      "reason" text,
      "gateway_refund_id" varchar(128),
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "refunds_payment_idx" ON "refunds" ("payment_id");`,
      `
    CREATE TABLE IF NOT EXISTS "gateway_configs" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "provider" varchar(32) NOT NULL,
      "is_default" boolean NOT NULL DEFAULT false,
      "enabled" boolean NOT NULL DEFAULT true,
      "credentials" jsonb NOT NULL DEFAULT '{}'::jsonb,
      "decryption_failures" integer NOT NULL DEFAULT 0,
      "last_decryption_failure_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "gateway_configs_provider_idx" ON "gateway_configs" ("provider");`,
      `
    CREATE INDEX IF NOT EXISTS "gateway_configs_default_idx" ON "gateway_configs" ("is_default");`,
    ],
  },
  {
    name: "009_chargebacks",
    description: "Chargebacks",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "chargebacks" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "payment_id" uuid NOT NULL REFERENCES "payments"("id") ON DELETE CASCADE,
      "gateway" varchar(32) NOT NULL,
      "gateway_chargeback_id" varchar(128),
      "amount_cents" integer NOT NULL,
      "reason_code" varchar(32),
      "reason_description" text,
      "status" varchar(32) NOT NULL DEFAULT 'notificado',
      "deadline_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "chargebacks_status_check" CHECK ("status" IN ('notificado','aguardando_analise','documentacao_pendente','defesa_preparada','defesa_enviada','em_analise','ganho','perdido','encerrado'))
    );`,
      `
    CREATE INDEX IF NOT EXISTS "chargebacks_payment_idx" ON "chargebacks" ("payment_id");`,
      `
    CREATE INDEX IF NOT EXISTS "chargebacks_status_idx" ON "chargebacks" ("status");`,
      `
    CREATE INDEX IF NOT EXISTS "chargebacks_deadline_idx" ON "chargebacks" ("deadline_at");`,
      `
    CREATE TABLE IF NOT EXISTS "chargeback_evidence" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "chargeback_id" uuid NOT NULL REFERENCES "chargebacks"("id") ON DELETE CASCADE,
      "type" varchar(32) NOT NULL,
      "content" text,
      "file_path" text,
      "mime" varchar(64),
      "size_bytes" integer,
      "submitted_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "chargeback_evidence_chargeback_idx" ON "chargeback_evidence" ("chargeback_id");`,
    ],
  },
  {
    name: "010_fraud",
    description: "Fraud",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "fraud_assessments" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
      "level" varchar(16) NOT NULL,
      "score" integer NOT NULL,
      "reasons" jsonb,
      "decision" varchar(20),
      "reviewed_at" timestamptz,
      "reviewer_id" uuid,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "fraud_assessments_level_check" CHECK ("level" IN ('baixo','medio','alto'))
    );`,
      `
    CREATE INDEX IF NOT EXISTS "fraud_assessments_order_idx" ON "fraud_assessments" ("order_id");`,
      `
    CREATE INDEX IF NOT EXISTS "fraud_assessments_level_idx" ON "fraud_assessments" ("level");`,
      `
    CREATE TABLE IF NOT EXISTS "fraud_rules" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "key" varchar(64) NOT NULL,
      "description" text,
      "action" varchar(20) NOT NULL,
      "params" jsonb NOT NULL DEFAULT '{}'::jsonb,
      "enabled" boolean NOT NULL DEFAULT true,
      "priority" integer NOT NULL DEFAULT 0,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "fraud_rules_key_idx" ON "fraud_rules" ("key");`,
      `
    CREATE TABLE IF NOT EXISTS "watchlist" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "kind" varchar(20) NOT NULL,
      "value" text NOT NULL,
      "reason" text,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "watchlist_kind_value_idx" ON "watchlist" ("kind", "value");`,
    ],
  },
  {
    name: "011_fraud_cont",
    description: "Fraud (cont.)",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "fraud_review_events" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "assessment_id" uuid REFERENCES "fraud_assessments"("id") ON DELETE CASCADE,
      "action" varchar(40) NOT NULL,
      "note" text,
      "reviewer_id" uuid REFERENCES "users"("id"),
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "fraud_review_events_assessment_idx" ON "fraud_review_events" ("assessment_id");`,
    ],
  },
  {
    name: "012_envios",
    description: "Envios",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "shipments" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "order_id" uuid NOT NULL REFERENCES "orders"("id"),
      "carrier" varchar(40) NOT NULL,
      "tracking_code" varchar(60),
      "shipping_cents" integer NOT NULL DEFAULT 0,
      "estimated_days" integer,
      "shipped_at" timestamptz,
      "delivered_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "shipments_order_idx" ON "shipments" ("order_id");`,
      `
    CREATE TABLE IF NOT EXISTS "shipping_events" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "shipment_id" uuid NOT NULL REFERENCES "shipments"("id") ON DELETE CASCADE,
      "status" varchar(40) NOT NULL,
      "description" text,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "shipping_events_shipment_idx" ON "shipping_events" ("shipment_id");`,
    ],
  },
  {
    name: "013_promocoes",
    description: "Promoções",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "promotions" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "name" varchar(120) NOT NULL,
      "kind" varchar(30) NOT NULL,
      "content" jsonb NOT NULL,
      "starts_at" timestamptz,
      "ends_at" timestamptz,
      "active" boolean NOT NULL DEFAULT true
    );`,
    ],
  },
  {
    name: "014_limites_de_volume",
    description: "Limites de volume",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "order_volume_limits" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "max_orders_per_day" integer NOT NULL DEFAULT 0,
      "max_revenue_per_day_cents" bigint NOT NULL DEFAULT 0,
      "max_orders_per_customer_per_day" integer NOT NULL DEFAULT 0,
      "max_order_value_cents" integer NOT NULL DEFAULT 0,
      "action_when_exceeded" varchar(20) NOT NULL DEFAULT 'bloquear_checkout',
      "enabled" boolean NOT NULL DEFAULT false,
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
    ],
  },
  {
    name: "015_notificacoes",
    description: "Notificações",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "notifications" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "kind" varchar(40) NOT NULL,
      "title" varchar(160) NOT NULL,
      "body" text,
      "severity" varchar(10) NOT NULL DEFAULT 'info',
      "read_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "notifications_created_idx" ON "notifications" ("created_at");`,
    ],
  },
  {
    name: "016_metricas_diarias",
    description: "Métricas diárias",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "daily_metrics" (
      "day" varchar(10) PRIMARY KEY,
      "orders_created" integer NOT NULL DEFAULT 0,
      "orders_approved" integer NOT NULL DEFAULT 0,
      "orders_cancelled" integer NOT NULL DEFAULT 0,
      "gross_cents" bigint NOT NULL DEFAULT 0,
      "refunded_cents" bigint NOT NULL DEFAULT 0,
      "chargebacks_received" integer NOT NULL DEFAULT 0,
      "chargeback_amount_cents" bigint NOT NULL DEFAULT 0,
      "tickets_cents" bigint NOT NULL DEFAULT 0,
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
    ],
  },
  {
    name: "017_historico_de_produtos",
    description: "Histórico de produtos",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "product_change_history" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
      "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
      "actor_label" varchar(120),
      "field" varchar(80) NOT NULL,
      "before_value" text,
      "after_value" text,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "product_change_history_product_idx" ON "product_change_history" ("product_id");`,
      `
    CREATE INDEX IF NOT EXISTS "product_change_history_created_idx" ON "product_change_history" ("created_at");`,
    ],
  },
  {
    name: "018_chaves_de_idempotencia",
    description: "Chaves de idempotência",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "idempotency_keys" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "key" varchar(255) NOT NULL UNIQUE,
      "action" varchar(80) NOT NULL,
      "payload_hash" varchar(64),
      "result" jsonb,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "idempotency_keys_key_idx" ON "idempotency_keys" ("key");`,
    ],
  },
  {
    name: "019_produtos_compativeis",
    description: "Produtos compatíveis",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "compatible_products" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
      "compatible_product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
      "position" integer NOT NULL DEFAULT 0
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "compatible_products_pair_idx" ON "compatible_products" ("product_id", "compatible_product_id");`,
    ],
  },
  {
    name: "020_cupons",
    description: "Cupons",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "coupons" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "code" varchar(32) NOT NULL,
      "kind" varchar(20) NOT NULL,
      "value" integer NOT NULL,
      "min_order_cents" integer NOT NULL DEFAULT 0,
      "max_uses" integer,
      "used_count" integer NOT NULL DEFAULT 0,
      "starts_at" timestamptz,
      "ends_at" timestamptz,
      "active" boolean NOT NULL DEFAULT true,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "coupons_code_idx" ON "coupons" ("code");`,
      `
    CREATE INDEX IF NOT EXISTS "coupons_active_idx" ON "coupons" ("active");`,
    ],
  },
  {
    name: "021_newsletter",
    description: "Newsletter",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "newsletter_subscribers" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "email" varchar(254) NOT NULL,
      "active" boolean NOT NULL DEFAULT true,
      "source" varchar(40),
      "confirmed_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "newsletter_email_idx" ON "newsletter_subscribers" ("email");`,
    ],
  },
  {
    name: "022_webhooks",
    description: "Webhooks",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "webhooks" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "source" varchar(32) NOT NULL,
      "event" varchar(64) NOT NULL,
      "payload" jsonb NOT NULL,
      "processed" boolean NOT NULL DEFAULT false,
      "error" text,
      "processed_at" timestamptz,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "webhooks_processed_idx" ON "webhooks" ("processed");`,
      `
    CREATE INDEX IF NOT EXISTS "webhooks_source_idx" ON "webhooks" ("source");`,
    ],
  },
  {
    name: "023_settings",
    description: "Settings",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "system_settings" (
      "key" varchar(64) PRIMARY KEY,
      "value" jsonb NOT NULL,
      "updated_at" timestamptz NOT NULL DEFAULT now(),
      "updated_by" uuid
    );`,
    ],
  },
  {
    name: "024_fraud_cont2",
    description: "Fraud",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "fraud_assessments" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
      "level" varchar(16) NOT NULL,
      "score" integer NOT NULL,
      "reasons" jsonb,
      "decision" varchar(20),
      "reviewed_at" timestamptz,
      "reviewer_id" uuid,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "fraud_assessments_level_check" CHECK ("level" IN ('baixo','medio','alto'))
    );`,
      `
    CREATE INDEX IF NOT EXISTS "fraud_assessments_order_idx" ON "fraud_assessments" ("order_id");`,
      `
    CREATE INDEX IF NOT EXISTS "fraud_assessments_level_idx" ON "fraud_assessments" ("level");`,
      `
    CREATE TABLE IF NOT EXISTS "fraud_rules" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "key" varchar(64) NOT NULL,
      "description" text,
      "action" varchar(20) NOT NULL,
      "params" jsonb NOT NULL DEFAULT '{}'::jsonb,
      "enabled" boolean NOT NULL DEFAULT true,
      "priority" integer NOT NULL DEFAULT 0,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "fraud_rules_key_idx" ON "fraud_rules" ("key");`,
      `
    CREATE TABLE IF NOT EXISTS "watchlist" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "kind" varchar(20) NOT NULL,
      "value" text NOT NULL,
      "reason" text,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "watchlist_kind_value_idx" ON "watchlist" ("kind", "value");`,
    ],
  },
  {
    name: "025_blog",
    description: "Blog",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "blog_posts" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "title" varchar(200) NOT NULL,
      "slug" varchar(220) NOT NULL,
      "excerpt" text DEFAULT '',
      "content" text NOT NULL,
      "cover_image" text,
      "author" varchar(120) DEFAULT 'Equipe Airsoft Americana',
      "category" varchar(60) DEFAULT 'Guias',
      "tags" text DEFAULT '',
      "reading_minutes" integer NOT NULL DEFAULT 4,
      "seo_title" varchar(200),
      "seo_description" varchar(320),
      "published" boolean NOT NULL DEFAULT false,
      "published_at" timestamptz NOT NULL DEFAULT now(),
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE UNIQUE INDEX IF NOT EXISTS "blog_posts_slug_idx" ON "blog_posts" ("slug");`,
      `
    CREATE INDEX IF NOT EXISTS "blog_posts_published_idx" ON "blog_posts" ("published");`,
      `
    CREATE INDEX IF NOT EXISTS "blog_posts_published_at_idx" ON "blog_posts" ("published_at");`,
      `
    CREATE INDEX IF NOT EXISTS "blog_posts_category_idx" ON "blog_posts" ("category");`,
    ],
  },
  {
    name: "026_ai_assistant",
    description: "AI Assistant",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "ai_conversations" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
      "title" varchar(200) DEFAULT '',
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "ai_conversations_actor_idx" ON "ai_conversations" ("actor_user_id");`,
      `
    CREATE INDEX IF NOT EXISTS "ai_conversations_created_idx" ON "ai_conversations" ("created_at");`,
      `
    CREATE TABLE IF NOT EXISTS "ai_messages" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "conversation_id" uuid NOT NULL REFERENCES "ai_conversations"("id") ON DELETE CASCADE,
      "role" varchar(16) NOT NULL,
      "content" text NOT NULL,
      "upload_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "ai_messages_conversation_idx" ON "ai_messages" ("conversation_id");`,
      `
    CREATE TABLE IF NOT EXISTS "ai_uploads" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
      "filename" varchar(200) NOT NULL,
      "mime" varchar(64) NOT NULL,
      "bytes" bytea NOT NULL,
      "size_bytes" integer NOT NULL,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `ALTER TABLE "ai_uploads" ADD COLUMN IF NOT EXISTS "filename" varchar(200) NOT NULL DEFAULT '';`,
      `ALTER TABLE "ai_uploads" ADD COLUMN IF NOT EXISTS "mime" varchar(64) NOT NULL DEFAULT '';`,
      `ALTER TABLE "ai_uploads" ADD COLUMN IF NOT EXISTS "bytes" bytea NOT NULL DEFAULT '';`,
      `ALTER TABLE "ai_uploads" ADD COLUMN IF NOT EXISTS "size_bytes" integer NOT NULL DEFAULT 0;`,
      `ALTER TABLE "ai_uploads" ADD COLUMN IF NOT EXISTS "created_at" timestamptz NOT NULL DEFAULT now();`,
      `
    CREATE INDEX IF NOT EXISTS "ai_uploads_actor_idx" ON "ai_uploads" ("actor_user_id");`,
      `
    CREATE TABLE IF NOT EXISTS "ai_drafts" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "conversation_id" uuid NOT NULL REFERENCES "ai_conversations"("id") ON DELETE CASCADE,
      "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
      "status" varchar(20) NOT NULL DEFAULT 'pendente',
      "payload" jsonb NOT NULL DEFAULT '{}'::jsonb,
      "flags" jsonb NOT NULL DEFAULT '{}'::jsonb,
      "upload_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
      "product_id" uuid,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `ALTER TABLE "ai_drafts" ADD COLUMN IF NOT EXISTS "conversation_id" uuid NOT NULL REFERENCES "ai_conversations"("id") ON DELETE CASCADE;`,
      `ALTER TABLE "ai_drafts" ADD COLUMN IF NOT EXISTS "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;`,
      `ALTER TABLE "ai_drafts" ADD COLUMN IF NOT EXISTS "status" varchar(20) NOT NULL DEFAULT 'pendente';`,
      `ALTER TABLE "ai_drafts" ADD COLUMN IF NOT EXISTS "payload" jsonb NOT NULL DEFAULT '{}'::jsonb;`,
      `ALTER TABLE "ai_drafts" ADD COLUMN IF NOT EXISTS "flags" jsonb NOT NULL DEFAULT '{}'::jsonb;`,
      `ALTER TABLE "ai_drafts" ADD COLUMN IF NOT EXISTS "upload_ids" jsonb NOT NULL DEFAULT '[]'::jsonb;`,
      `ALTER TABLE "ai_drafts" ADD COLUMN IF NOT EXISTS "product_id" uuid;`,
      `ALTER TABLE "ai_drafts" ADD COLUMN IF NOT EXISTS "created_at" timestamptz NOT NULL DEFAULT now();`,
      `ALTER TABLE "ai_drafts" ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();`,
      `
    CREATE INDEX IF NOT EXISTS "ai_drafts_conversation_idx" ON "ai_drafts" ("conversation_id");`,
      `
    CREATE INDEX IF NOT EXISTS "ai_drafts_status_idx" ON "ai_drafts" ("status");`,
    ],
  },
  {
    name: "027_suporte",
    description: "Suporte",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "support_tickets" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
      "subject" varchar(200) NOT NULL,
      "body" text NOT NULL,
      "status" varchar(20) NOT NULL DEFAULT 'aberto',
      "priority" varchar(20) NOT NULL DEFAULT 'normal',
      "assignee_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
      "closed_at" timestamptz,
      "closed_by" uuid,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "support_tickets_customer_idx" ON "support_tickets" ("customer_id");`,
      `
    CREATE INDEX IF NOT EXISTS "support_tickets_status_idx" ON "support_tickets" ("status");`,
      `
    CREATE TABLE IF NOT EXISTS "support_messages" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "ticket_id" uuid NOT NULL REFERENCES "support_tickets"("id") ON DELETE CASCADE,
      "author_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "body" text NOT NULL,
      "is_internal" boolean NOT NULL DEFAULT false,
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE INDEX IF NOT EXISTS "support_messages_ticket_idx" ON "support_messages" ("ticket_id");`,
    ],
  },
  {
    name: "028_auditoria",
    description: "Auditoria",
    statements: [
      `
    CREATE TABLE IF NOT EXISTS "audit_logs" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
      "actor_label" varchar(120),
      "action" varchar(64) NOT NULL,
      "entity" varchar(64) NOT NULL,
      "entity_id" uuid,
      "before_json" jsonb,
      "after_json" jsonb,
      "ip" varchar(45),
      "correlation_id" varchar(64),
      "created_at" timestamptz NOT NULL DEFAULT now()
    );`,
      `
    CREATE OR REPLACE FUNCTION prevent_audit_modification()
    RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'audit_logs is immutable';
    END;
    $$ LANGUAGE plpgsql;`,
      `DROP TRIGGER IF EXISTS prevent_audit_update ON "audit_logs";`,
      `
    CREATE TRIGGER prevent_audit_update
    BEFORE UPDATE ON "audit_logs"
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification()`,
      `DROP TRIGGER IF EXISTS prevent_audit_delete ON "audit_logs";`,
      `
    CREATE TRIGGER prevent_audit_delete
    BEFORE DELETE ON "audit_logs"
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_modification()`,
      `
    CREATE INDEX IF NOT EXISTS "audit_logs_actor_idx" ON "audit_logs" ("actor_user_id");`,
      `
    CREATE INDEX IF NOT EXISTS "audit_logs_entity_idx" ON "audit_logs" ("entity", "entity_id");`,
      `
    CREATE INDEX IF NOT EXISTS "audit_logs_action_idx" ON "audit_logs" ("action");`,
      `
    CREATE INDEX IF NOT EXISTS "audit_logs_created_idx" ON "audit_logs" ("created_at");`,
    ],
  },
  {
    // Roda ANTES do 029_sync_schema_columns: o sync percorre todas as tabelas
    // do schema Drizzle e faz ALTER TABLE nelas — se shipping_webhook_events
    // ainda não existir, o 029 quebra em bancos novos. Em bancos que já
    // aplicaram o passo, o ledger o pula (identidade por nome, não por posição).
    name: "036_shipping_provider",
    description:
      "Expedição: shipments ganha provedor (provider/provider_order_id/label_id/tracking_url/" +
      "external_status/last_synced_at) e nova tabela shipping_webhook_events (idempotência de webhooks de transportadora).",
    statements: [
      `ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "provider" varchar(32) NOT NULL DEFAULT 'manual';`,
      `ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "provider_order_id" varchar(191);`,
      `ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "label_id" varchar(191);`,
      `ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "tracking_url" text;`,
      `ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "external_status" varchar(64);`,
      `ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "last_synced_at" timestamptz;`,
      `CREATE INDEX IF NOT EXISTS "shipments_provider_order_idx" ON "shipments" ("provider", "provider_order_id");`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "shipments_provider_order_uidx" ON "shipments" ("provider", "provider_order_id") WHERE "provider_order_id" IS NOT NULL;`,
      `CREATE TABLE IF NOT EXISTS "shipping_webhook_events" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "provider" varchar(32) NOT NULL,
        "event_id" varchar(64) NOT NULL,
        "type" varchar(80) NOT NULL,
        "payload" jsonb NOT NULL,
        "signature_valid" boolean,
        "shipment_id" uuid REFERENCES "shipments"("id"),
        "processed_at" timestamptz,
        "attempts" integer NOT NULL DEFAULT 0,
        "last_error" text,
        "created_at" timestamptz NOT NULL DEFAULT now()
      );`,
      `CREATE UNIQUE INDEX IF NOT EXISTS "shipping_webhook_events_provider_event_idx" ON "shipping_webhook_events" ("provider", "event_id");`,
      `CREATE INDEX IF NOT EXISTS "shipping_webhook_events_shipment_idx" ON "shipping_webhook_events" ("shipment_id");`,
    ],
  },
  {
    name: "029_sync_schema_columns",
    description: "Sync schema columns (idempotent)",
    revision: SYNC_SCHEMA_COLUMNS_REVISION,
    sourceFile: "sync-columns.ts",
    run: async (db: Db) => {
      await syncSchemaColumns(db);
    },
  },
  {
    name: "030_migrate_legacy_roles",
    description: "Migrate legacy roles (idempotent)",
    revision: MIGRATE_LEGACY_ROLES_REVISION,
    sourceFile: "migrate-roles.ts",
    run: async (db: Db) => {
      await migrateLegacyRoles(db);
    },
  },
  {
    name: "031_fraud_rules_action_default",
    description: "fraud_rules.action ganha DEFAULT 'soma' (schema Drizzle: notNull().default('soma'))",
    statements: [
      `ALTER TABLE "fraud_rules" ALTER COLUMN "action" SET DEFAULT 'soma';`,
    ],
  },
  {
    name: "032_sync_not_null",
    description:
      "Reconcilia a nullability do schema Drizzle: coluna NOT NULL que o banco tem nullable recebe SET NOT NULL (passo 029 criava coluna NOT NULL com default como nullable)",
    revision: SYNC_NOT_NULL_REVISION,
    sourceFile: "sync-not-null.ts",
    run: async (db: Db) => {
      await syncNotNull(db);
    },
  },
  {
    name: "033_payment_unique_indexes",
    description:
      "Índices ÚNICOS de idempotência financeira: (provider, event_id) em payment_events, (provider, provider_transaction_id) em payments e (provider, provider_dispute_id) em chargebacks — sem eles, a reentrega duplica eventos e a busca por transação pode liquidar o pagamento errado",
    statements: [
      `
      CREATE UNIQUE INDEX IF NOT EXISTS "payment_events_event_idx"
      ON "payment_events" ("provider", "event_id");`,
      `
      CREATE UNIQUE INDEX IF NOT EXISTS "payments_provider_tx_idx"
      ON "payments" ("provider", "provider_transaction_id");`,
      `
      CREATE UNIQUE INDEX IF NOT EXISTS "chargebacks_dispute_idx"
      ON "chargebacks" ("provider", "provider_dispute_id");`,
    ],
  },
  {
    name: "034_banner_alt_mobile",
    description:
      "Banners: texto alternativo obrigatório da arte (image_alt) e upload dedicado para celular (image_mobile_upload_id) — o hero 21:9 espreme o texto em telas estreitas sem uma arte própria",
    statements: [
      `
      ALTER TABLE "banners" ADD COLUMN IF NOT EXISTS "image_alt" varchar(200);`,
      `
      ALTER TABLE "banners" ADD COLUMN IF NOT EXISTS "image_mobile_upload_id" uuid REFERENCES "banner_images"("id") ON DELETE SET NULL;`,
      `
      CREATE INDEX IF NOT EXISTS "banners_image_mobile_upload_idx" ON "banners" ("image_mobile_upload_id");`,
    ],
  },
  {
    name: "035_category_name_accents",
    description:
      "Taxonomia: corrige a acentuação dos nomes de categoria do seed antigo. Cada UPDATE só vale onde o nome ainda é o texto sem acento — slug intacto e renomeação manual do lojista preservada.",
    statements: [
      `UPDATE "categories" SET "name" = 'Armas de Época' WHERE "slug" = 'armas-de-epoca' AND "name" = 'Armas de Epoca';`,
      `UPDATE "categories" SET "name" = 'Pistola a Gás (GBB)' WHERE "slug" = 'pistolas-a-gas-gbb' AND "name" = 'Pistola a Gas (GBB)';`,
      `UPDATE "categories" SET "name" = 'Pistola Elétrica (AEP)' WHERE "slug" = 'pistolas-eletricas-aep' AND "name" = 'Pistola Eletrica (AEP)';`,
      `UPDATE "categories" SET "name" = 'Revólver' WHERE "slug" = 'revolveres-de-airsoft' AND "name" = 'Revolver';`,
      `UPDATE "categories" SET "name" = 'Comunicação' WHERE "slug" = 'comunicacao' AND "name" = 'Comunicacao';`,
      `UPDATE "categories" SET "name" = 'Rádios' WHERE "slug" = 'radios' AND "name" = 'Radios';`,
      `UPDATE "categories" SET "name" = 'Miras e Óptica' WHERE "slug" = 'miras-e-optica' AND "name" = 'Miras e Optica';`,
      `UPDATE "categories" SET "name" = 'Alça e Massa de Mira' WHERE "slug" = 'alca-e-massa-de-mira' AND "name" = 'Alca e Massa de Mira';`,
      `UPDATE "categories" SET "name" = 'Acessórios para Airsoft' WHERE "slug" = 'acessorios-para-airsoft' AND "name" = 'Acessorios para Airsoft';`,
      `UPDATE "categories" SET "name" = 'Munições e Gás' WHERE "slug" = 'municoes-e-gas' AND "name" = 'Municoes e Gas';`,
      `UPDATE "categories" SET "name" = 'Peças Internas Magazines' WHERE "slug" = 'pecas-internas-magazines' AND "name" = 'Pecas Internas Magazines';`,
      `UPDATE "categories" SET "name" = 'Dispositivos Táticos' WHERE "slug" = 'dispositivos-taticos' AND "name" = 'Dispositivos Taticos';`,
      `UPDATE "categories" SET "name" = 'Acessórios para Magazine' WHERE "slug" = 'acessorios-para-magazines' AND "name" = 'Acessorios para Magazine';`,
      `UPDATE "categories" SET "name" = 'Equipamentos Táticos' WHERE "slug" = 'equipamentos-taticos' AND "name" = 'Equipamentos Taticos';`,
      `UPDATE "categories" SET "name" = 'Carabinas e Rifles de Pressão' WHERE "slug" = 'carabinas-e-rifles-de-pressao' AND "name" = 'Carabinas e Rifles de Pressao';`,
      `UPDATE "categories" SET "name" = 'Pistola de Pressão Calibre .50' WHERE "slug" = 'pistolas-calibre-50' AND "name" = 'Pistola de Pressao Calibre .50';`,
      `UPDATE "categories" SET "name" = 'Munição' WHERE "slug" = 'municao' AND "name" = 'Municao';`,
      `UPDATE "categories" SET "name" = 'Munição Calibre .50' WHERE "slug" = 'municao-calibre-50' AND "name" = 'Municao Calibre .50';`,
      `UPDATE "categories" SET "name" = 'Esferas de Aço e Chumbinho' WHERE "slug" = 'esferas-de-aco-e-chumbinho' AND "name" = 'Esferas de Aco e Chumbinho';`,
      `UPDATE "categories" SET "name" = 'Treino e Prática' WHERE "slug" = 'treino-e-pratica' AND "name" = 'Treino e Pratica';`,
      `UPDATE "categories" SET "name" = 'Caixa de Munição' WHERE "slug" = 'caixa-de-municao' AND "name" = 'Caixa de Municao';`,
      `UPDATE "categories" SET "name" = 'Acessórios para Carabina de Pressão' WHERE "slug" = 'acessorios-carabina-de-pressao' AND "name" = 'Acessorios para Carabina de Pressao';`,
      `UPDATE "categories" SET "name" = 'Tratamento e Manutenção' WHERE "slug" = 'tratamento-e-manutencao' AND "name" = 'Tratamento e Manutencao';`,
      `UPDATE "categories" SET "name" = 'Peças Internas de Tiro Esportivo' WHERE "slug" = 'pecas-internas-tiro-esportivo' AND "name" = 'Pecas Internas de Tiro Esportivo';`,
      `UPDATE "categories" SET "name" = 'Óptica e Visada' WHERE "slug" = 'optica-e-visada' AND "name" = 'Optica e Visada';`,
      `UPDATE "categories" SET "name" = 'Binóculos' WHERE "slug" = 'binoculos' AND "name" = 'Binoculos';`,
      `UPDATE "categories" SET "name" = 'Vestuário' WHERE "slug" = 'vestuario' AND "name" = 'Vestuario';`,
      `UPDATE "categories" SET "name" = 'Calças Táticas' WHERE "slug" = 'calcas-taticas' AND "name" = 'Calcas Taticas';`,
      `UPDATE "categories" SET "name" = 'Calças Femininas' WHERE "slug" = 'calcas-femininas' AND "name" = 'Calcas Femininas';`,
      `UPDATE "categories" SET "name" = 'Chapéus e Gorros' WHERE "slug" = 'chapeus-e-gorros' AND "name" = 'Chapeus e Gorros';`,
      `UPDATE "categories" SET "name" = 'Shemags e Lenços' WHERE "slug" = 'shemags-e-lencos' AND "name" = 'Shemags e Lencos';`,
      `UPDATE "categories" SET "name" = 'Proteção' WHERE "slug" = 'protecao' AND "name" = 'Protecao';`,
      `UPDATE "categories" SET "name" = 'Máscaras' WHERE "slug" = 'mascaras' AND "name" = 'Mascaras';`,
      `UPDATE "categories" SET "name" = 'Óculos e Lentes' WHERE "slug" = 'oculos-e-lentes' AND "name" = 'Oculos e Lentes';`,
      `UPDATE "categories" SET "name" = 'Luvas Táticas' WHERE "slug" = 'luvas-taticas' AND "name" = 'Luvas Taticas';`,
      `UPDATE "categories" SET "name" = 'Bolso Médico' WHERE "slug" = 'bolso-medico' AND "name" = 'Bolso Medico';`,
      `UPDATE "categories" SET "name" = 'Porta Acessórios' WHERE "slug" = 'porta-acessorios' AND "name" = 'Porta Acessorios';`,
      `UPDATE "categories" SET "name" = 'Hidratação' WHERE "slug" = 'hidratacao' AND "name" = 'Hidratacao';`,
      `UPDATE "categories" SET "name" = 'Sanguíneos' WHERE "slug" = 'patches-sanguineos' AND "name" = 'Sanguineos';`,
      `UPDATE "categories" SET "name" = 'Adesivos Táticos' WHERE "slug" = 'adesivos-taticos' AND "name" = 'Adesivos Taticos';`,
      `UPDATE "categories" SET "name" = 'Acessórios para Coldres' WHERE "slug" = 'acessorios-para-coldres' AND "name" = 'Acessorios para Coldres';`,
      `UPDATE "categories" SET "name" = 'Calças Jeans' WHERE "slug" = 'calcas-jeans' AND "name" = 'Calcas Jeans';`,
      `UPDATE "categories" SET "name" = 'Acessórios e Utilidades' WHERE "slug" = 'acessorios-e-utilidades' AND "name" = 'Acessorios e Utilidades';`,
      `UPDATE "categories" SET "name" = 'Relógios' WHERE "slug" = 'relogios' AND "name" = 'Relogios';`,
      `UPDATE "categories" SET "name" = 'Itens de Sobrevivência' WHERE "slug" = 'itens-de-sobrevivencia' AND "name" = 'Itens de Sobrevivencia';`,
      `UPDATE "categories" SET "name" = 'Acessórios' WHERE "slug" = 'acessorios-de-camping' AND "name" = 'Acessorios';`,
      `UPDATE "categories" SET "name" = 'Câmeras' WHERE "slug" = 'cameras' AND "name" = 'Cameras';`,
      `UPDATE "categories" SET "name" = 'Peças Internas' WHERE "slug" = 'pecas-internas-de-airsoft' AND "name" = 'Pecas Internas';`,
      `UPDATE "categories" SET "name" = 'Canos de Precisão' WHERE "slug" = 'canos-de-precisao' AND "name" = 'Canos de Precisao';`,
      `UPDATE "categories" SET "name" = 'Peças Internas de Sniper' WHERE "slug" = 'pecas-internas-de-sniper' AND "name" = 'Pecas Internas de Sniper';`,
      `UPDATE "categories" SET "name" = 'Canos de Precisão para Sniper' WHERE "slug" = 'canos-de-precisao-sniper' AND "name" = 'Canos de Precisao para Sniper';`,
      `UPDATE "categories" SET "name" = 'Peças Internas de Pistola' WHERE "slug" = 'pecas-internas-de-pistola' AND "name" = 'Pecas Internas de Pistola';`,
      `UPDATE "categories" SET "name" = 'Canos de Precisão e Cano Externo' WHERE "slug" = 'canos-de-precisao-pistola' AND "name" = 'Canos de Precisao e Cano Externo';`,
      `UPDATE "categories" SET "name" = 'Manutenção' WHERE "slug" = 'manutencao' AND "name" = 'Manutencao';`,
    ],
  },
  {
    name: "037_audit_logs_texto",
    description:
      "Alinha audit_logs com o schema do Drizzle e com produção: entity_id vira varchar(64) (o rastro de 'Dados da loja', provedor, regra de fraude e watchlist não tem UUID) e before_json/after_json viram text (o runtime grava JSON serializado). Sem isto, qualquer banco criado por migrations quebrava com 500 ao salvar uma configuração — 'invalid input syntax for type uuid'.",
    statements: [
      `ALTER TABLE "audit_logs" ALTER COLUMN "entity_id" TYPE varchar(64) USING "entity_id"::text;`,
      `ALTER TABLE "audit_logs" ALTER COLUMN "before_json" TYPE text USING "before_json"::text;`,
      `ALTER TABLE "audit_logs" ALTER COLUMN "after_json" TYPE text USING "after_json"::text;`,
      `ALTER TABLE "audit_logs" ALTER COLUMN "action" TYPE varchar(80);`,
      `ALTER TABLE "audit_logs" ALTER COLUMN "entity" TYPE varchar(60);`,
    ],
  },
  {
    name: "038_banner_exibicao",
    description:
      "Palco controlado do hero: modo de exibição por banner (fit contain/cover com ponto focal) e tamanho real da arte enviada (image_width/image_height). Aditivo: banners existentes ganham 'contain' em 50/50 e tamanho nulo (a loja mede em runtime, como antes) até serem re-salvos.",
    statements: [
      `ALTER TABLE "banners" ADD COLUMN IF NOT EXISTS "fit" varchar(16) NOT NULL DEFAULT 'contain';`,
      `ALTER TABLE "banners" ADD COLUMN IF NOT EXISTS "focal_x" integer NOT NULL DEFAULT 50;`,
      `ALTER TABLE "banners" ADD COLUMN IF NOT EXISTS "focal_y" integer NOT NULL DEFAULT 50;`,
      `ALTER TABLE "banners" ADD COLUMN IF NOT EXISTS "image_width" integer;`,
      `ALTER TABLE "banners" ADD COLUMN IF NOT EXISTS "image_height" integer;`,
    ],
  },
  {
    name: "039_products_brand_idx",
    description:
      "Índice em products.brand_id: o filtro de marca do catálogo e o GROUP BY de contagem por marca de /api/store/brands varriam a tabela inteira para localizar os produtos (regra query-missing-indexes do supabase-postgres-best-practices). Aditivo e idempotente.",
    statements: [
      `
      CREATE INDEX IF NOT EXISTS "products_brand_idx"
      ON "products" ("brand_id");`,
    ],
  },
  {
    name: "040_variant_dimensions",
    description:
      "Dimensões da embalagem por variante (cm) para CAT-01: o legado guardava peso/dimensões por produto e a importação só trouxe peso — as colunas nascem nulas e são preenchidas pelo backfill a partir das fichas do site antigo. Aditivo e idempotente.",
    statements: [
      `ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "length_cm" integer;`,
      `ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "width_cm" integer;`,
      `ALTER TABLE "product_variants" ADD COLUMN IF NOT EXISTS "height_cm" integer;`,
    ],
  },
  {
    name: "041_orders_invoice",
    description:
      "NF-e manual por pedido (PED-06): chave de acesso (44 dígitos) e URL da nota emitida fora do sistema, anexadas ao pedido pelo admin e visíveis ao cliente. Aditivo e idempotente; pedidos antigos nascem nulos.",
    statements: [
      `ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "invoice_key" varchar(44);`,
      `ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "invoice_url" text;`,
    ],
  },
  {
    name: "042_product_reviews",
    description:
      "Avaliações de compradores (PDP-04): nascem pendentes de moderação, uma por cliente/produto, sempre ligadas a um pedido entregue. Só aprovado aparece na loja.",
    statements: [
      `
      CREATE TABLE IF NOT EXISTS "product_reviews" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
        "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
        "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE,
        "rating" integer NOT NULL,
        "title" varchar(120),
        "body" text NOT NULL,
        "status" varchar(20) NOT NULL DEFAULT 'pendente',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "moderated_at" timestamptz,
        "moderated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL
      );`,
      `
      CREATE UNIQUE INDEX IF NOT EXISTS "product_reviews_customer_product_idx"
      ON "product_reviews" ("customer_id", "product_id");`,
      `
      CREATE INDEX IF NOT EXISTS "product_reviews_product_status_idx"
      ON "product_reviews" ("product_id", "status");`,
    ],
  },
  {
    name: "043_cart_reminders",
    description:
      "Carrinho abandonado (CAR-06): carimbos do lembrete de 1h/24h para nunca reenviar; índice parcial para a varredura de carrinhos de clientes parados.",
    statements: [
      `ALTER TABLE "carts" ADD COLUMN IF NOT EXISTS "reminder_1h_at" timestamptz;`,
      `ALTER TABLE "carts" ADD COLUMN IF NOT EXISTS "reminder_24h_at" timestamptz;`,
      `
      CREATE INDEX IF NOT EXISTS "carts_abandoned_idx"
      ON "carts" ("updated_at") WHERE "customer_id" IS NOT NULL;`,
    ],
  },
  {
    name: "044_product_questions",
    description:
      "Perguntas e respostas na página do produto (PDP-08): nascem pendentes de moderação; só aprovada aparece na loja, com a resposta da equipe quando houver.",
    statements: [
      `
      CREATE TABLE IF NOT EXISTS "product_questions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
        "customer_id" uuid NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
        "question" text NOT NULL,
        "answer" text,
        "answered_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
        "answered_at" timestamptz,
        "status" varchar(20) NOT NULL DEFAULT 'pendente',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "moderated_at" timestamptz,
        "moderated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL
      );`,
      `
      CREATE INDEX IF NOT EXISTS "product_questions_product_status_idx"
      ON "product_questions" ("product_id", "status");`,
    ],
  },
  {
    name: "045_customer_token_version",
    description:
      "Revogação de JWT de cliente no reset de senha: coluna token_version incrementada a cada reset; login embute o valor atual e a verificação confere (tokens antigos sem o claim valem como 0).",
    statements: [
      `ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "token_version" integer NOT NULL DEFAULT 0;`,
    ],
  },
  {
    name: "046_fk_indexes",
    description:
      "Índices nas FKs que estavam sem cobertura (auditoria de schema): lookups por pedido/cliente/ator em reviews, perguntas, drafts e tabelas de auditoria/fraude. Idempotente; aplicado também cirurgicamente em produção.",
    statements: [
      `CREATE INDEX IF NOT EXISTS "product_reviews_order_id_idx" ON "product_reviews" ("order_id");`,
      `CREATE INDEX IF NOT EXISTS "product_reviews_moderated_by_idx" ON "product_reviews" ("moderated_by");`,
      `CREATE INDEX IF NOT EXISTS "product_questions_customer_id_idx" ON "product_questions" ("customer_id");`,
      `CREATE INDEX IF NOT EXISTS "product_questions_answered_by_idx" ON "product_questions" ("answered_by");`,
      `CREATE INDEX IF NOT EXISTS "product_questions_moderated_by_idx" ON "product_questions" ("moderated_by");`,
      `CREATE INDEX IF NOT EXISTS "ai_drafts_product_id_idx" ON "ai_drafts" ("product_id");`,
      `CREATE INDEX IF NOT EXISTS "admin_invites_created_by_idx" ON "admin_invites" ("created_by");`,
      `CREATE INDEX IF NOT EXISTS "inventory_movements_user_id_idx" ON "inventory_movements" ("user_id");`,
      `CREATE INDEX IF NOT EXISTS "order_status_history_actor_user_id_idx" ON "order_status_history" ("actor_user_id");`,
      `CREATE INDEX IF NOT EXISTS "refunds_requested_by_user_id_idx" ON "refunds" ("requested_by_user_id");`,
      `CREATE INDEX IF NOT EXISTS "fraud_assessments_reviewed_by_user_id_idx" ON "fraud_assessments" ("reviewed_by_user_id");`,
      `CREATE INDEX IF NOT EXISTS "fraud_review_events_reviewer_id_idx" ON "fraud_review_events" ("reviewer_id");`,
      `CREATE INDEX IF NOT EXISTS "watchlist_added_by_user_id_idx" ON "watchlist" ("added_by_user_id");`,
      `CREATE INDEX IF NOT EXISTS "chargeback_evidence_added_by_user_id_idx" ON "chargeback_evidence" ("added_by_user_id");`,
      `CREATE INDEX IF NOT EXISTS "gateway_configs_updated_by_user_id_idx" ON "gateway_configs" ("updated_by_user_id");`,
      `CREATE INDEX IF NOT EXISTS "product_change_history_actor_user_id_idx" ON "product_change_history" ("actor_user_id");`,
    ],
  },
  {
    name: "047_fk_indexes_leading",
    description:
      "Índices nas FKs que só apareciam como membro não-líder de índice composto (variant_id em cart_items; related/compatible product_id): apaga por produto/variante sem seq-scan. Os demais índices desta família já vivem nos steps antigos (declarados no schema no mesmo pacote).",
    statements: [
      `CREATE INDEX IF NOT EXISTS "cart_items_variant_id_idx" ON "cart_items" ("variant_id");`,
      `CREATE INDEX IF NOT EXISTS "related_products_related_product_id_idx" ON "related_products" ("related_product_id");`,
      `CREATE INDEX IF NOT EXISTS "compatible_products_compatible_product_id_idx" ON "compatible_products" ("compatible_product_id");`,
    ],
  },
];

/**
 * Coordenador: executa os passos sob advisory lock, com ledger, checksum e
 * recuperação de interrupções. Assinatura preservada — todos os chamadores
 * (boot, seed, CLIs, testes) continuam válidos.
 */
export async function migrate(db: Db): Promise<MigrationRunSummary> {
  return runMigrationSteps(db, MIGRATION_STEPS);
}

/**
 * CLI: `npm run db:migrate` (ou `npm run db:migrate -w @airsoft/api`).
 *
 * Aplica os passos no banco apontado por DATABASE_URL (ou PGlite local, se
 * DATABASE_URL estiver vazio). Passa pelo mesmo motor do boot — advisory lock,
 * ledger, checksum, recuperação — sem caminho paralelo.
 *
 * Em PRODUÇÃO este comando é recusado: o schema é aplicado pelo bootstrap
 * autorizado (npm run db:bootstrap), que roda as mesmas migrations com o
 * papel DDL, aplica os dados reais de operação e concede os grants do papel
 * de runtime.
 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const nodeEnv = (process.env.NODE_ENV ?? "development").trim().toLowerCase();
  if (nodeEnv === "production") {
    console.error(
      "db:migrate recusado em produção (NODE_ENV=production). " +
        "Em produção o schema é aplicado pelo bootstrap autorizado: " +
        "npm run db:bootstrap (papel DDL, advisory lock + ledger).",
    );
    process.exit(1);
  }

  const { getDb, closeDb, assertSessionScopeSafe } = await import("./index.js");
  // Advisory lock de sessão: em transaction mode (6543) o backend pode trocar
  // entre comandos e dois migradores rodariam ao mesmo tempo.
  if (process.env.DATABASE_URL) {
    assertSessionScopeSafe(process.env.DATABASE_URL, "db:migrate (migrations)");
  }
  const db = await getDb();
  try {
    const summary = await migrate(db);
    console.log(
      `Migrations concluídas em ${summary.durationMs}ms — ` +
        `aplicadas: ${summary.applied.length}, ignoradas: ${summary.skipped.length}, ` +
        `recuperadas: ${summary.recovered.length}`,
    );
    for (const name of summary.applied) console.log(`  + ${name}`);
    for (const name of summary.recovered) console.log(`  ~ ${name} (recuperado)`);
  } finally {
    await closeDb();
  }
}
