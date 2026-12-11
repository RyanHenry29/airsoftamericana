import { Header } from "../components/Header";
import { SiteFooter } from "../components/SiteFooter";
import type { CommercialSettings } from "../lib/store";

const EMPTY_SETTINGS: CommercialSettings = {
  pix_discount_percent: 0,
  installments: 1,
  installment_interest_free: false,
  min_installment_cents: 0,
  free_shipping_from_cents: 0,
  shipping_carriers: [],
  whatsapp: "",
  email: "",
  address: { street: "", district: "", city: "", state: "", zip: "" },
  service_hours: "",
  social: { instagram: "", whatsapp: "" },
  announcement: "",
};

export default function BuscaLoading() {
  return (
    <main id="conteudo" aria-busy="true">
      <Header />

      <div className="container catalog-page">
        <nav className="breadcrumbs" aria-label="Navegação">
          <span>Início</span>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Busca</span>
        </nav>

        <div className="catalog">
          <header className="catalog__head">
            <div>
              <h1 className="catalog__title">Busca no catálogo</h1>
              <p className="catalog__count" role="status" aria-live="polite" aria-atomic="true">
                Carregando resultados…
              </p>
            </div>
          </header>

          <aside className="catalog__side" aria-label="Filtros" aria-hidden="true">
            <div className="filters__head">
              <span className="filters__head-title">Filtros</span>
            </div>
            <div className="filters__group">
              <div className="filters__title">Termo</div>
              <div className="filters__input" style={{ height: 42 }} />
            </div>
          </aside>

          <div className="catalog__main" aria-label="Carregando resultados da busca">
            <div className="catalog__empty" role="status" aria-live="polite">
              <p className="sr-only">Carregando produtos, aguarde.</p>
              <p className="catalog__empty-num" aria-hidden="true">…</p>
              <h2>Carregando busca</h2>
              <p>Buscando produtos no catálogo.</p>
            </div>
          </div>
        </div>
      </div>

      <SiteFooter settings={EMPTY_SETTINGS} />
    </main>
  );
}
