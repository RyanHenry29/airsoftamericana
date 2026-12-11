// language: TSX, file: apps/store/src/app/components/PaymentMarks.tsx, target: Next.js App Router
// Marcas de pagamento desenhadas aqui mesmo (sem assets de terceiros).
// Todas em chip branco, com a marca colorida dentro — o mesmo padrão visual
// das lojas grandes. A arte é SVG próprio; a wordmark é texto de verdade
// (escala, é lida por leitor de tela e herda a cor do CSS).
type Mark = {
  key: string;
  label: string;
  bg?: string;
  fg?: string;
  /** Cor da wordmark quando a cor da marca não tem contraste suficiente no chip
   *  branco (a arte da marca continua com a cor oficial). */
  wordFg?: string;
  word?: React.ReactNode;
  art?: React.ReactNode;
  stack?: boolean;
};

const marks: Mark[] = [
  {
    key: "visa",
    label: "Visa",
    fg: "#1A1F71",
    word: (
      <span className="footer__pay__visa" aria-hidden="true">
        VISA
      </span>
    ),
  },
  {
    key: "mastercard",
    label: "Mastercard",
    art: (
      <>
        <circle cx="15" cy="10" r="8.4" fill="#EB001B" />
        <circle cx="25" cy="10" r="8.4" fill="#F79E1B" />
        <path d="M20 3.6a8.4 8.4 0 0 1 0 12.8 8.4 8.4 0 0 1 0-12.8Z" fill="#FF5F00" />
      </>
    ),
  },
  {
    key: "amex",
    label: "American Express",
    bg: "#2e77bc",
    fg: "#ffffff",
    word: (
      <span className="footer__pay__amex" aria-hidden="true">
        AMEX
      </span>
    ),
  },
  {
    key: "diners",
    label: "Diners Club",
    stack: true,
    fg: "#0069A8",
    art: (
      <>
        <circle cx="20" cy="10" r="8" fill="none" stroke="#0069A8" strokeWidth="2.6" />
        <rect x="17.4" y="4.4" width="3" height="11.2" fill="#0069A8" />
      </>
    ),
    word: (
      <span className="footer__pay__diners" aria-hidden="true">
        Diners
      </span>
    ),
  },
  {
    key: "discover",
    label: "Discover",
    stack: true,
    fg: "#F48120",
    // O laranja oficial não atinge contraste AA em texto sobre o chip branco.
    wordFg: "#A6530B",
    art: <circle cx="20" cy="10" r="8.4" fill="#F48120" />,
    word: (
      <span className="footer__pay__discover" aria-hidden="true">
        Discover
      </span>
    ),
  },
  {
    key: "elo",
    label: "Elo",
    bg: "#000000",
    fg: "#ffffff",
    stack: true,
    art: (
      <>
        <circle cx="14" cy="4" r="2.4" fill="#00A4E4" />
        <circle cx="20" cy="4" r="2.4" fill="#FFCB05" />
        <circle cx="26" cy="4" r="2.4" fill="#EF4123" />
      </>
    ),
    word: (
      <span className="footer__pay__elo" aria-hidden="true">
        elo
      </span>
    ),
  },
  {
    key: "aura",
    label: "Aura",
    stack: true,
    fg: "#143089",
    art: (
      <>
        <path d="M6 14.5a14 14 0 0 1 28 0Z" fill="#FFCC00" />
        <rect x="2" y="14.5" width="36" height="3.2" fill="#E30613" />
      </>
    ),
    word: (
      <span className="footer__pay__aura" aria-hidden="true">
        Aura
      </span>
    ),
  },
  {
    key: "hipercard",
    label: "Hipercard",
    bg: "#C81E2C",
    fg: "#ffffff",
    word: (
      <span className="footer__pay__hyper" aria-hidden="true">
        Hiper
        <br />
        card
      </span>
    ),
  },
  {
    key: "boleto",
    label: "Boleto bancário",
    stack: true,
    art: (
      <g fill="#111111">
        <rect x="0" y="0" width="1.4" height="14" />
        <rect x="3" y="0" width="2.4" height="14" />
        <rect x="7" y="0" width="1" height="14" />
        <rect x="9.4" y="0" width="2" height="14" />
        <rect x="13" y="0" width="1.2" height="14" />
        <rect x="15.6" y="0" width="2.6" height="14" />
        <rect x="19.8" y="0" width="1" height="14" />
        <rect x="22.2" y="0" width="2.2" height="14" />
        <rect x="26" y="0" width="1.2" height="14" />
        <rect x="28.6" y="0" width="2.4" height="14" />
        <rect x="32.4" y="0" width="1" height="14" />
      </g>
    ),
    word: (
      <span className="footer__pay__boleto" aria-hidden="true">
        Boleto
      </span>
    ),
  },
  {
    key: "pix",
    label: "PIX",
    stack: true,
    art: (
      <g fill="#32BCAD">
        <path d="M20 0.5 27.5 8 25 10.5 20 5.5 15 10.5 12.5 8 20 0.5Z" />
        <path d="M20 15.5 27.5 8 25 5.5 20 10.5 15 5.5 12.5 8 20 15.5Z" fillOpacity="0.85" />
      </g>
    ),
    word: (
      <span className="footer__pay__pix" aria-hidden="true">
        pix
      </span>
    ),
  },
];

export function PaymentMarks() {
  return (
    <div className="footer__payments" aria-label="Formas de pagamento aceitas">
      {marks.map((m) => (
        <span
          key={m.key}
          className={`footer__pay${m.stack ? " footer__pay--stack" : ""}`}
          style={{ background: m.bg ?? "#ffffff", color: m.fg ?? "#111111" }}
          role="img"
          aria-label={m.label}
          title={m.label}
        >
          {m.art ? (
            <svg viewBox="0 0 40 20" className="footer__pay__art" aria-hidden="true" focusable="false">
              {m.art}
            </svg>
          ) : null}
          {m.word ? (
            <span className="footer__pay__word" style={{ color: m.wordFg ?? m.fg ?? "#111111" }}>
              {m.word}
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
}
