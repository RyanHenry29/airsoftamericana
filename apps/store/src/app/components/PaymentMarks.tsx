// language: TSX, file: apps/store/src/app/components/PaymentMarks.tsx, target: Next.js App Router
// Marcas de pagamento desenhadas aqui mesmo (sem assets de terceiros).
// Todas em chip branco, com a marca colorida dentro — o mesmo padrão visual
// das lojas grandes. A arte é SVG próprio; a wordmark é texto de verdade
// (escala, é lida por leitor de tela e herda a cor do CSS).
type Mark = {
  key: string;
  label: string;
  img?: string;
  bg?: string;
  fg?: string;
  word?: React.ReactNode;
  art?: React.ReactNode;
  stack?: boolean;
};

const marks: Mark[] = [
  {
    key: "visa",
    label: "Visa",
    img: "/payments/visa.png",
  },
  {
    key: "mastercard",
    label: "Mastercard",
    img: "/payments/mastercard.png",
  },
  {
    key: "amex",
    label: "American Express",
    img: "/payments/amex.png",
  },
  {
    key: "diners",
    label: "Diners Club",
    img: "/payments/diners.png",
  },
  {
    key: "discover",
    label: "Discover",
    img: "/payments/discover.png",
  },
  {
    key: "elo",
    label: "Elo",
    img: "/payments/elo.png",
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
    img: "/payments/hipercard.png",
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
    img: "/payments/pix.png",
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
          {m.img ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={m.img} alt="" className="footer__pay__img" loading="lazy" />
          ) : m.art ? (
            <svg viewBox="0 0 40 20" className="footer__pay__art" aria-hidden="true" focusable="false">
              {m.art}
            </svg>
          ) : null}
          {m.word ? (
            <span className="footer__pay__word" style={{ color: m.fg ?? "#111111" }}>
              {m.word}
            </span>
          ) : null}
        </span>
      ))}
    </div>
  );
}
