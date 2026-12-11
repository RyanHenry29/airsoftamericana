"use client";

// language: TSX, file: apps/admin/src/app/(panel)/gateways/page.tsx, target: Next.js 16 admin
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clipboard,
  CreditCard,
  Eye,
  EyeOff,
  KeyRound,
  Landmark,
  Loader2,
  Plug,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Wallet,
  type LucideIcon,
} from "lucide-react";

const PROVIDER_ICONS: Record<ProviderId, LucideIcon> = {
  mercadopago: Wallet,
  pagbank: Landmark,
  cielo: CreditCard,
};
import { adminJson, messageOf } from "../../../lib/api";
import { useGateRedirect } from "../../../lib/useGate";
import {
  GENERIC_CREDENTIAL_FIELDS,
  METHOD_LABELS,
  PROVIDERS,
  credentialsForSave,
  formForGateway,
  genericCredentialsForSave,
  initialCredentials,
  initialGenericCredentials,
  isSpecializedProvider,
  validateGateway,
  validateGenericGateway,
  type CredentialField,
  type Gateway,
  type GatewayForm,
  type PaymentMethod,
  type Provider,
  type ProviderId,
} from "./gateway-config";
import styles from "./gateways.module.css";

type SwitchProps = {
  id: string;
  checked: boolean;
  title: string;
  description: string;
  onChange: (checked: boolean) => void;
};

function OptionSwitch({ id, checked, title, description, onChange }: SwitchProps) {
  return (
    <label className={styles.option} htmlFor={id}>
      <span className={styles.switchControl}>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className={styles.switchTrack} aria-hidden="true"><span /></span>
      </span>
      <span className={styles.optionCopy}>
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
    </label>
  );
}

type CredentialInputProps = {
  providerId: string;
  field: CredentialField;
  value: string;
  hasSavedCredentials: boolean;
  revealed: boolean;
  onReveal: () => void;
  onChange: (value: string) => void;
};

