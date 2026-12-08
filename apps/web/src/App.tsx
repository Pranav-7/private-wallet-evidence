import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { SHORT, SECTIONS, dwellMs, type Beat, type Spot } from './walkthrough';

// ── Types (mirror apps/demo/src/demo.ts; kept local so the UI bundle stays small) ──

type Outcome = 'settled' | 'held-at-wallet' | 'refused-by-ledger';
interface TimelineEvent {
  at: number;
  actor: string;
  title: string;
  detail: string;
  status: 'ok' | 'fail' | 'info';
  tx?: string;
}
interface KV {
  label: string;
  value: string;
}
interface ActionResult {
  id: string;
  kind: 'mint' | 'buy';
  title: string;
  summary: string;
  client: string;
  amount: string;
  outcome: Outcome;
  outcomeLabel: string;
  reason?: string;
  events: TimelineEvent[];
  ledgerSaw?: KV[];
  keptPrivate: KV[];
  proof?: { bytes: number; provingMs: number; hash: string; system: string };
}
interface DemoState {
  proofSystem: 'ultrahonk' | 'dev';
  deployment: { chainId: number; contracts: { ledger: string; mintVerifier: string; buyVerifier: string } };
  day: string;
  bank: { name: string; role: string; ledgerVersion: number; ledgerRoot: string; registerVersion: number; registerRoot: string };
  clients: { key: string; name: string; wallet: string; account: string; balance: string; tokens: string; units: string; pass: string }[];
  fund: { name: string; manager: string; id: string; rulesVersion: number; rulesRoot: string; docHash: string; rules: string; received: string };
  ledger: { mints: number; buys: number; totalMinted: string; inIssue: string };
  actions: ActionResult[];
  next: string | null;
  chainTime: number;
}
interface AuditResult {
  kind: 'mint' | 'buy' | 'supply';
  title: string;
  at: number;
  checks: { label: string; ok: boolean; detail: string }[];
  ok: boolean;
  notVisible: string[];
}

const PLAN = [
  { n: 1, title: 'Money into the wallet', line: 'Fenwick: £5m debited, £5m of tokens minted' },
  { n: 2, title: 'Fund units bought', line: 'Fenwick: £2m of Harbour units, valid pass' },
  { n: 3, title: 'The same debit twice', line: 'A second £5m mint on the first debit' },
  { n: 4, title: 'A pass out of date', line: 'Ashby’s pass expired on 31 March' },
  { n: 5, title: 'A client type not allowed', line: 'Marlow is a retail client' },
];

const api = async <T,>(path: string, init?: RequestInit): Promise<T> => {
  const res = await fetch(`/api${path}`, init);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body as T;
};

const short = (h: string, n = 6) => (h && h.length > 2 * n + 4 ? `${h.slice(0, n + 2)}…${h.slice(-n)}` : h);
const clock = (t: number) =>
  new Date(t * 1000).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const TONE: Record<Outcome, string> = { settled: 'mint', 'held-at-wallet': 'amber', 'refused-by-ledger': 'red' };
const ACTOR_COLOUR: Record<string, string> = {
  Kestrel: '#14213d',
  Fenwick: '#2f5bd8',
  Ashby: '#7a4bc2',
  Marlow: '#b5452f',
  Harbour: '#0f8f86',
  Ledger: '#8a6d1f',
};

// ── Small pieces ─────────────────────────────────────────────────────────

function Card({ title, aside, children, soft }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; soft?: boolean }) {
  return (
    <div className={`card${soft ? ' soft' : ''}`}>
      {title && (
        <div className="card-title">
          <span>{title}</span>
          {aside}
        </div>
      )}
      {children}
    </div>
  );
}

function Chip({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`chip ${tone}`}>{children}</span>;
}

function Header({ kicker, title, lede }: { kicker: string; title: string; lede?: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
      <div className="kicker">{kicker}</div>
      <h1>{title}</h1>
      {lede && <p className="lede">{lede}</p>}
    </motion.div>
  );
}