function CredentialInput({
  providerId,
  field,
  value,
  hasSavedCredentials,
  revealed,
  onReveal,
  onChange,
}: CredentialInputProps) {
  const id = `${providerId}-${field.key}`;
  const hintId = `${id}-hint`;

  if (field.kind === "text") {
    return (
      <div className={styles.credentialField}>
        <label htmlFor={id}>{field.label}</label>
        <input
          id={id}
          className={styles.select}
          type="text"
          value={value}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={hintId}
          placeholder={field.key === "baseUrl" ? "https://api.provedor.com" : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        <p id={hintId}>{field.hint}</p>
      </div>
    );
  }

  if (field.kind === "select") {
    return (
      <div className={styles.credentialField}>
        <label htmlFor={id}>{field.label}</label>
        <select
          id={id}
          className={styles.select}
          value={value}
          aria-describedby={hintId}
          onChange={(event) => onChange(event.target.value)}
        >
          {field.options?.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
        <p id={hintId}>{field.hint}</p>
      </div>
    );
  }

  return (
    <div className={styles.credentialField}>
      <label htmlFor={id}>{field.label}</label>
      <div className={styles.secretInput}>
        <input
          id={id}
          type={revealed ? "text" : "password"}
          value={value}
          autoComplete="new-password"
          spellCheck={false}
          aria-describedby={hintId}
          placeholder={hasSavedCredentials ? "Vazio mantém a credencial atual" : "Obrigatório para ativar"}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          onClick={onReveal}
          aria-label={`${revealed ? "Ocultar" : "Exibir"} ${field.label}`}
          title={`${revealed ? "Ocultar" : "Exibir"} ${field.label}`}
        >
          {revealed ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      </div>
      <p id={hintId}>{field.hint}</p>
    </div>
  );
}

function LoadingRows() {
  return (
    <div className={styles.providerList} aria-label="Carregando provedores" role="status">
      {[0, 1, 2].map((item) => (
        <div className={styles.skeletonRow} key={item}>
          <span className={styles.skeletonMark} />
          <span className={styles.skeletonCopy}><i /><i /><i /></span>
          <span className={styles.skeletonButton} />
        </div>
      ))}
    </div>
  );
}

type IntegrationsHealth = {
  generatedAt: string;
  integrations: {
    database: { status: string; detail: string };
    gateway: { status: string; detail: string; enabledProviders: string[]; registeredAdapters: string[]; credentialFailures: Array<{ provider: string; reason: string }> };
    email: { status: string; detail: string };
    shipping: { status: string; detail: string };
  };
};

function integrationStatusClass(status: string) {
  if (status === "ok") return styles.statusActive;
  if (status === "degraded") return styles.credentialsMissing;
  return styles.integrationBad;
}

function integrationStatusLabel(status: string): string {
  if (status === "ok") return "Operante";
  if (status === "degraded") return "Degradado";
  return "Falha";
}

function formatUpdatedAt(value?: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export default function GatewaysPage() {
  const [items, setItems] = useState<Gateway[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [loadError, setLoadError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<ProviderId | null>(null);
  const [edit, setEdit] = useState<ProviderId | null>(null);
  const [form, setForm] = useState<GatewayForm>(() => formForGateway(PROVIDERS[0]!));
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState<string | null>(null);
  const [origin, setOrigin] = useState("");
  const [genericEditing, setGenericEditing] = useState<string | null>(null);
  const [genericSlug, setGenericSlug] = useState("");
  const [genericForm, setGenericForm] = useState<GatewayForm>(() => ({
    enabled: false,
    isDefault: false,
    methods: ["pix"],
    captureAfterReview: false,
    require3ds: false,
    pixDiscountPercent: 0,
  }));
  const [genericCreds, setGenericCreds] = useState<Record<string, string>>(() => initialGenericCredentials());
  const [genericError, setGenericError] = useState("");
  const [genericBusy, setGenericBusy] = useState(false);
  const [integrations, setIntegrations] = useState<IntegrationsHealth | null>(null);
  useGateRedirect(failure);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const load = useCallback(async (initial = false) => {
    if (initial) setLoading(true);
    else setRefreshing(true);
    setLoadError("");
    try {
      const payload = await adminJson<{ items?: Gateway[] }>("/api/admin/gateways");
      setItems(Array.isArray(payload.items) ? payload.items : []);
      try {
        const health = (await adminJson("/api/admin/integrations/health")) as IntegrationsHealth;
        setIntegrations(health);
      } catch {
        // Diagnóstico opcional (ADM-06): a tela segue sem ele se a API antiga não responder.
        setIntegrations(null);
      }
      setFailure(null);
    } catch (error) {
      setFailure(error);
      setLoadError(messageOf(error, "Não foi possível carregar os provedores."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  useEffect(() => {
    if (!copied) return;
    const timeout = window.setTimeout(() => setCopied(null), 2400);
    return () => window.clearTimeout(timeout);
  }, [copied]);

  const byProvider = useCallback(
    (provider: ProviderId) => items.find((item) => item.provider === provider),
    [items],
  );

  const genericItems = useMemo(
    () => items.filter((item) => !isSpecializedProvider(item.provider)),
    [items],
  );

  const summary = useMemo(() => {
    const active = items.filter((item) => item.enabled);
    const defaultItem = active.find((item) => item.isDefault);
    return {
      activeCount: active.length,
      totalProviders: PROVIDERS.length + genericItems.length,
      credentialsCount: items.filter((item) => item.hasCredentials).length,
      defaultLabel: defaultItem
        ? PROVIDERS.find((provider) => provider.id === defaultItem.provider)?.label ?? defaultItem.provider
        : "Não definido",
      activeWithoutCredentials: active.some((item) => !item.hasCredentials),
    };
  }, [items, genericItems.length]);

  function openEdit(provider: Provider) {
    const gateway = byProvider(provider.id);
    setEdit(provider.id);
    setForm(formForGateway(provider, gateway));
    setCredentials(initialCredentials(provider));
    setRevealed({});
    setCopied(null);
    setFormError("");
    setNotice("");
  }

  function closeEdit() {
    setEdit(null);
    setFormError("");
    setCopied(null);
  }

  function toggleMethod(method: PaymentMethod) {
    const selected = form.methods.includes(method);
    const methods = selected
      ? form.methods.filter((item) => item !== method)
      : [...form.methods, method];
    setForm({
      ...form,
      methods,
      require3ds: method === "cartao" && selected ? false : form.require3ds,
      captureAfterReview: method === "cartao" && selected ? false : form.captureAfterReview,
    });
  }

  async function copyWebhook(provider: Provider) {
    setFormError("");
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/api/webhooks/${provider.id}`);
      setCopied(provider.id);
    } catch {
      setFormError("Não foi possível copiar a URL. Selecione e copie o endereço exibido.");
    }
  }

  async function save(event: React.FormEvent, provider: Provider) {
    event.preventDefault();
    if (busy) return;
    const gateway = byProvider(provider.id);
    const validation = validateGateway(provider, form, credentials, gateway?.hasCredentials ?? false);
    if (validation) {
      setFormError(validation);
      return;
    }

    setBusy(provider.id);
    setFormError("");
    setNotice("");
    try {
      const nextCredentials = credentialsForSave(provider, credentials);
      const payload = await adminJson<{ gateway: Gateway }>(`/api/admin/gateways/${provider.id}`, {
        method: "PUT",
        body: JSON.stringify({
          ...form,
          ...(nextCredentials ? { credentials: nextCredentials } : {}),
        }),
      });
      if (payload.gateway) {
        setItems((current) => [
          ...current.filter((item) => item.provider !== provider.id),
          payload.gateway,
        ]);
      }
      setNotice(`${provider.label} atualizado. A configuração já está registrada no servidor.`);
      closeEdit();
      await load(false);
    } catch (error) {
      setFailure(error);
      setFormError(messageOf(error, "Não foi possível salvar o provedor."));
    } finally {
      setBusy(null);
    }
  }

  const genericExisting =
    genericEditing && genericEditing !== "__new__"
      ? items.find((item) => item.provider === genericEditing)
      : undefined;

  function openGenericNew() {
    setGenericSlug("");
    setGenericForm({
      enabled: false,
      isDefault: false,
      methods: ["pix"],
      captureAfterReview: false,
      require3ds: false,
      pixDiscountPercent: 0,
    });
    setGenericCreds(initialGenericCredentials());
    setGenericError("");
    setGenericEditing("__new__");
    setEdit(null);
  }

  function openGenericEdit(item: Gateway) {
    setGenericSlug(item.provider);
    setGenericForm({
      enabled: item.enabled,
      isDefault: item.isDefault,
      methods: (item.methods ?? []).filter(
        (method): method is PaymentMethod =>
          method === "pix" || method === "cartao" || method === "boleto",
      ),
      captureAfterReview: false,
      require3ds: false,
      pixDiscountPercent: item.pixDiscountPercent ?? 0,
    });
    setGenericCreds(initialGenericCredentials());
    setGenericError("");
    setGenericEditing(item.provider);
    setEdit(null);
  }

  function closeGenericEditor() {
    setGenericEditing(null);
    setGenericError("");
    setGenericSlug("");
    setGenericCreds(initialGenericCredentials());
    setGenericForm({
      enabled: false,
      isDefault: false,
      methods: [],
      captureAfterReview: false,
      require3ds: false,
      pixDiscountPercent: 0,
    });
  }

  function toggleGenericMethod(method: PaymentMethod) {
    setGenericForm((current) => ({
      ...current,
      methods: current.methods.includes(method)
        ? current.methods.filter((item) => item !== method)
        : [...current.methods, method],
    }));
  }

  async function saveGeneric(event: React.FormEvent) {
    event.preventDefault();
    const slug = genericSlug.trim();
    const validation = validateGenericGateway({
      slug,
      enabled: genericForm.enabled,
      isDefault: genericForm.isDefault,
      methods: genericForm.methods,
      credentials: genericCreds,
      hasCredentials: genericExisting?.hasCredentials ?? false,
    });
    if (validation) {
      setGenericError(validation);
      return;
    }
    setGenericBusy(true);
    setGenericError("");
    try {
      const nextCredentials = genericCredentialsForSave(genericCreds);
      const payload = await adminJson<{ gateway: Gateway }>(`/api/admin/gateways/${encodeURIComponent(slug)}`, {
        method: "PUT",
        body: JSON.stringify({
          enabled: genericForm.enabled,
          isDefault: genericForm.isDefault,
          methods: genericForm.methods,
          captureAfterReview: false,
          require3ds: false,
          ...(nextCredentials ? { credentials: nextCredentials } : {}),
        }),
      });
      if (payload.gateway) {
        const saved = payload.gateway;
        setItems((current) =>
          current.some((item) => item.provider === saved.provider)
            ? current.map((item) => (item.provider === saved.provider ? saved : item))
            : [...current, saved],
        );
      }
      setNotice(`Gateway personalizado “${slug}” salvo.`);
      closeGenericEditor();
      await load(false);
    } catch (e) {
      setFailure(e);
      setGenericError(messageOf(e, "Falha ao salvar gateway personalizado."));
    } finally {
      setGenericBusy(false);
    }
  }

  async function copyGenericWebhook(slug: string) {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/api/webhooks/${slug}`);
      setCopied(`generic:${slug}`);
    } catch {
      setCopied(null);
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headingCopy}>
          <p className={styles.breadcrumb}>Financeiro <span>/</span> Recebimentos</p>
          <h1>Recebimentos</h1>
          <p className={styles.subtitle}>
            Defina provedores, métodos aceitos e regras de captura. As credenciais são cifradas no servidor e não voltam a ser exibidas.
          </p>
        </div>
        <button
          type="button"
          className={styles.refreshButton}
          onClick={() => void load(false)}
          disabled={loading || refreshing || busy !== null}
          aria-busy={refreshing}
        >
          <RefreshCw size={16} className={refreshing ? styles.spin : undefined} aria-hidden />
          {refreshing ? "Atualizando" : "Atualizar status"}
        </button>
      </header>

      {!loading ? (
        <dl className={styles.summary} aria-label="Resumo dos recebimentos">
          <div><dt>Provedor padrão</dt><dd>{summary.defaultLabel}</dd></div>
          <div><dt>Provedores ativos</dt><dd>{summary.activeCount}</dd></div>
          <div><dt>Com credenciais</dt><dd>{summary.credentialsCount}</dd></div>
        </dl>
      ) : null}

      {!loading && integrations ? (
        <section className={styles.providerList} aria-labelledby="integrations-title">
          <div className={styles.genericHeader} style={{ padding: "1rem 1.5rem 0" }}>
            <div>
              <h2 id="integrations-title">Saúde das integrações</h2>
              <p>Gateway, e-mail e frete — atualizado em {formatUpdatedAt(integrations.generatedAt) ?? "agora"}.</p>
            </div>
          </div>
          <div className={styles.integrationRows}>
            {(
              [
                ["Banco de dados", integrations.integrations.database],
                ["Gateway de pagamento", integrations.integrations.gateway],
                ["E-mail transacional", integrations.integrations.email],
                ["Frete (Melhor Envio)", integrations.integrations.shipping],
              ] as const
            ).map(([label, info]) => (
              <div className={styles.integrationRow} key={label}>
                <strong>{label}</strong>
                <span className={integrationStatusClass(info.status)}>{integrationStatusLabel(info.status)}</span>
                <small>{info.detail}</small>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {notice ? (
        <div className={`${styles.notice} ${styles.noticeSuccess}`} role="status">
          <CheckCircle2 size={19} aria-hidden />
          <p>{notice}</p>
          <button type="button" onClick={() => setNotice("")} aria-label="Fechar confirmação">Fechar</button>
        </div>
      ) : null}

      {loadError && items.length > 0 ? (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
          <AlertCircle size={19} aria-hidden />
          <p>{loadError}</p>
          <button type="button" onClick={() => void load(false)}>Tentar novamente</button>
        </div>
      ) : null}

      {!loading && summary.activeCount === 0 && !loadError ? (
        <aside className={styles.setupCallout}>
          <ShieldCheck size={22} aria-hidden />
          <div>
            <strong>Nenhum provedor está ativo</strong>
            <p>Configure as credenciais e ative ao menos um provedor para liberar o recebimento no checkout.</p>
          </div>
        </aside>
      ) : null}

      {!loading && summary.activeWithoutCredentials ? (
        <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
          <AlertCircle size={19} aria-hidden />
          <p>Existe provedor ativo sem credenciais. Revise a configuração antes de receber pedidos.</p>
        </div>
      ) : null}

      {loading ? <LoadingRows /> : null}

      {!loading && loadError && items.length === 0 ? (
        <section className={styles.errorState} role="alert">
          <AlertCircle size={26} aria-hidden />
          <h2>Não foi possível consultar os provedores</h2>
          <p>{loadError}</p>
          <button type="button" className={styles.primaryButton} onClick={() => void load(true)}>
            <RefreshCw size={16} aria-hidden /> Tentar novamente
          </button>
        </section>
      ) : null}

      {!loading && !(loadError && items.length === 0) ? (
        <div className={styles.genericBlock}>
          <div className={styles.genericHeader}>
            <div>
              <h2>Gateway personalizado</h2>
              <p>
                Qualquer provedor HTTP configurável: URL base, caminhos da API e credenciais ficam cifrados no
                servidor. Confira antes, por escrito, se o provedor aceita vender réplicas de airsoft.
              </p>
            </div>
            {genericEditing === null && genericItems.length > 0 ? (
              <button type="button" className={styles.primaryButton} onClick={openGenericNew} disabled={busy !== null}>
                Adicionar gateway personalizado
              </button>
            ) : null}
          </div>

          <div className={styles.providerList}>
            {genericItems.map((item) => {
              const isGenericEdit = genericEditing === item.provider;
              const configuredMethods = (["pix", "cartao", "boleto"] as PaymentMethod[]).filter((method) =>
                item.methods?.includes(method),
              );
              const updatedAt = formatUpdatedAt(item.updatedAt);
              return (
                <section className={styles.provider} key={item.provider} aria-labelledby={`generic-${item.provider}-title`}>
                  <div className={styles.providerTop}>
                    <div className={styles.providerIdentity}>
                      <span className={styles.providerMark} aria-hidden="true"><Plug size={18} strokeWidth={1.8} /></span>
                      <div>
                        <div className={styles.providerTitleLine}>
                          <h2 id={`generic-${item.provider}-title`}>{item.provider}</h2>
                          {item.isDefault && item.enabled ? <span className={styles.defaultLabel}>Padrão da loja</span> : null}
                        </div>
                        <p>Gateway genérico — chamadas HTTP configuradas pelo lojista.</p>
                        <div className={styles.statusLine}>
                          <span className={item.enabled ? styles.statusActive : styles.statusInactive}>
                            <i aria-hidden="true" />{item.enabled ? "Ativo" : "Inativo"}
                          </span>
                          <span className={item.hasCredentials ? styles.credentialsSaved : styles.credentialsMissing}>
                            {item.hasCredentials ? "Credenciais salvas" : "Credenciais pendentes"}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className={styles.providerMethods}>
                      <span>Métodos configurados</span>
                      {configuredMethods.length > 0 ? (
                        <ul>
                          {configuredMethods.map((method) => (
                            <li key={method}><Check size={13} aria-hidden />{METHOD_LABELS[method]}</li>
                          ))}
                        </ul>
                      ) : <strong>Nenhum método selecionado</strong>}
                      {updatedAt ? <small>Atualizado em {updatedAt}</small> : null}
                    </div>
                    <button
                      type="button"
                      className={isGenericEdit ? styles.configureButtonOpen : styles.configureButton}
                      onClick={() => (isGenericEdit ? closeGenericEditor() : openGenericEdit(item))}
                      aria-expanded={isGenericEdit}
                      aria-controls="generic-settings"
                    >
                      <Settings2 size={16} aria-hidden />
                      {isGenericEdit ? "Fechar" : "Configurar"}
                      <ChevronDown size={15} className={isGenericEdit ? styles.chevronOpen : undefined} aria-hidden />
                    </button>
                  </div>
                </section>
              );
            })}

            {genericItems.length === 0 && genericEditing === null ? (
              <section className={styles.provider} aria-labelledby="generic-add-title">
                <div className={styles.providerTop}>
                  <div className={styles.providerIdentity}>
                    <span className={styles.providerMark} aria-hidden="true"><Plug size={18} strokeWidth={1.8} /></span>
                    <div>
                      <div className={styles.providerTitleLine}>
                        <h2 id="generic-add-title">Outro gateway (personalizado)</h2>
                      </div>
                      <p>Conecte qualquer outro provedor HTTP: URL base, caminhos da API e credenciais cifradas no servidor.</p>
                      <div className={styles.statusLine}>
                        <span className={styles.credentialsMissing}><i aria-hidden="true" />Nenhum cadastrado</span>
                      </div>
                    </div>
                  </div>
                  <button type="button" className={styles.configureButton} onClick={openGenericNew} disabled={busy !== null}>
                    <Settings2 size={16} aria-hidden /> Adicionar
                  </button>
                </div>
              </section>
            ) : null}

            {genericEditing !== null ? (
              <form id="generic-settings" className={styles.settingsForm} onSubmit={(event) => void saveGeneric(event)}>
                <div className={styles.formIntro}>
                  <div>
                    <span>Gateway genérico (PAG-01)</span>
                    <h3>{genericExisting ? genericExisting.provider : "Novo gateway personalizado"}</h3>
                  </div>
                  <p>Revise operação, conexão e credenciais antes de salvar.</p>
                </div>

                <div className={styles.formGrid}>
                  <fieldset className={styles.formSection}>
                    <legend>Operação no checkout</legend>
                    <div className={styles.credentialField}>
                      <label htmlFor="generic-slug">Identificador do provedor</label>
                      <input
                        id="generic-slug"
                        className={styles.select}
                        type="text"
                        value={genericSlug}
                        disabled={genericEditing !== "__new__"}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="ex.: meu_gateway"
                        onChange={(event) => setGenericSlug(event.target.value.toLowerCase())}
                      />
                      <p>Minúsculas, números, hífen ou underscore. Vira a URL de webhook abaixo.</p>
                    </div>
                    <OptionSwitch
                      id="generic-enabled"
                      checked={genericForm.enabled}
                      title="Provedor ativo"
                      description="Permite que o adaptador seja escolhido para novas cobranças."
                      onChange={(enabled) => setGenericForm({ ...genericForm, enabled, isDefault: enabled ? genericForm.isDefault : false })}
                    />
                    <OptionSwitch
                      id="generic-default"
                      checked={genericForm.isDefault}
                      title="Usar como padrão"
                      description="Tem prioridade sobre os demais provedores ativos."
                      onChange={(isDefault) => setGenericForm({ ...genericForm, isDefault, enabled: isDefault || genericForm.enabled })}
                    />
                    <div className={styles.methodsField}>
                      <span className={styles.fieldLabel}>Métodos aceitos</span>
                      <div className={styles.methodChoices}>
                        {(["pix", "cartao", "boleto"] as PaymentMethod[]).map((method) => (
                          <label key={method}>
                            <input
                              type="checkbox"
                              checked={genericForm.methods.includes(method)}
                              onChange={() => toggleGenericMethod(method)}
                            />
                            <span>{METHOD_LABELS[method]}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </fieldset>

                  <fieldset className={styles.formSection}>
                    <legend>Notificações do provedor</legend>
                    <div className={styles.webhookField}>
                      <span className={styles.fieldLabel}>URL para notificações do provedor</span>
                      <code>{`${origin}/api/webhooks/${genericSlug.trim() || "seu-provedor"}`}</code>
                      <button
                        type="button"
                        onClick={() => void copyGenericWebhook(genericSlug.trim())}
                        disabled={!genericSlug.trim()}
                      >
                        {copied === `generic:${genericSlug.trim()}` ? <Check size={15} aria-hidden /> : <Clipboard size={15} aria-hidden />}
                        {copied === `generic:${genericSlug.trim()}` ? "URL copiada" : "Copiar URL do webhook"}
                      </button>
                      <small>
                        O adaptador genérico confirma cada pagamento consultando o provedor (nunca aprova só pelo
                        aviso). Mapeamentos avançados de campos podem ser ajustados pela API de gateways.
                      </small>
                    </div>
                  </fieldset>
                </div>

                <fieldset className={styles.credentialsSection}>
                  <legend><KeyRound size={17} aria-hidden /> Conexão e credenciais</legend>
                  <div className={styles.credentialsNotice}>
                    <ShieldCheck size={18} aria-hidden />
                    <p>
                      {genericExisting?.hasCredentials
                        ? "Deixe URL base e chave vazias para manter as credenciais atuais. Para substituir, preencha as duas juntas — campos opcionais vazios são apagados na substituição."
                        : "Preencha URL base e chave de API. Os valores são enviados uma única vez, cifrados e nunca retornam para esta tela."}
                    </p>
                  </div>
                  <div className={styles.credentialsGrid}>
                    {GENERIC_CREDENTIAL_FIELDS.map((field) => (
                      <CredentialInput
                        key={field.key}
                        providerId="generic"
                        field={field}
                        value={genericCreds[field.key] ?? ""}
                        hasSavedCredentials={genericExisting?.hasCredentials ?? false}
                        revealed={Boolean(revealed[`generic-${field.key}`])}
                        onReveal={() => setRevealed((current) => ({
                          ...current,
                          [`generic-${field.key}`]: !current[`generic-${field.key}`],
                        }))}
                        onChange={(value) => setGenericCreds((current) => ({ ...current, [field.key]: value }))}
                      />
                    ))}
                  </div>
                </fieldset>

                {genericError ? (
                  <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
                    <AlertCircle size={19} aria-hidden /><p>{genericError}</p>
                  </div>
                ) : null}

                <div className={styles.formActions}>
                  <p>As alterações entram em vigor somente após a confirmação do servidor.</p>
                  <div>
                    <button type="button" className={styles.cancelButton} onClick={closeGenericEditor} disabled={genericBusy}>
                      Cancelar
                    </button>
                    <button type="submit" className={styles.primaryButton} disabled={genericBusy || busy !== null}>
                      {genericBusy ? <Loader2 size={17} className={styles.spin} aria-hidden /> : <Check size={17} aria-hidden />}
                      {genericBusy ? "Salvando gateway" : "Salvar gateway personalizado"}
                    </button>
                  </div>
                </div>
              </form>
            ) : null}
          </div>
        </div>
      ) : null}
{!loading && !(loadError && items.length === 0) ? (
        <div className={styles.genericHeader} style={{ marginTop: "1.5rem" }}>
          <div>
            <h2>Provedores oficiais</h2>
            <p>Adaptadores integrados ao sistema. Qualquer outro provedor entra pelo gateway personalizado acima.</p>
          </div>
        </div>
      ) : null}
      {!loading && !(loadError && items.length === 0) ? (
        <div className={styles.providerList}>
          {PROVIDERS.map((provider) => {
            const gateway = byProvider(provider.id);
            const isEdit = edit === provider.id;
            const configuredMethods = gateway
              ? provider.methods.filter((method) => gateway.methods?.includes(method))
              : [];
            const updatedAt = formatUpdatedAt(gateway?.updatedAt);
            const webhookUrl = `${origin}/api/webhooks/${provider.id}`;
            const ProviderIcon = PROVIDER_ICONS[provider.id];

            return (
              <section className={styles.provider} key={provider.id} aria-labelledby={`${provider.id}-title`}>
                <div className={styles.providerTop}>
                  <div className={styles.providerIdentity}>
                    <span className={styles.providerMark} aria-hidden="true"><ProviderIcon size={18} strokeWidth={1.8} /></span>
                    <div>
                      <div className={styles.providerTitleLine}>
                        <h2 id={`${provider.id}-title`}>{provider.label}</h2>
                        {gateway?.isDefault && gateway.enabled ? <span className={styles.defaultLabel}>Padrão da loja</span> : null}
                      </div>
                      <p>{provider.description}</p>
                      <div className={styles.statusLine}>
                        <span className={gateway?.enabled ? styles.statusActive : styles.statusInactive}>
                          <i aria-hidden="true" />{gateway?.enabled ? "Ativo" : "Inativo"}
                        </span>
                        <span className={gateway?.hasCredentials ? styles.credentialsSaved : styles.credentialsMissing}>
                          {gateway?.hasCredentials ? "Credenciais salvas" : "Credenciais pendentes"}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className={styles.providerMethods}>
                    <span>Métodos configurados</span>
                    {gateway ? (
                      configuredMethods.length > 0 ? (
                        <ul>
                          {configuredMethods.map((method) => (
                            <li key={method}><Check size={13} aria-hidden />{METHOD_LABELS[method]}</li>
                          ))}
                        </ul>
                      ) : <strong>Nenhum método selecionado</strong>
                    ) : <strong>Ainda não configurado</strong>}
                    {updatedAt ? <small>Atualizado em {updatedAt}</small> : null}
                  </div>

                  <button
                    type="button"
                    className={isEdit ? styles.configureButtonOpen : styles.configureButton}
                    onClick={() => isEdit ? closeEdit() : openEdit(provider)}
                    aria-expanded={isEdit}
                    aria-controls={`${provider.id}-settings`}
                  >
                    <Settings2 size={16} aria-hidden />
                    {isEdit ? "Fechar" : "Configurar"}
                    <ChevronDown size={15} className={isEdit ? styles.chevronOpen : undefined} aria-hidden />
                  </button>
                </div>

                {isEdit ? (
                  <form
                    id={`${provider.id}-settings`}
                    className={styles.settingsForm}
                    onSubmit={(event) => void save(event, provider)}
                  >
                    <div className={styles.formIntro}>
                      <div>
                        <span>Configuração do provedor</span>
                        <h3>{provider.label}</h3>
                      </div>
                      <p>Revise operação, segurança e credenciais antes de salvar.</p>
                    </div>

                    <div className={styles.formGrid}>
                      <fieldset className={styles.formSection}>
                        <legend>Operação no checkout</legend>
                        <OptionSwitch
                          id={`${provider.id}-enabled`}
                          checked={form.enabled}
                          title="Provedor ativo"
                          description="Permite que o adaptador seja escolhido para novas cobranças."
                          onChange={(enabled) => setForm({ ...form, enabled, isDefault: enabled ? form.isDefault : false })}
                        />
                        <OptionSwitch
                          id={`${provider.id}-default`}
                          checked={form.isDefault}
                          title="Usar como padrão"
                          description="Tem prioridade sobre os demais provedores ativos."
                          onChange={(isDefault) => setForm({ ...form, isDefault, enabled: isDefault || form.enabled })}
                        />
                        <div className={styles.methodsField}>
                          <span className={styles.fieldLabel}>Métodos aceitos</span>
                          <div className={styles.methodChoices}>
                            {provider.methods.map((method) => (
                              <label key={method}>
                                <input
                                  type="checkbox"
                                  checked={form.methods.includes(method)}
                                  onChange={() => toggleMethod(method)}
                                />
                                <span>{METHOD_LABELS[method]}</span>
                              </label>
                            ))}
                          </div>
                          {provider.id === "cielo" ? (
                            <small>Pix e boleto não fazem parte do adaptador Cielo 3.0 usado nesta loja.</small>
                          ) : null}
                        </div>
                        {form.methods.includes("pix") ? (
                          <div className={styles.discountField}>
                            <label htmlFor={`${provider.id}-pix`}>Desconto PIX (Dados da loja)</label>
                            <div className={styles.percentInput}>
                              <input
                                id={`${provider.id}-pix`}
                                type="number"
                                min={0}
                                max={100}
                                step={1}
                                inputMode="numeric"
                                value={form.pixDiscountPercent}
                                onChange={(event) => setForm({ ...form, pixDiscountPercent: Number(event.target.value) })}
                              />
                              <span>%</span>
                            </div>
                            <small>
                              Mesmo valor de “Dados da loja → Desconto PIX”. Salvar aqui atualiza os dois lugares: é esse desconto que a
                              vitrine anuncia e que o checkout cobra.
                            </small>
                          </div>
                        ) : null}
                      </fieldset>

                      <fieldset className={styles.formSection}>
                        <legend>Proteção da cobrança</legend>
                        {form.methods.includes("cartao") ? (
                          <>
                            <OptionSwitch
                              id={`${provider.id}-capture`}
                              checked={form.captureAfterReview}
                              title="Capturar após revisão"
                              description="Mantém cartões autorizados até a análise antifraude ser concluída."
                              onChange={(captureAfterReview) => setForm({ ...form, captureAfterReview })}
                            />
                            <OptionSwitch
                              id={`${provider.id}-3ds`}
                              checked={form.require3ds}
                              title="Exigir 3DS quando suportado"
                              description="Solicita autenticação adicional do titular nas cobranças com cartão."
                              onChange={(require3ds) => setForm({ ...form, require3ds })}
                            />
                          </>
                        ) : (
                          <p className={styles.securityEmpty}>Selecione Cartão para configurar captura posterior e autenticação 3DS.</p>
                        )}
                        <div className={styles.webhookField}>
                          <span className={styles.fieldLabel}>URL para notificações do provedor</span>
                          <code>{webhookUrl}</code>
                          <button type="button" onClick={() => void copyWebhook(provider)}>
                            {copied === provider.id ? <Check size={15} aria-hidden /> : <Clipboard size={15} aria-hidden />}
                            {copied === provider.id ? "URL copiada" : "Copiar URL do webhook"}
                          </button>
                        </div>
                      </fieldset>
                    </div>

                    <fieldset className={styles.credentialsSection}>
                      <legend><KeyRound size={17} aria-hidden /> Credenciais de acesso</legend>
                      <div className={styles.credentialsNotice}>
                        <ShieldCheck size={18} aria-hidden />
                        <p>
                          {gateway?.hasCredentials
                            ? "Deixe todos os campos secretos vazios para manter as credenciais atuais. Para alterar qualquer uma, preencha novamente o conjunto completo."
                            : "Preencha o conjunto completo. Os valores são enviados uma única vez, cifrados e nunca retornam para esta tela."}
                        </p>
                      </div>
                      <div className={styles.credentialsGrid}>
                        {provider.fields.map((field) => (
                          <CredentialInput
                            key={field.key}
                            providerId={provider.id}
                            field={field}
                            value={credentials[field.key] ?? ""}
                            hasSavedCredentials={gateway?.hasCredentials ?? false}
                            revealed={Boolean(revealed[`${provider.id}-${field.key}`])}
                            onReveal={() => setRevealed((current) => ({
                              ...current,
                              [`${provider.id}-${field.key}`]: !current[`${provider.id}-${field.key}`],
                            }))}
                            onChange={(value) => setCredentials((current) => ({ ...current, [field.key]: value }))}
                          />
                        ))}
                      </div>
                    </fieldset>

                    {formError ? (
                      <div className={`${styles.notice} ${styles.noticeError}`} role="alert">
                        <AlertCircle size={19} aria-hidden /><p>{formError}</p>
                      </div>
                    ) : null}

                    <div className={styles.formActions}>
                      <p>As alterações entram em vigor somente após a confirmação do servidor.</p>
                      <div>
                        <button type="button" className={styles.cancelButton} onClick={closeEdit} disabled={busy === provider.id}>
                          Cancelar
                        </button>
                        <button type="submit" className={styles.primaryButton} disabled={busy !== null}>
                          {busy === provider.id ? <Loader2 size={17} className={styles.spin} aria-hidden /> : <Check size={17} aria-hidden />}
                          {busy === provider.id ? "Salvando configuração" : "Salvar configuração"}
                        </button>
                      </div>
                    </div>
                  </form>
                ) : null}
              </section>
            );
          })}
        </div>
      ) : null}

          </main>
  );
}