function KVList({ rows }: { rows: KV[] }) {
  return (
    <dl className="kv">
      {rows.map((r) => (
        <div key={r.label} style={{ display: 'contents' }}>
          <dt>{r.label}</dt>
          <dd>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const ICON = { ok: '✓', fail: '✕', info: '•' } as const;

/** Props that spotlight an element during the walkthrough and mark it to scroll into view. */
const spotlight = (spot: Spot | undefined, name: Spot, base = '') => ({
  className: `${base}${spot === name ? ' spot-on' : spot ? ' spot-dim' : ''}`.trim() || undefined,
  'data-focus': spot === name ? '1' : undefined,
});

// ── Screens ──────────────────────────────────────────────────────────────

function SettingScreen({ s, spot }: { s: DemoState; spot?: Spot }) {
  return (
    <div className="screen">
      <Header
        kicker="1 · The setting"
        title="A private wallet, with rules anyone can check."
        lede="Kestrel Bank’s business clients move money from their ordinary accounts into a wallet as tokenised deposits, and use them to buy tokenised fund units. Client files stay at the bank. The chain holds fingerprints and proofs."
      />
      <div {...spotlight(spot, 'bank')}>
        <Card title={s.bank.name} aside={<Chip tone="blue">Bank</Chip>}>
          <p className="small muted" style={{ marginTop: 0 }}>
            {s.bank.role}
          </p>
          <div className="public">
            <KVList
              rows={[
                {
                  label: `Ledger of wallet debits v${s.bank.ledgerVersion}`,
                  value: s.bank.ledgerVersion ? `root ${short(s.bank.ledgerRoot)}` : 'no debits yet',
                },
                { label: `Register of client passes v${s.bank.registerVersion}`, value: `root ${short(s.bank.registerRoot)}` },
                { label: 'Tokens minted with a proof', value: `${s.ledger.totalMinted} · in issue ${s.ledger.inIssue}` },
              ]}
            />
          </div>
        </Card>
      </div>
      <div {...spotlight(spot, 'clients', 'parties-grid')} style={{ marginTop: 18 }}>
        {s.clients.map((c) => (
          <Card key={c.key} title={c.name} aside={<Chip tone="grey">Client</Chip>}>
            <KVList
              rows={[
                { label: 'Ordinary account (bank)', value: `${c.account} · ${c.balance}` },
                { label: 'Wallet (on chain)', value: short(c.wallet) },
                { label: 'Tokens', value: c.tokens },
                { label: 'Harbour units', value: c.units },
              ]}
            />
            <div className="private" style={{ marginTop: 8 }}>
              <div className="private-label">Pass from Kestrel (private to the wallet)</div>
              {c.pass}
            </div>
          </Card>
        ))}
      </div>
      <div {...spotlight(spot, 'fund')} style={{ marginTop: 18 }}>
        <Card title={s.fund.name} aside={<Chip tone="accent">Fund</Chip>}>
          <p className="small muted" style={{ marginTop: 0 }}>
            Run by {s.fund.manager}. Sells tokenised units through the wallet; payment and units move together.
          </p>
          <div className="public">
            <KVList
              rows={[
                { label: `Rules v${s.fund.rulesVersion}`, value: `root ${short(s.fund.rulesRoot)} · document ${short(s.fund.docHash)}` },
                { label: 'Tokens received', value: s.fund.received },
              ]}
            />
          </div>
          <p className="small muted">Who may buy (the document behind the root): {s.fund.rules}.</p>
        </Card>
      </div>
      <div {...spotlight(spot, 'statement')}>
        <Card title="What the two proofs say, every time" soft>
          <div className="proof-pair">
            <div>
              <h3>Proof 1 · backed (every mint)</h3>
              <ul>
                <li>The debit is in the ledger root Kestrel published</li>
                <li>It is the same amount as the mint</li>
                <li>Its one-time marker has not been used before</li>
              </ul>
            </div>
            <div>
              <h3>Proof 2 · allowed (every purchase)</h3>
              <ul>
                <li>The client’s pass is in Kestrel’s live register</li>
                <li>The pass is still in date</li>
                <li>Its client type and country fit the fund’s rules</li>
              </ul>
            </div>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>
            The chain learns that these hold. It does not learn the account, the balance, the client, its type or its country.
          </p>
        </Card>
      </div>
    </div>
  );
}

function ActionsScreen({
  s,
  run,
  busy,
  selected,
  setSelected,
  story,
}: {
  s: DemoState;
  run: () => void;
  busy: boolean;
  selected: number;
  setSelected: (n: number) => void;
  /** Set during the walkthrough: which action, how many timeline steps, and whether the panels show. */
  story?: { action: number; reveal: number; panels: boolean };
}) {
  const t = s.actions[selected];
  const reveal = story && story.action === selected ? story.reveal : Infinity;
  const done = !t || reveal >= t.events.length;
  // During the walkthrough an action's result only shows once the narration reaches it.
  const shown = (i: number) => !!s.actions[i] && (!story || i < story.action || (i === story.action && (i !== selected || done)));
  return (
    <div className="screen">
      <Header
        kicker="2 · Five actions"
        title={`${s.day}, 9:00 to 11:00.`}
        lede="The chain clock moves to each action’s time, so every pass expiry and proof time is checked at that moment."
      />
      <div className="scenarios five">
        {PLAN.map((p, i) => {
          const r = shown(i) ? s.actions[i] : undefined;
          return (
            <button key={p.n} className={`scenario${selected === i ? ' on' : ''}`} onClick={() => r && setSelected(i)} disabled={!r || !!story}>
              <div className="scenario-n">Action {p.n}</div>
              <div className="scenario-title">{p.title}</div>
              <div className="small muted">{p.line}</div>
              <div style={{ marginTop: 6 }}>{r ? <Chip tone={TONE[r.outcome]}>{r.outcomeLabel}</Chip> : <Chip tone="grey">Not run</Chip>}</div>
            </button>
          );
        })}
      </div>
      {!story && (
        <div className="row" style={{ marginBottom: 14 }}>
          <button className="btn btn-accent" onClick={run} disabled={busy || !s.next}>
            {busy && <span className="spinner" />}
            {s.next ? `Run action ${s.actions.length + 1}` : 'All five actions have run'}
          </button>
          {busy && <span className="small muted">Proving and settling on the local chain…</span>}
        </div>
      )}
      {t && (
        <motion.div key={t.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
          <Card
            title={`Action ${selected + 1} · ${t.client} · ${t.title}`}
            aside={done ? <Chip tone={TONE[t.outcome]}>{t.outcomeLabel}</Chip> : <Chip tone="grey">In progress</Chip>}
          >
            <p className="small" style={{ marginTop: 0 }}>
              {t.summary}
            </p>
            <div>
              {t.events.slice(0, reveal).map((e, i, shownEvents) => (
                <motion.div
                  key={i}
                  className="ev"
                  data-focus={story && i === shownEvents.length - 1 && !story.panels ? '1' : undefined}
                  initial={{ opacity: 0, x: -4 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: story ? 0.05 : i * 0.08 }}
                >
                  <span className={`tl-icon ${e.status}`}>{ICON[e.status]}</span>
                  <span className="ev-actor" style={{ color: ACTOR_COLOUR[e.actor] }}>
                    {e.actor}
                    <div className="tiny muted mono">{clock(e.at)}</div>
                  </span>
                  <span>
                    <div className="ev-title">{e.title}</div>
                    <div className="ev-detail">{e.detail}</div>
                    {e.tx && <div className="tiny muted mono">tx {short(e.tx)}</div>}
                  </span>
                </motion.div>
              ))}
            </div>
          </Card>
          {(!story || story.panels) && (
            <motion.div
              className="grid-2"
              style={{ marginTop: 14 }}
              data-focus={story?.panels ? '1' : undefined}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
            >
              {t.ledgerSaw ? (
                <Card title="What the chain received and checked">
                  <div className="public">
                    <KVList rows={t.ledgerSaw} />
                  </div>
                </Card>
              ) : (
                <Card title="What the chain received">
                  <p className="small muted">Nothing. The request never left the client’s wallet.</p>
                </Card>
              )}
              <Card title={t.kind === 'mint' ? 'What stayed with the client and Kestrel' : 'What stayed in the client’s wallet'}>
                <div className="private">
                  <KVList rows={t.keptPrivate} />
                </div>
              </Card>
            </motion.div>
          )}
        </motion.div>
      )}
    </div>
  );
}

function ReplayScreen({ s, audit, setAudit, story }: { s: DemoState; audit: AuditResult[] | null; setAudit: (a: AuditResult[]) => void; story: boolean }) {
  const [busy, setBusy] = useState(false);
  const proved = s.ledger.mints + s.ledger.buys;
  const run = async () => {
    setBusy(true);
    try {
      setAudit(await api<AuditResult[]>('/audit'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="screen">
      <Header
        kicker="3 · Replay"
        title="Anyone with ledger access can re-check every proof."
        lede="The auditor reads each mint and purchase record, pulls the proof out of its transaction, re-assembles the public inputs from the ledger and re-runs the on-chain verifier. Refused and stopped actions left nothing to replay."
      />
      <div className="row" style={{ marginBottom: 14 }}>
        <button className="btn btn-accent" onClick={() => void run()} disabled={busy || story || proved === 0}>
          {busy && <span className="spinner" />}
          Replay {proved} {proved === 1 ? 'proof' : 'proofs'}
        </button>
      </div>
      {audit?.map((a, i) => (
        <motion.div
          key={a.title}
          data-focus={story && i === audit.length - 1 ? '1' : undefined}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: i * 0.15 }}
        >
          <Card title={a.title} aside={<Chip tone={a.ok ? 'mint' : 'red'}>{a.ok ? 'Consistent' : 'Inconsistent'}</Chip>}>
            {a.checks.map((c) => (
              <div key={c.label} className="audit-row">
                <span style={{ color: c.ok ? 'var(--mint)' : 'var(--red)' }}>{c.ok ? '✓' : '✕'}</span>
                <span>{c.label}</span>
                <span className="tiny mono muted">{c.detail}</span>
              </div>
            ))}
            <div className="private" style={{ marginTop: 10 }}>
              <div className="private-label">Not visible to the auditor from the ledger</div>
              {a.notVisible.join(' · ')}
            </div>
          </Card>
        </motion.div>
      ))}
    </div>
  );
}

function RecapScreen({ s, spot }: { s: DemoState; spot?: Spot }) {
  return (
    <div className="screen">
      <Header
        kicker="4 · Recap"
        title="Every token backed, every buyer allowed, no client file on chain."
        lede="Each mint carries a proof that it matches a debit the bank published, once. Each purchase carries a proof that the client’s pass fits the fund’s published rules."
      />
      <div {...spotlight(spot, 'tally', 'row')} style={{ marginBottom: 18 }}>
        <Chip tone="mint">{s.actions.filter((a) => a.outcome === 'settled').length} settled</Chip>
        <Chip tone="red">{s.actions.filter((a) => a.outcome === 'refused-by-ledger').length} refused on chain</Chip>
        <Chip tone="amber">{s.actions.filter((a) => a.outcome === 'held-at-wallet').length} stopped in the wallet</Chip>
        <Chip tone="violet">{s.proofSystem === 'ultrahonk' ? 'UltraHonk proofs, verified on chain' : 'Development proofs'}</Chip>
      </div>
      <div className="recap-cols">
        <Card title="What the five actions showed">
          <ul>
            <li>A mint backed by a real debit: £5m of tokens</li>
            <li>A client with a valid pass: fund units bought, payment and units together</li>
            <li>The same debit sent twice: refused on chain by its one-time marker</li>
            <li>An expired pass: no proof could exist, nothing sent</li>
            <li>A client type the fund does not take: stopped in the wallet</li>
          </ul>
        </Card>
        <div {...spotlight(spot, 'changes')}>
          <Card title="What changes">
            <ul>
              <li>The bank publishes a root of its wallet-funding debits</li>
              <li>The bank publishes a root of its live client passes</li>
              <li>The fund manager publishes a root of its rules</li>
              <li>Each mint and each purchase carries one proof</li>
            </ul>
          </Card>
        </div>
        <Card title="What stays the same">
          <ul>
            <li>The bank’s onboarding and checks, and who is accountable for them</li>
            <li>The core ledger and the ordinary accounts</li>
            <li>The fund’s own rules and its register</li>
            <li>Client files stay where they are today</li>
          </ul>
        </Card>
      </div>
      <Card title="What this demo does not show" soft>
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14, display: 'flex', flexDirection: 'column', gap: 5 }}>
          <li>Any firm’s real systems. This is an independent prototype; the bank, clients, fund, accounts and amounts are fictional.</li>
          <li>Redemption: burning tokens back into a credit on the ordinary account. It is the same pattern in reverse and is not built yet.</li>
          <li>Trust in the roots. The proofs show actions match what the bank and the fund published, not that what they published is true.</li>
          <li>A privacy-enabled network. Everything runs on one plain local chain; hiding amounts from other users is the network’s job.</li>
          <li>A fund’s own register. In practice a fund may still need the holder’s identity through its usual channels.</li>
        </ul>
      </Card>
    </div>
  );
}

// ── Shell ────────────────────────────────────────────────────────────────

const SCREENS = [
  { title: 'The setting', sub: 'Bank, clients, fund, roots' },
  { title: 'Five actions', sub: 'Run them one by one' },
  { title: 'Replay', sub: 'Re-check every proof' },
  { title: 'Recap', sub: 'What changes, what does not' },
];

function CaptionBar({ beat }: { beat: Beat | null }) {
  return (
    <div className="caption-wrap" aria-live="polite">
      <AnimatePresence mode="wait">
        {beat && (
          <motion.div
            key={beat.text}
            className={`caption${beat.tone ? ` ${beat.tone}` : ''}`}
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.28 }}
          >
            <span className="caption-bar" />
            <span>{beat.text}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function App() {
  const [s, setS] = useState<DemoState | null>(null);
  const [screen, setScreen] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const [theme, setTheme] = useState<'paper' | 'slate'>('paper');
  const [audit, setAudit] = useState<AuditResult[] | null>(null);

  // Walkthrough state. `beat` is the index into SHORT; -1 when no walkthrough is running.
  const [story, setStory] = useState(false);
  const [beat, setBeat] = useState(-1);
  const [manual, setManual] = useState(true);
  const [paused, setPaused] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const live = useRef({ story: false, beat: -1, waiting: false, token: 0 });
  const mainRef = useRef<HTMLElement>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await api<DemoState>('/state');
      setS(next);
      setError(null);
      return next;
    } catch (e) {
      setError(`Waiting for the demo service… ${(e as Error).message}`);
      setTimeout(() => void refresh(), 1500);
      return null;
    }
  }, []);

  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const run = async () => {
    setBusy(true);
    try {
      const r = await api<ActionResult>('/next', { method: 'POST' });
      await refresh();
      setSelected(PLAN.findIndex((p) => `a${p.n}` === r.id));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      await api('/reset', { method: 'POST' });
      setSelected(0);
      setScreen(0);
      setAudit(null);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const stopStory = useCallback(() => {
    live.current = { story: false, beat: -1, waiting: false, token: live.current.token + 1 };
    setStory(false);
    setBeat(-1);
    setPaused(false);
    setWaiting(false);
  }, []);

  /** Shows beat i: runs any action it needs on the chain first, then switches the view. */
  const enter = useCallback(
    async (i: number) => {
      const token = live.current.token;
      if (i >= SHORT.length) return stopStory();
      const b = SHORT[i];
      live.current.waiting = true;
      setWaiting(true);
      try {
        if (b.action !== undefined) {
          let st = await api<DemoState>('/state');
          while (st.actions.length <= b.action) {
            await api<ActionResult>('/next', { method: 'POST' });
            st = await api<DemoState>('/state');
          }
          if (token !== live.current.token) return;
          setS(st);
          setSelected(b.action);
        }
        if (b.audit) {
          const a = await api<AuditResult[]>('/audit');
          if (token !== live.current.token) return;
          setAudit(a);
        }
        if (token !== live.current.token) return;
        setScreen(b.screen);
        setBeat(i);
        live.current.beat = i;
      } catch (e) {
        setError((e as Error).message);
        stopStory();
      } finally {
        if (token === live.current.token) {
          live.current.waiting = false;
          setWaiting(false);
        }
      }
    },
    [stopStory],
  );

  const advance = useCallback(() => {
    if (!live.current.story || live.current.waiting) return;
    void enter(live.current.beat + 1);
  }, [enter]);

  const startShort = async () => {
    const token = live.current.token + 1;
    live.current = { story: true, beat: -1, waiting: true, token };
    setStory(true);
    setPaused(false);
    setWaiting(true);
    try {
      await api('/reset', { method: 'POST' });
      setAudit(null);
      setSelected(0);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      return stopStory();
    }
    if (token === live.current.token) await enter(0);
  };

  // Automatic pacing: move on after the line has had time to be read.
  useEffect(() => {
    if (!story || manual || paused || waiting || beat < 0) return;
    const timer = setTimeout(advance, dwellMs(SHORT[beat]));
    return () => clearTimeout(timer);
  }, [story, manual, paused, waiting, beat, advance]);

  // Keep whatever the current line is about in view, above the caption.
  useEffect(() => {
    if (!story) return;
    const id = requestAnimationFrame(() => {
      const el = mainRef.current?.querySelector('[data-focus="1"]');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      else mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(id);
  }, [story, beat, screen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const next = e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ' || e.key === 'PageDown';
      if (live.current.story) {
        if (manual && next) {
          e.preventDefault();
          advance();
        } else if (!manual && e.key === ' ') {
          e.preventDefault();
          setPaused((p) => !p);
        } else if (e.key === 'Escape') stopStory();
        return;
      }
      if (e.key === 'ArrowRight') setScreen((x) => Math.min(x + 1, SCREENS.length - 1));
      if (e.key === 'ArrowLeft') setScreen((x) => Math.max(x - 1, 0));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [manual, advance, stopStory]);

  const current = story && beat >= 0 ? SHORT[beat] : null;
  const section = current ? [...SECTIONS].reverse().find((x) => x.from <= beat)!.title : null;

  return (
    <div className="shell">
      <nav className="rail">
        <div className="brand">
          <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden>
            <rect x="5" y="3" width="22" height="26" rx="3" fill="var(--accent)" />
            <path d="M10 16.5l4 4 8-9" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div>
            <div className="brand-name">Private wallet evidence</div>
            <div className="brand-sub">backed mints, allowed buyers</div>
          </div>
        </div>
        <div className="steps">
          {SCREENS.map((x, i) => (
            <button key={x.title} className={`step${screen === i ? ' active' : ''}`} onClick={() => setScreen(i)} disabled={story}>
              <span className="step-num">{i + 1}</span>
              <span>
                <div className="step-title">{x.title}</div>
                <div className="step-sub">{x.sub}</div>
              </span>
            </button>
          ))}
        </div>
        <div className="rail-foot">
          <button className="btn btn-accent btn-sm" onClick={() => void startShort()} disabled={story || busy || !s}>
            ▶ Short walkthrough (3 min)
          </button>
          <div className="toggle" onClick={() => setManual((m) => !m)} role="switch" aria-checked={manual}>
            Manual pacing
            <span className={`switch${manual ? ' on' : ''}`} />
          </div>
          <div className="theme-pick" role="radiogroup" aria-label="Theme">
            <button className={theme === 'paper' ? 'on' : ''} onClick={() => setTheme('paper')}>
              Paper
            </button>
            <button className={theme === 'slate' ? 'on' : ''} onClick={() => setTheme('slate')}>
              Slate
            </button>
          </div>
          <div className="badge-line">
            <span className={`dot${s ? '' : ' off'}`} />
            {s ? `Local chain ${s.deployment.chainId} · ${clock(s.chainTime)} UTC` : 'Connecting…'}
          </div>
          {s && (
            <div className="badge-line">
              <span className="dot" style={{ background: s.proofSystem === 'ultrahonk' ? '#7d9cff' : '#e08a3c' }} />
              {s.proofSystem === 'ultrahonk' ? 'UltraHonk ZK proofs (BN254)' : 'Development proofs (circuit only)'}
            </div>
          )}
          <button className="btn btn-ghost btn-sm" disabled={busy || story} onClick={() => void reset()}>
            Reset demo
          </button>
          <div className="tiny" style={{ color: 'var(--rail-muted)' }}>
            {story && manual ? (
              <>
                <kbd>→</kbd> or <kbd>Enter</kbd> next line · <kbd>Esc</kbd> stop
              </>
            ) : story ? (
              <>
                <kbd>space</kbd> pause · <kbd>Esc</kbd> stop
              </>
            ) : (
              <>
                <kbd>←</kbd> <kbd>→</kbd> screens
              </>
            )}
          </div>
        </div>
      </nav>
      <main className={`main${story ? ' story-on' : ''}`} ref={mainRef}>
        {story && (
          <div className="story-controls">
            <span className="story-progress">
              {section ?? 'Starting'} · {Math.max(beat + 1, 0)}/{SHORT.length}
              {waiting && <span className="spinner" />}
            </span>
            {manual ? (
              <button className="btn btn-ghost btn-sm" onClick={advance} disabled={waiting}>
                Next →
              </button>
            ) : (
              <button className="btn btn-ghost btn-sm" onClick={() => setPaused((p) => !p)}>
                {paused ? 'Resume' : 'Pause'}
              </button>
            )}
            <button className="btn btn-ghost btn-sm" onClick={stopStory}>
              Stop
            </button>
          </div>
        )}
        {error && (
          <div className="banner" role="alert">
            {error}
          </div>
        )}
        {s && (
          <motion.div key={screen} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
            {screen === 0 && <SettingScreen s={s} spot={current?.spot} />}
            {screen === 1 && (
              <ActionsScreen
                s={s}
                run={() => void run()}
                busy={busy}
                selected={selected}
                setSelected={setSelected}
                story={current?.action !== undefined ? { action: current.action, reveal: current.reveal ?? Infinity, panels: !!current.panels } : undefined}
              />
            )}
            {screen === 2 && <ReplayScreen s={s} audit={audit} setAudit={setAudit} story={story} />}
            {screen === 3 && <RecapScreen s={s} spot={current?.spot} />}
          </motion.div>
        )}
        {!story && (
          <div className="screen">
            <div className="foot-nav">
              <button className="btn btn-ghost" disabled={screen === 0} onClick={() => setScreen(screen - 1)}>
                Back
              </button>
              {screen < SCREENS.length - 1 && (
                <button className="btn btn-ghost" onClick={() => setScreen(screen + 1)}>
                  Next: {SCREENS[screen + 1].title} →
                </button>
              )}
            </div>
          </div>
        )}
      </main>
      <CaptionBar beat={current} />
    </div>
  );
}
