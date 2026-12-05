"use client";

// Stock Analyze — single-stock research dashboard for RM client briefs.
// Mobile-first, designed for non-native English readers.
//
// Sections:
//   1. Background        — friendly hook + company info
//   2. Fundamentals      — 4-number snapshot + verdict
//   3. 52-week range     — where the price sits in the year's range
//   4. Capital structure — cash / debt / equity pie
//   5. Revenue & profit  — 4-year trend (revenue + net income bars)
//   6. Earnings track    — last 4 quarters beat / miss
//   7. Price chart       — 5y line
//   8. Analyst sentiment — Strong Buy / Buy / Hold / Sell distribution
//   9. Next earnings     — date + estimate range (the catalyst)
//  10. Recent ratings    — upgrades / downgrades list
//  11. Scenarios         — 4 cases price targets
//
// Every section has a Copy button (WhatsApp-ready), charts have PNG export.

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { trackEvent } from "@/lib/trackEvent";
import { useSearchParams } from "next/navigation";
import {
  LineChart, Search, AlertTriangle, Copy, Check, Download,
  Building2, TrendingUp, BarChart3, Target, Sparkles, MapPin,
  ExternalLink, PieChart, Activity, Calendar, ArrowUpRight, ArrowDownRight,
  Users, DollarSign, Swords, ArrowRight, Share2,
} from "lucide-react";
import {
  LineChart as RLineChart, Line, ResponsiveContainer, XAxis, YAxis, Tooltip,
  BarChart, Bar, Cell, CartesianGrid, ReferenceLine,
  PieChart as RPieChart, Pie, Legend, ComposedChart,
} from "recharts";
import * as htmlToImage from "html-to-image";
import { STOCK_HOOKS, genericHook } from "@/lib/stockHooks";
import type { MarketCode } from "@/lib/types";
import { getSupabaseBrowser } from "@/lib/supabaseClient";
import { encodeStock, type StockSnap } from "@/lib/stockShare";
import { CHAT_ENABLED } from "@/lib/features";

// ────────────────────────────────────────────────────────────────────────
// SOFT CHART PALETTE — easy on the eyes for a dark-themed app. Avoids
// the hard saturated red/green of the CSS vars. Slightly desaturated so
// nothing screams from the screen.
// ────────────────────────────────────────────────────────────────────────
const PALETTE = {
  pos:     "#7CC09E",  // sage green — positive / beat / safe
  neg:     "#E0857D",  // dusty coral — negative / miss / risk
  warn:    "#E8B86C",  // warm amber — inline / caution
  primary: "#7BA7E0",  // soft sky blue — primary data series
  accent:  "#C7A0E0",  // soft lavender — highlight / accent
  muted:   "#9CA3AF",  // slate grey — estimates / secondary
  gold:    "#D4B85E",  // gentle gold — premium / income
  grid:    "rgba(255,255,255,0.08)",
};
const TOOLTIP_STYLE = {
  background: "rgba(20, 24, 36, 0.95)",
  border: "1px solid rgba(255,255,255,0.12)",
  borderRadius: 8,
  fontSize: 12,
  color: "#e5e7eb",
};

const MARKETS: { code: MarketCode; label: string }[] = [
  { code: "US", label: "US" },
  { code: "HK", label: "HK" },
  { code: "SG", label: "SG" },
  { code: "JP", label: "JP" },
  { code: "AU", label: "AU" },
  { code: "MY", label: "MY" },
];

interface Profile {
  symbol: string; market: MarketCode; sym: string;
  inputSymbol?: string;
  candidatesTried?: string[];
  warnings?: string[];
  profile: { sector: string | null; industry: string | null; country: string | null; city: string | null; state: string | null; website: string | null; fullTimeEmployees: number | null; summary: string | null; };
  snapshot: { longName: string; exchange: string | null; currency: string | null; price: number | null; marketCap: number | null; high52: number | null; low52: number | null; dividendYield: number | null; beta: number | null; perf30d: number | null; };
  fundamentals: { forwardPE: number | null; trailingPE: number | null; pegRatio: number | null; enterpriseValue: number | null; evRevenue: number | null; evEbitda: number | null; profitMargin: number | null; operatingMargin: number | null; revenueGrowth: number | null; earningsGrowth: number | null; totalCash: number | null; totalDebt: number | null; sharesOutstanding: number | null; epsTrailing: number | null; epsForward: number | null; };
  income: Array<{ year: number; revenue: number; netIncome: number | null }>;
  earnings: Array<{ quarter: string; estimate: number | null; actual: number | null; surprisePct: number | null; verdict: "beat" | "miss" | "inline" | null }>;
  priceHistory: Array<{ t: number; c: number }>;
  analystRec: { period: string | null; strongBuy: number; buy: number; hold: number; sell: number; strongSell: number } | null;
  nextEarnings: { date: string | null; epsEstimate: number | null; epsLow: number | null; epsHigh: number | null; revenueEstimate: number | null; revenueLow: number | null; revenueHigh: number | null } | null;
  upgrades: Array<{ firm: string | null; toGrade: string | null; fromGrade: string | null; action: string | null; date: string | null }>;
  // Recent company news from Finnhub (last 7 days). Refreshed on every lookup
  // so the Analyze tab always reflects the latest headlines, customer wins,
  // competitor moves, product launches — not stale, cached text.
  news?: Array<{ datetime: number; headline: string; source: string; summary?: string; url: string; image?: string; category?: string }>;
  newsFetchedAt?: string;
}

// Next 14 requires useSearchParams() to be inside a Suspense boundary at
// build time — otherwise prerendering /analyze fails. Wrap the inner page
// (which actually consumes the param) in <Suspense>.
export default function AnalyzePage() {
  return (
    <Suspense fallback={<div className="card p-6 text-center text-[13px] text-[var(--text-muted)]">Loading analyze page...</div>}>
      <AnalyzePageContent />
    </Suspense>
  );
}

// localStorage keys for the last-viewed ticker. Lets the page remember what
// the RM was just reading, so navigating Analyze → Desk → Analyze doesn't
// reset the view to NVDA.
const LAST_TICKER_KEY = "snd.analyze.lastSymbol.v1";
const LAST_MARKET_KEY = "snd.analyze.lastMarket.v1";

function readLastViewed(): { symbol: string | null; market: MarketCode | null } {
  if (typeof window === "undefined") return { symbol: null, market: null };
  try {
    const s = window.localStorage.getItem(LAST_TICKER_KEY);
    const m = window.localStorage.getItem(LAST_MARKET_KEY);
    return { symbol: s, market: (m as MarketCode) || null };
  } catch { return { symbol: null, market: null }; }
}
function writeLastViewed(symbol: string, market: MarketCode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LAST_TICKER_KEY, symbol);
    window.localStorage.setItem(LAST_MARKET_KEY, market);
  } catch {}
}

function AnalyzePageContent() {
  // Source-of-truth precedence:
  //   1. URL param ?symbol= (deep-link from Desk / Pocket — wins, fresh intent)
  //   2. localStorage (the last ticker the user was reading)
  //   3. NVDA default (first-time visit demo)
  const searchParams = useSearchParams();
  const urlSymbol = searchParams?.get("symbol") ?? null;
  const urlMarket = (searchParams?.get("market") ?? "").toUpperCase() as MarketCode;

  const [input, setInput] = useState("NVDA");
  const [market, setMarket] = useState<MarketCode>("US");
  const [data, setData] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // ─── Compare state ────────────────────────────────────────────────
  // When the user taps a "Compare" button on a competitor pill, we fetch
  // that competitor's profile and render a side-by-side table at the
  // bottom. compareRef lets us scroll the user there automatically.
  const [compareData, setCompareData] = useState<Profile | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const compareRef = useRef<HTMLDivElement>(null);

  async function loadCompare(symbol: string, mkt: MarketCode) {
    setCompareLoading(true);
    try {
      const r = await fetch(`/api/stock-profile?symbol=${encodeURIComponent(symbol)}&market=${mkt}`, { cache: "no-store" });
      if (!r.ok) throw new Error("compare lookup failed");
      const j = await r.json() as Profile;
      setCompareData(j);
      // Scroll to comparison after data lands. setTimeout to let render flush.
      setTimeout(() => compareRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
    } catch { setCompareData(null); }
    finally { setCompareLoading(false); }
  }


  async function load(symbol: string, mkt: MarketCode) {
    setLoading(true); setError(null);
    try {
      const r = await fetch(`/api/stock-profile?symbol=${encodeURIComponent(symbol)}&market=${mkt}`, { cache: "no-store" });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j?.error || `Yahoo lookup failed (${r.status})`);
      }
      const j = await r.json() as Profile;
      setData(j);
      // Persist on success so this becomes the new "last viewed". We use the
      // resolved canonical symbol (e.g. "NVDA" not "NVIDIA") so subsequent
      // visits hit the cached endpoint directly.
      writeLastViewed(j.symbol || symbol, j.market || mkt);
    } catch (e: any) {
      setError(e?.message || "Could not load stock profile");
      setData(null);
    } finally { setLoading(false); }
  }

  // Decide which ticker + market to load on mount / URL change.
  // Precedence: URL > localStorage > NVDA.
  useEffect(() => {
    let sym: string;
    let mkt: MarketCode;
    if (urlSymbol) {
      sym = urlSymbol;
      mkt = (urlMarket || "US") as MarketCode;
    } else {
      const last = readLastViewed();
      sym = last.symbol || "NVDA";
      mkt = last.market || "US";
    }
    setInput(sym);
    setMarket(mkt);
    load(sym, mkt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSymbol, urlMarket]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const s = input.trim(); if (!s) return;
    trackEvent("analyze:search", { symbol: s, market });
    load(s, market);
  }

  return (
    <>
      <header className="mb-3">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Client briefing
        </div>
        <h1 className="text-xl font-semibold flex items-center gap-2">
          <LineChart size={18} /> Stock Analyze
        </h1>
        <p className="mt-1 text-[12px] text-[var(--text-muted)]">
          Deep-dive on one stock — friendly explanations, charts, scenarios.
          Tap any <em>Copy</em> button to send the section to your client on WhatsApp.
        </p>
      </header>

      <form onSubmit={handleSubmit} className="card mb-3 flex flex-wrap items-end gap-2 p-3">
        <label className="block flex-1 min-w-[120px]">
          <span className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">Ticker or company name</span>
          <input
            value={input} onChange={(e) => setInput(e.target.value)}
            placeholder="NVDA · Sandisk · 9988 · Western Digital"
            className="input mt-1" autoCapitalize="characters"
          />
        </label>
        <label className="block">
          <span className="text-[11px] uppercase tracking-wider text-[var(--text-muted)]">Market</span>
          <select value={market} onChange={(e) => setMarket(e.target.value as MarketCode)} className="input mt-1">
            {MARKETS.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
          </select>
        </label>
        <button type="submit" className="btn btn-primary h-10 px-4 text-xs" disabled={loading}>
          {loading ? (
            <>
              <svg className="animate-spin" width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
                <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" strokeLinecap="round"/>
              </svg>
              Analyzing…
            </>
          ) : (
            <><Search size={14} /> Analyze</>
          )}
        </button>
      </form>

      {error && (
        <div className="card mb-3 border-l-4 border-l-danger p-3 text-[12.5px]">
          <div className="mb-1 flex items-center gap-2 font-semibold text-danger">
            <AlertTriangle size={14} /> {error}
          </div>
          <p className="text-[var(--text-muted)]">
            Try a company name (e.g. <code>NVIDIA</code>, <code>Sandisk</code>) — the lookup will find the ticker.
            For HK stocks use the 4-digit code (e.g. 9988 with HK market).
          </p>
        </div>
      )}

      {/* Skeleton loader while fetching */}
      {loading && (
        <div className="space-y-3 animate-pulse-none">
          {/* Hero card skeleton */}
          <div className="card p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-2 flex-1">
                <div className="skeleton skeleton-heading" />
                <div className="skeleton skeleton-text narrow" />
              </div>
              <div className="skeleton skeleton-num" style={{ height: 32, width: 90 }} />
            </div>
            <div className="flex gap-2">
              <div className="skeleton skeleton-badge" />
              <div className="skeleton skeleton-badge" style={{ width: 80 }} />
            </div>
          </div>
          {/* Metrics row skeleton */}
          <div className="card p-4">
            <div className="skeleton skeleton-text mid mb-4" />
            <div className="grid grid-cols-2 gap-3">
              {[1,2,3,4,5,6].map((i) => (
                <div key={i} className="space-y-1.5">
                  <div className="skeleton skeleton-text narrow" />
                  <div className="skeleton skeleton-num" />
                </div>
              ))}
            </div>
          </div>
          {/* Analyst card skeleton */}
          <div className="card p-4 space-y-2">
            <div className="skeleton skeleton-text mid" />
            <div className="skeleton" style={{ height: 8, borderRadius: 999 }} />
            <div className="flex justify-between">
              <div className="skeleton skeleton-text narrow" />
              <div className="skeleton skeleton-text narrow" />
            </div>
          </div>
        </div>
      )}

      {data && !loading && (
        <>
          {data.inputSymbol && data.inputSymbol.toUpperCase() !== data.symbol && (
            <div className="card mb-3 border-l-4 border-l-accent p-2.5 text-[12px]">
              <span className="text-[var(--text-muted)]">Resolved &ldquo;{data.inputSymbol}&rdquo; → </span>
              <strong className="font-mono">{data.symbol}</strong>
            </div>
          )}
          {data.warnings && data.warnings.length > 0 && (
            <div className="card mb-3 border-l-4 border-l-warning p-2.5 text-[11.5px] text-[var(--text-muted)]">
              {data.warnings.map((w, i) => <div key={i}>⚠ {w}</div>)}
            </div>
          )}
          {/* Share bar — one-tap to post this stock as a card in Chat */}
          <div className="card mb-3 flex items-center justify-between gap-2 p-2.5">
            <div className="min-w-0 flex items-center gap-2">
              <TrendingUp size={13} className="flex-shrink-0 text-accent" />
              <div className="min-w-0">
                <span className="font-mono font-semibold text-[13px]">{data.symbol}</span>
                <span className="ml-1.5 text-[11px] text-[var(--text-muted)] truncate">{data.snapshot.longName}</span>
              </div>
            </div>
            {CHAT_ENABLED && <ShareToChatButton data={data} />}
          </div>
          <BackgroundCard data={data} />
          <CompetitorsCard data={data} onCompare={loadCompare} />
          <FundamentalsCard data={data} />
          <RangeCard data={data} />
          <CapitalStructureCard data={data} />
          <RevenueTrendCard data={data} />
          <EarningsCard data={data} />
          <PriceChartCard data={data} />
          <AnalystRecCard data={data} />
          <NextEarningsCard data={data} />
          <UpgradesCard data={data} />
          <RecentNewsCard data={data} />
          <ScenariosCard data={data} />
          <CompareCard a={data} b={compareData} loading={compareLoading} sectionRef={compareRef} />
        </>
      )}

      <p className="mt-3 text-[11px] text-[var(--text-muted)]">
        Data from Yahoo Finance and Finnhub (fallback). Fundamentals refresh on every lookup — beta,
        forward PE, EPS, FCF, debt all live. Recent news pulls fresh headlines from the last 7 days
        each time this tab opens. Price history is weekly over 5 years.
        The verdicts and scenarios are heuristics — review the wording before sending to a real client.
      </p>
    </>
  );
}

/* ───────────── BACKGROUND CARD ───────────── */
function BackgroundCard({ data }: { data: Profile }) {
  const hook = STOCK_HOOKS[data.symbol];
  const intro = hook?.hook ?? genericHook(data.snapshot.longName, data.profile.summary);
  const hq = [data.profile.city, data.profile.state, data.profile.country].filter(Boolean).join(", ");
  // What-they-do — prefer curated, otherwise show a longer excerpt of
  // Yahoo's summary (up to ~500 chars so a newbie can actually learn).
  const whatTheyDo = hook?.whatTheyDo ?? data.profile.summary?.slice(0, 500) ?? "—";
  const howTheyMakeMoney = hook?.howTheyMakeMoney ?? null;

  const wa = useMemo(() => {
    const lines: string[] = [];
    lines.push(`📊 *${data.snapshot.longName}* (${data.symbol})`);
    lines.push("");
    lines.push(intro);
    lines.push("");
    lines.push("*What they do:*");
    lines.push(whatTheyDo);
    if (howTheyMakeMoney) {
      lines.push("");
      lines.push("*How they make money:* " + howTheyMakeMoney);
    }
    if (hook?.familiarProducts?.length) {
      lines.push("");
      lines.push("*Familiar products:* " + hook.familiarProducts.join(" · "));
    }
    if (hook?.whyItMoves?.length) {
      lines.push("");
      lines.push("*What moves the share price:*");
      hook.whyItMoves.forEach((w) => lines.push("• " + w));
    }
    if (hook?.malaysiaTie) {
      lines.push("");
      lines.push("🇲🇾 *Malaysia connection:* " + hook.malaysiaTie);
    } else if (hook?.noMalaysiaTie) {
      lines.push("");
      lines.push("🇲🇾 *Malaysia connection:* No direct Malaysian operations or partnership.");
    }
    if (hook?.founded) lines.push("\n*Founded:* " + hook.founded);
    if (hook?.listedSince) lines.push("*Listed:* " + hook.listedSince);
    if (hq) lines.push("*Headquarters:* " + hq);
    if (data.profile.sector) lines.push(`*Sector:* ${data.profile.sector}${data.profile.industry ? ` · ${data.profile.industry}` : ""}`);
    if (data.profile.fullTimeEmployees) lines.push(`*Employees:* ${data.profile.fullTimeEmployees.toLocaleString()}`);
    return lines.join("\n");
  }, [data, hook, intro, whatTheyDo, howTheyMakeMoney, hq]);

  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <Building2 size={11} className="mr-1 inline" /> Background
          </div>
          <h2 className="text-lg font-semibold">{data.snapshot.longName}</h2>
          <div className="text-[11px] text-[var(--text-muted)]">{data.symbol} · {data.snapshot.exchange ?? data.market} · {data.snapshot.currency ?? ""}</div>
        </div>
        <CopyButton text={wa} label="Copy to client" />
      </header>

      {/* HOOK — relatable opener, even for stocks not in our curated list */}
      <div className="rounded-xl border border-l-4 border-l-accent border-[var(--line)] bg-[var(--surface-2)] p-3 text-[13.5px] leading-relaxed">
        <Sparkles size={13} className="float-left mr-1.5 mt-0.5 text-accent" />
        {intro}
      </div>

      {/* WHAT THEY DO — always full-width so newbie gets the proper paragraph */}
      <div className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-3">
        <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">What they do</div>
        <p className="mt-1 text-[12.5px] leading-relaxed">{whatTheyDo}</p>
      </div>

      {/* HOW THEY MAKE MONEY — only for curated stocks (high-value info) */}
      {howTheyMakeMoney && (
        <div className="mt-2 rounded-xl border border-l-4 border-l-success border-[var(--line)] bg-[var(--surface-2)] p-3">
          <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">💰 How they make money</div>
          <p className="mt-1 text-[12.5px] leading-relaxed">{howTheyMakeMoney}</p>
        </div>
      )}

      {/* WHY IT MOVES — share-price drivers */}
      {hook?.whyItMoves?.length && (
        <div className="mt-2 rounded-xl border border-l-4 border-l-warning border-[var(--line)] bg-[var(--surface-2)] p-3">
          <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">📈 What moves the share price</div>
          <ul className="mt-1 space-y-1 text-[12.5px] leading-relaxed">
            {hook.whyItMoves.map((w, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-warning">•</span><span>{w}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* FAMILIAR PRODUCTS */}
      {hook?.familiarProducts?.length ? (
        <div className="mt-2 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-3">
          <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Products you might know</div>
          <ul className="mt-1 list-disc pl-5 text-[12.5px] leading-relaxed marker:text-accent">
            {hook.familiarProducts.map((p, i) => <li key={i}>{p}</li>)}
          </ul>
        </div>
      ) : null}

      {/* MALAYSIA CONNECTION — explicit yes/no */}
      {(hook?.malaysiaTie || hook?.noMalaysiaTie) && (
        <div className={`mt-2 rounded-xl border border-l-4 p-3 ${hook?.malaysiaTie ? "border-l-warning border-[var(--line)] bg-[var(--surface-2)]" : "border-l-[var(--text-muted)] border-[var(--line)] bg-[var(--surface-2)]"}`}>
          <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">🇲🇾 Malaysia connection</div>
          <p className="mt-1 text-[12.5px] leading-relaxed">
            {hook?.malaysiaTie ?? "No direct Malaysian operations or business partnership that we've documented for this company."}
          </p>
        </div>
      )}

      {/* COMPANY FACTS — compact grid */}
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {hook?.founded && (
          <Pill label="Founded" body={<div className="flex items-center gap-1.5"><Calendar size={12} className="text-[var(--text-muted)]" />{hook.founded}</div>} />
        )}
        {hook?.listedSince && (
          <Pill label="Listed since" body={<div className="flex items-center gap-1.5"><TrendingUp size={12} className="text-[var(--text-muted)]" />{hook.listedSince}</div>} />
        )}
        <Pill label="Headquarters" body={
          <div className="flex items-center gap-1.5"><MapPin size={12} className="text-[var(--text-muted)]" /><span>{hq || "—"}</span></div>
        } />
        <Pill label="Sector / industry" body={
          <span>{data.profile.sector ?? "—"}{data.profile.industry && <span className="text-[var(--text-muted)]"> · {data.profile.industry}</span>}</span>
        } />
        <Pill label="Employees" body={<div className="flex items-center gap-1.5"><Users size={12} className="text-[var(--text-muted)]" />{data.profile.fullTimeEmployees != null ? data.profile.fullTimeEmployees.toLocaleString() : "—"}</div>} />
        {data.profile.website && (
          <Pill label="Website" body={
            <a href={data.profile.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
              {data.profile.website.replace(/^https?:\/\//, "")} <ExternalLink size={11} />
            </a>
          } />
        )}
      </div>

      {/* Friendly nudge for stocks without curated content so we can prioritise expansion */}
      {!hook && (
        <p className="mt-3 text-[10.5px] text-[var(--text-muted)]">
          ℹ️ Detailed hook + Malaysia tie for this ticker not yet curated. The summary above comes from Yahoo Finance.
          For deeper coverage on this name, request an addition to the stock-hook library.
        </p>
      )}
    </section>
  );
}

/* ───────────── FUNDAMENTALS ───────────── */
function FundamentalsCard({ data }: { data: Profile }) {
  const f = data.fundamentals; const s = data.snapshot;
  const fmtCcy = (n: number | null) => n == null ? "—" : (data.snapshot.currency || "USD") + " " + fmtNum(n);
  const fmtBig = (n: number | null) => n == null ? "—" : (data.snapshot.currency || "USD") + " " + fmtBigNum(n);
  const fmtPct = (n: number | null) => n == null ? "—" : `${(n * 100).toFixed(1)}%`;
  const fmtX = (n: number | null) => n == null ? "—" : `${n.toFixed(1)}×`;
  const fmtPctSigned = (n: number | null) => n == null ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`;

  const verdict = useMemo(() => {
    if (f.forwardPE == null) return null;
    if (f.pegRatio != null) {
      if (f.pegRatio < 1) return { tone: "below", label: "Looks below fair value", note: `PEG ${f.pegRatio.toFixed(2)} (< 1.0 = growth not fully priced in).` };
      if (f.pegRatio < 1.5) return { tone: "at", label: "Looks around fair value", note: `PEG ${f.pegRatio.toFixed(2)} (1.0–1.5 typical).` };
      return { tone: "above", label: "Looks above fair value", note: `PEG ${f.pegRatio.toFixed(2)} (> 1.5 = priced for high growth).` };
    }
    if (f.forwardPE < 15) return { tone: "below", label: "Looks below fair value", note: `Fwd P/E ${f.forwardPE.toFixed(1)} (< 15 = cheap on earnings).` };
    if (f.forwardPE < 25) return { tone: "at", label: "Looks around fair value", note: `Fwd P/E ${f.forwardPE.toFixed(1)} (15–25 typical).` };
    return { tone: "above", label: "Looks above fair value", note: `Fwd P/E ${f.forwardPE.toFixed(1)} (> 25 = priced for high growth).` };
  }, [f]);

  const wa = useMemo(() => {
    const lines: string[] = [];
    lines.push(`📈 *${data.symbol} — Fundamentals snapshot*`);
    lines.push("");
    lines.push(`💰 Price: ${fmtCcy(s.price)} · Market cap: ${fmtBig(s.marketCap)}`);
    lines.push(`📅 30-day move: ${fmtPctSigned(s.perf30d)}`);
    lines.push("");
    lines.push(`📊 Forward P/E: ${fmtX(f.forwardPE)} · EV/Sales: ${fmtX(f.evRevenue)}`);
    lines.push(`📈 Revenue growth (last Q): ${fmtPctSigned(f.revenueGrowth != null ? f.revenueGrowth * 100 : null)}`);
    lines.push(`📈 Earnings growth (last Q): ${fmtPctSigned(f.earningsGrowth != null ? f.earningsGrowth * 100 : null)}`);
    lines.push("");
    lines.push(`💵 Cash: ${fmtBig(f.totalCash)} · Debt: ${fmtBig(f.totalDebt)} · Net: ${fmtBig((f.totalCash ?? 0) - (f.totalDebt ?? 0))}`);
    if (verdict) {
      lines.push("");
      lines.push(`*Verdict:* ${verdict.label}. ${verdict.note}`);
    }
    return lines.join("\n");
  }, [data, f, s, verdict]);

  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <BarChart3 size={11} className="mr-1 inline" /> Fundamentals
          </div>
          <h2 className="text-lg font-semibold">Snapshot in 4 numbers</h2>
        </div>
        <CopyButton text={wa} label="Copy" />
      </header>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Num label="Price" big={fmtCcy(s.price)} sub={`Cap ${fmtBig(s.marketCap)}`} />
        <Num label="30-day move" big={fmtPctSigned(s.perf30d)} sub={`52w ${fmtNum(s.low52)} – ${fmtNum(s.high52)}`} tone={s.perf30d != null ? (s.perf30d >= 0 ? "pos" : "neg") : "neutral"} />
        <Num label="Forward P/E" big={fmtX(f.forwardPE)} sub={`EV/Sales ${fmtX(f.evRevenue)}`} />
        <Num label="Revenue growth (Q)" big={f.revenueGrowth != null ? `${f.revenueGrowth >= 0 ? "+" : ""}${(f.revenueGrowth * 100).toFixed(1)}%` : "—"} sub={`EPS gr. ${fmtPctSigned(f.earningsGrowth != null ? f.earningsGrowth * 100 : null)}`} tone={f.revenueGrowth != null ? (f.revenueGrowth >= 0 ? "pos" : "neg") : "neutral"} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Num label="Cash" big={fmtBig(f.totalCash)} />
        <Num label="Debt" big={fmtBig(f.totalDebt)} />
        <Num label="Net cash" big={fmtBig((f.totalCash ?? 0) - (f.totalDebt ?? 0))} tone={(f.totalCash ?? 0) - (f.totalDebt ?? 0) >= 0 ? "pos" : "neg"} />
        <Num label="Profit margin" big={fmtPct(f.profitMargin)} sub={`Op. ${fmtPct(f.operatingMargin)}`} />
      </div>
      {verdict && (
        <div className={`mt-3 rounded-xl border p-3 text-[13px] ${
          verdict.tone === "below" ? "border-success/40 bg-successBg text-success dark:bg-success/10" :
          verdict.tone === "above" ? "border-warning/40 bg-[var(--surface-2)] text-warning" :
          "border-[var(--line)] bg-[var(--surface-2)] text-[var(--text)]"
        }`}>
          <strong>Verdict:</strong> {verdict.label}. <span className="opacity-80">{verdict.note}</span>
        </div>
      )}
    </section>
  );
}

/* ───────────── 52-WEEK RANGE ───────────── */
function RangeCard({ data }: { data: Profile }) {
  const { low52, high52, price, currency } = data.snapshot;
  if (low52 == null || high52 == null || price == null) return null;
  const pct = Math.max(0, Math.min(100, ((price - low52) / (high52 - low52)) * 100));
  const ccy = currency || "";
  const wa = `📊 *${data.symbol} — 52-week range*\n${ccy} ${low52.toFixed(2)} (low) → ${ccy} ${high52.toFixed(2)} (high)\nCurrent ${ccy} ${price.toFixed(2)} = ${pct.toFixed(0)}% of the way up.\n${pct < 33 ? "Trading in the LOWER third — value zone." : pct > 66 ? "Trading in the UPPER third — momentum zone, watch out for pullback." : "Trading in the MIDDLE — fair value zone."}`;

  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <Activity size={11} className="mr-1 inline" /> Where it sits
          </div>
          <h2 className="text-lg font-semibold">52-week range</h2>
        </div>
        <CopyButton text={wa} label="Copy" />
      </header>
      <div className="rounded-xl bg-[var(--surface-2)] p-3">
        <div className="mb-1 flex justify-between text-[11px] text-[var(--text-muted)]">
          <span>Low {ccy} {low52.toFixed(2)}</span>
          <span>High {ccy} {high52.toFixed(2)}</span>
        </div>
        <div className="relative h-3 overflow-hidden rounded-full" style={{
          background: `linear-gradient(90deg, ${PALETTE.pos}33 0%, ${PALETTE.warn}33 50%, ${PALETTE.neg}33 100%)`,
        }}>
          <div
            className="absolute top-1/2 h-5 w-1 -translate-y-1/2 rounded-full"
            style={{ left: `calc(${pct}% - 2px)`, background: PALETTE.primary, boxShadow: `0 0 10px ${PALETTE.primary}` }}
          />
        </div>
        <div className="mt-2 text-center text-[12px]">
          <span className="font-semibold tabular text-[14px]">{ccy} {price.toFixed(2)}</span>
          <span className="ml-2 text-[var(--text-muted)]">at {pct.toFixed(0)}% of range</span>
        </div>
        <p className="mt-2 text-center text-[11.5px] text-[var(--text-muted)]">
          {pct < 33 ? "🟢 Lower third — closer to value zone." :
           pct > 66 ? "🟡 Upper third — momentum zone, less margin of safety." :
           "⚪ Middle of range — balanced."}
        </p>
      </div>
    </section>
  );
}

/* ───────────── CAPITAL STRUCTURE PIE ───────────── */
function CapitalStructureCard({ data }: { data: Profile }) {
  const ref = useRef<HTMLDivElement>(null);
  const { totalCash, totalDebt } = data.fundamentals;
  const { marketCap, currency } = data.snapshot;
  if (totalCash == null && totalDebt == null && marketCap == null) return null;
  const cash = totalCash ?? 0;
  const debt = totalDebt ?? 0;
  // Equity proxy = market cap minus net cash. For visualisation only.
  const equity = Math.max(0, (marketCap ?? 0) - Math.max(0, cash - debt));
  const pieData = [
    { name: "Cash", value: cash, color: PALETTE.pos },
    { name: "Debt", value: debt, color: PALETTE.neg },
    { name: "Equity (market cap − net cash)", value: equity, color: PALETTE.primary },
  ].filter((d) => d.value > 0);
  if (pieData.length === 0) return null;
  const ccy = currency || "";
  const netCash = cash - debt;
  const healthVerdict = netCash >= 0
    ? `Net cash position of ${ccy} ${fmtBigNum(netCash)} — balance sheet is strong.`
    : `Net debt position of ${ccy} ${fmtBigNum(Math.abs(netCash))} — they owe more than they hold.`;

  const wa = `💼 *${data.symbol} — Capital structure*\nCash: ${ccy} ${fmtBigNum(cash)}\nDebt: ${ccy} ${fmtBigNum(debt)}\nMarket cap: ${ccy} ${fmtBigNum(marketCap)}\n\n${healthVerdict}`;

  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <PieChart size={11} className="mr-1 inline" /> Balance sheet health
          </div>
          <h2 className="text-lg font-semibold">Capital structure</h2>
        </div>
        <div className="flex gap-1.5">
          <DownloadButton targetRef={ref} filename={`${data.symbol}-capital.png`} />
          <CopyButton text={wa} label="Copy" />
        </div>
      </header>
      <div ref={ref} className="rounded-xl bg-[var(--surface-2)] p-3">
        <div style={{ width: "100%", height: 220 }}>
          <ResponsiveContainer>
            <RPieChart>
              <Pie
                data={pieData}
                dataKey="value"
                nameKey="name"
                cx="50%" cy="50%"
                innerRadius={50} outerRadius={85}
                paddingAngle={2}
                stroke="rgba(0,0,0,0.2)"
                strokeWidth={1}
              >
                {pieData.map((entry, idx) => <Cell key={idx} fill={entry.color} />)}
              </Pie>
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(v: any) => `${ccy} ${fmtBigNum(Number(v))}`}
              />
              <Legend wrapperStyle={{ fontSize: 11, paddingTop: 8 }} iconType="circle" />
            </RPieChart>
          </ResponsiveContainer>
        </div>
        <p className="mt-1 text-center text-[12px]">
          <span className={`font-semibold ${netCash >= 0 ? "text-[var(--text)]" : "text-warning"}`}>
            {netCash >= 0 ? "✓ " : "⚠ "}{healthVerdict}
          </span>
        </p>
      </div>
    </section>
  );
}

/* ───────────── REVENUE & PROFIT TREND ───────────── */
function RevenueTrendCard({ data }: { data: Profile }) {
  const ref = useRef<HTMLDivElement>(null);
  if (!data.income || data.income.length === 0) return null;
  const rows = data.income.map((r) => ({
    year: r.year.toString(),
    revenue: r.revenue / 1e9, // billions for readable axis
    netIncome: r.netIncome != null ? r.netIncome / 1e9 : 0,
    margin: r.netIncome != null && r.revenue > 0 ? (r.netIncome / r.revenue) * 100 : 0,
  }));
  const ccy = data.snapshot.currency || "";
  const first = rows[0], last = rows[rows.length - 1];
  const revGrowthCagr = first.revenue > 0 && rows.length > 1
    ? (Math.pow(last.revenue / first.revenue, 1 / (rows.length - 1)) - 1) * 100
    : null;

  const wa = `📈 *${data.symbol} — Revenue & profit trend*\n${rows.map(r => `${r.year}: ${ccy} ${r.revenue.toFixed(1)}B revenue · ${r.netIncome.toFixed(1)}B profit (${r.margin.toFixed(1)}% margin)`).join("\n")}\n\n${revGrowthCagr != null ? `Revenue CAGR (${rows.length}y): ${revGrowthCagr >= 0 ? "+" : ""}${revGrowthCagr.toFixed(1)}%/year` : ""}`;

  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <DollarSign size={11} className="mr-1 inline" /> Money story
          </div>
          <h2 className="text-lg font-semibold">Revenue &amp; profit — last {rows.length} years</h2>
          {revGrowthCagr != null && (
            <div className="text-[11px] text-[var(--text-muted)]">
              Revenue growing <strong className={revGrowthCagr >= 0 ? "text-success" : "text-danger"}>{revGrowthCagr >= 0 ? "+" : ""}{revGrowthCagr.toFixed(1)}%/year</strong> on average
            </div>
          )}
        </div>
        <div className="flex gap-1.5">
          <DownloadButton targetRef={ref} filename={`${data.symbol}-revenue.png`} />
          <CopyButton text={wa} label="Copy" />
        </div>
      </header>
      <div ref={ref} className="rounded-xl bg-[var(--surface-2)] p-3">
        <div style={{ width: "100%", height: 220 }}>
          <ResponsiveContainer>
            <ComposedChart data={rows} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={PALETTE.grid} vertical={false} />
              <XAxis dataKey="year" tick={{ fontSize: 11, fill: "#9CA3AF" }} />
              <YAxis yAxisId="left" tick={{ fontSize: 10, fill: "#9CA3AF" }} tickFormatter={(v) => `${v.toFixed(0)}B`} />
              <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: "#9CA3AF" }} tickFormatter={(v) => `${v.toFixed(0)}%`} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(v: any, name: string) => {
                  if (name === "Net margin") return `${Number(v).toFixed(1)}%`;
                  return `${ccy} ${Number(v).toFixed(2)}B`;
                }}
              />
              <Legend wrapperStyle={{ fontSize: 11, paddingTop: 8 }} iconType="circle" />
              <Bar yAxisId="left" dataKey="revenue" name="Revenue" fill={PALETTE.primary} radius={[6, 6, 0, 0]} />
              <Bar yAxisId="left" dataKey="netIncome" name="Net profit" fill={PALETTE.gold} radius={[6, 6, 0, 0]} />
              <Line yAxisId="right" type="monotone" dataKey="margin" name="Net margin" stroke={PALETTE.accent} strokeWidth={2} dot={{ fill: PALETTE.accent, r: 4 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
}

/* ───────────── EARNINGS HISTORY ───────────── */
function EarningsCard({ data }: { data: Profile }) {
  const rows = data.earnings.filter((r) => r.estimate != null || r.actual != null);
  const ref = useRef<HTMLDivElement>(null);
  const wa = useMemo(() => {
    if (!rows.length) return `📊 ${data.symbol}: No recent earnings history available.`;
    const lines = [`📊 *${data.symbol} — Last ${rows.length} quarters earnings*`, ""];
    for (const r of rows) {
      const e = r.estimate != null ? r.estimate.toFixed(2) : "—";
      const a = r.actual != null ? r.actual.toFixed(2) : "—";
      const emoji = r.verdict === "beat" ? "✅" : r.verdict === "miss" ? "❌" : r.verdict === "inline" ? "➖" : "—";
      const sp = r.surprisePct != null ? ` (${r.surprisePct >= 0 ? "+" : ""}${r.surprisePct.toFixed(1)}%)` : "";
      lines.push(`${emoji} ${r.quarter || "—"}: actual ${a} vs est ${e}${sp}`);
    }
    return lines.join("\n");
  }, [data.symbol, rows]);

  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <TrendingUp size={11} className="mr-1 inline" /> Earnings track record
          </div>
          <h2 className="text-lg font-semibold">Beat or miss — last {rows.length} quarters</h2>
        </div>
        <div className="flex gap-1.5">
          <DownloadButton targetRef={ref} filename={`${data.symbol}-earnings.png`} />
          <CopyButton text={wa} label="Copy" />
        </div>
      </header>
      {rows.length === 0 ? (
        <p className="text-[12.5px] text-[var(--text-muted)]">No recent earnings data available.</p>
      ) : (
        <div ref={ref} className="rounded-xl bg-[var(--surface-2)] p-3">
          <div style={{ width: "100%", height: 200 }}>
            <ResponsiveContainer>
              <BarChart data={rows} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={PALETTE.grid} vertical={false} />
                <XAxis dataKey="quarter" tick={{ fontSize: 10, fill: "#9CA3AF" }} />
                <YAxis tick={{ fontSize: 10, fill: "#9CA3AF" }} />
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: any) => typeof v === "number" ? v.toFixed(2) : v} />
                <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" />
                <Legend wrapperStyle={{ fontSize: 11, paddingTop: 8 }} iconType="circle" />
                <Bar dataKey="estimate" name="Estimate" fill={PALETTE.muted} opacity={0.5} radius={[4, 4, 0, 0]} />
                <Bar dataKey="actual" name="Actual" radius={[4, 4, 0, 0]}>
                  {rows.map((r, i) => (
                    <Cell key={i} fill={
                      r.verdict === "beat" ? PALETTE.pos :
                      r.verdict === "miss" ? PALETTE.neg :
                      PALETTE.warn
                    } />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11.5px] sm:grid-cols-4">
            {rows.map((r) => (
              <div key={r.quarter} className="rounded-lg border border-[var(--line)] p-2">
                <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">{r.quarter || "—"}</div>
                <div className="mt-0.5 flex items-baseline gap-1.5">
                  <span className="tabular font-semibold">{r.actual != null ? r.actual.toFixed(2) : "—"}</span>
                  <span className="text-[10px] text-[var(--text-muted)]">vs {r.estimate != null ? r.estimate.toFixed(2) : "—"}</span>
                </div>
                <span
                  className="mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider"
                  style={{
                    background: r.verdict === "beat" ? `${PALETTE.pos}26` : r.verdict === "miss" ? `${PALETTE.neg}26` : `${PALETTE.warn}26`,
                    color: r.verdict === "beat" ? PALETTE.pos : r.verdict === "miss" ? PALETTE.neg : PALETTE.warn,
                  }}
                >
                  {r.verdict === "beat" ? "✓ Beat" : r.verdict === "miss" ? "✗ Miss" : r.verdict === "inline" ? "= Inline" : "—"}
                  {r.surprisePct != null && <span className="ml-1 font-normal opacity-75">{r.surprisePct >= 0 ? "+" : ""}{r.surprisePct.toFixed(1)}%</span>}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/* ───────────── 5Y PRICE CHART ───────────── */
function PriceChartCard({ data }: { data: Profile }) {
  const ref = useRef<HTMLDivElement>(null);
  const series = data.priceHistory.map((p) => ({ d: new Date(p.t).toISOString().slice(0, 7), c: p.c }));
  if (series.length === 0) return null;
  const first = series[0].c, last = series[series.length - 1].c;
  const totalReturn = ((last - first) / first) * 100;
  const wa = `📈 *${data.symbol} — 5-year price story*\n\nFrom ${data.snapshot.currency || ""} ${first.toFixed(2)} (${series[0].d}) → ${data.snapshot.currency || ""} ${last.toFixed(2)} (today). Total return: ${totalReturn >= 0 ? "+" : ""}${totalReturn.toFixed(0)}% over 5 years.`;
  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <LineChart size={11} className="mr-1 inline" /> Price journey
          </div>
          <h2 className="text-lg font-semibold">5-year weekly close</h2>
          <div className="text-[11px] text-[var(--text-muted)]">
            Total return: <strong style={{ color: totalReturn >= 0 ? PALETTE.pos : PALETTE.neg }}>{totalReturn >= 0 ? "+" : ""}{totalReturn.toFixed(0)}%</strong>
          </div>
        </div>
        <div className="flex gap-1.5">
          <DownloadButton targetRef={ref} filename={`${data.symbol}-5y-price.png`} />
          <CopyButton text={wa} label="Copy" />
        </div>
      </header>
      <div ref={ref} className="rounded-xl bg-[var(--surface-2)] p-3">
        <div style={{ width: "100%", height: 240 }}>
          <ResponsiveContainer>
            <RLineChart data={series} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
              <defs>
                <linearGradient id="priceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={PALETTE.primary} stopOpacity={0.3} />
                  <stop offset="100%" stopColor={PALETTE.primary} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={PALETTE.grid} vertical={false} />
              <XAxis dataKey="d" tick={{ fontSize: 10, fill: "#9CA3AF" }} interval={Math.floor(series.length / 8)} />
              <YAxis tick={{ fontSize: 10, fill: "#9CA3AF" }} domain={["auto", "auto"]} />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Line type="monotone" dataKey="c" stroke={PALETTE.primary} strokeWidth={2.2} dot={false} fill="url(#priceFill)" />
            </RLineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
}

/* ───────────── ANALYST RECOMMENDATION ───────────── */
function AnalystRecCard({ data }: { data: Profile }) {
  const r = data.analystRec;
  if (!r) return null;
  const total = r.strongBuy + r.buy + r.hold + r.sell + r.strongSell;
  if (total === 0) return null;
  const segments = [
    { name: "Strong Buy", n: r.strongBuy, color: "#5FA77E" },
    { name: "Buy", n: r.buy, color: PALETTE.pos },
    { name: "Hold", n: r.hold, color: PALETTE.warn },
    { name: "Sell", n: r.sell, color: "#D88A82" },
    { name: "Strong Sell", n: r.strongSell, color: PALETTE.neg },
  ];
  const bullish = r.strongBuy + r.buy;
  const bearish = r.sell + r.strongSell;
  const verdict = bullish > bearish + r.hold ? "Strongly bullish" :
                  bullish > bearish ? "Mostly bullish" :
                  bearish > bullish ? "Cautious / bearish" : "Mixed views";
  const wa = `🎯 *${data.symbol} — Analyst sentiment* (${total} analysts)\n` +
    `Strong Buy: ${r.strongBuy} · Buy: ${r.buy} · Hold: ${r.hold} · Sell: ${r.sell} · Strong Sell: ${r.strongSell}\n\n*${verdict}* — ${bullish} bulls, ${bearish} bears.`;
  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <Users size={11} className="mr-1 inline" /> Wall Street view
          </div>
          <h2 className="text-lg font-semibold">Analyst recommendations · {total} analysts</h2>
          <div className="text-[11px]" style={{ color: bullish > bearish ? PALETTE.pos : bearish > bullish ? PALETTE.neg : PALETTE.warn }}>
            {verdict}
          </div>
        </div>
        <CopyButton text={wa} label="Copy" />
      </header>
      <div className="rounded-xl bg-[var(--surface-2)] p-3">
        <div className="flex h-7 overflow-hidden rounded-full">
          {segments.map((s) => s.n > 0 && (
            <div
              key={s.name}
              className="flex items-center justify-center text-[10px] font-semibold text-white/90"
              style={{ width: `${(s.n / total) * 100}%`, background: s.color, minWidth: 24 }}
              title={`${s.name}: ${s.n}`}
            >
              {s.n}
            </div>
          ))}
        </div>
        <div className="mt-2 grid grid-cols-5 gap-1 text-center text-[10.5px]">
          {segments.map((s) => (
            <div key={s.name}>
              <div className="mx-auto mb-0.5 h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
              <div className="text-[var(--text-muted)] leading-tight">{s.name}</div>
              <div className="tabular font-semibold">{s.n}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ───────────── NEXT EARNINGS DATE ───────────── */
function NextEarningsCard({ data }: { data: Profile }) {
  const e = data.nextEarnings;
  if (!e || !e.date) return null;
  const ccy = data.snapshot.currency || "";
  const daysAway = Math.round((new Date(e.date).getTime() - Date.now()) / 86400000);
  const wa = `📅 *${data.symbol} — Next catalyst*\nNext earnings: *${e.date}* (${daysAway >= 0 ? `in ${daysAway} days` : `${-daysAway} days ago`}).\nEPS estimate: ${e.epsEstimate?.toFixed(2) ?? "—"} (range ${e.epsLow?.toFixed(2) ?? "—"} to ${e.epsHigh?.toFixed(2) ?? "—"}).${e.revenueEstimate != null ? `\nRevenue estimate: ${ccy} ${fmtBigNum(e.revenueEstimate)}` : ""}\n\nA beat could push price up, a miss could trigger selloff. Watch this date.`;
  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <Calendar size={11} className="mr-1 inline" /> Next catalyst
          </div>
          <h2 className="text-lg font-semibold">Upcoming earnings · {e.date}</h2>
          <div className="text-[11px] text-[var(--text-muted)]">
            {daysAway >= 0 ? `In ${daysAway} day${daysAway === 1 ? "" : "s"}` : `${-daysAway} day${-daysAway === 1 ? "" : "s"} ago`}
          </div>
        </div>
        <CopyButton text={wa} label="Copy" />
      </header>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Num label="EPS estimate" big={e.epsEstimate != null ? e.epsEstimate.toFixed(2) : "—"} sub={`Range ${e.epsLow?.toFixed(2) ?? "—"} – ${e.epsHigh?.toFixed(2) ?? "—"}`} />
        {e.revenueEstimate != null && (
          <Num label="Revenue est." big={`${ccy} ${fmtBigNum(e.revenueEstimate)}`} sub={`Range ${fmtBigNum(e.revenueLow)} – ${fmtBigNum(e.revenueHigh)}`} />
        )}
        <Num label="Days to report" big={daysAway >= 0 ? `${daysAway} days` : "passed"} tone={daysAway >= 0 && daysAway <= 14 ? "pos" : "neutral"} />
      </div>
    </section>
  );
}

/* ───────────── RECENT COMPANY NEWS (last 7 days, Finnhub) ─────────────
   Shows up-to-date headlines about the stock. Pulls fresh on every lookup
   so the Analyze tab never feels static — reflects customer wins,
   competitor moves, product launches, earnings commentary as they happen. */
function RecentNewsCard({ data }: { data: Profile }) {
  if (!data.news || data.news.length === 0) return null;
  const fmtDate = (ts: number) => {
    const d = new Date(ts * 1000);
    const now = Date.now();
    const diffH = (now - d.getTime()) / 3_600_000;
    if (diffH < 1) return `${Math.round(diffH * 60)}m ago`;
    if (diffH < 24) return `${Math.round(diffH)}h ago`;
    return `${Math.round(diffH / 24)}d ago`;
  };
  return (
    <section className="card mb-3 p-4">
      <header className="mb-3 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            📰 Last 7 days
          </div>
          <h2 className="text-lg font-semibold">Recent news</h2>
        </div>
        {data.newsFetchedAt && (
          <span className="text-[10px] text-[var(--text-muted)]">
            Refreshed {new Date(data.newsFetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
        )}
      </header>
      <ul className="divide-y divide-[var(--line)]">
        {data.news.slice(0, 8).map((n, i) => (
          <li key={i} className="py-2">
            <a href={n.url} target="_blank" rel="noopener noreferrer" className="group block">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[12.5px] font-semibold leading-snug text-[var(--text)] group-hover:text-accent">
                  {n.headline}
                </span>
                <span className="shrink-0 text-[10px] tabular text-[var(--text-muted)]">
                  {fmtDate(n.datetime)}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-[var(--text-muted)]">
                <span className="truncate">{n.source}</span>
                {n.category && <span>· {n.category}</span>}
              </div>
              {n.summary && (
                <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[var(--text-muted)]">
                  {n.summary}
                </p>
              )}
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-[10px] text-[var(--text-muted)]">
        Pulled live from Finnhub each time you open this page — never cached. Click any headline to open the full article.
      </p>
    </section>
  );
}

/* ───────────── RECENT UPGRADES / DOWNGRADES ───────────── */
function UpgradesCard({ data }: { data: Profile }) {
  if (!data.upgrades || data.upgrades.length === 0) return null;
  const wa = `📰 *${data.symbol} — Recent analyst rating changes*\n` +
    data.upgrades.slice(0, 5).map(u => `${u.date}: ${u.firm} — ${u.action ?? "?"} from "${u.fromGrade ?? "—"}" to "${u.toGrade ?? "—"}"`).join("\n");
  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <ArrowUpRight size={11} className="mr-1 inline" /> Latest moves
          </div>
          <h2 className="text-lg font-semibold">Recent rating changes</h2>
        </div>
        <CopyButton text={wa} label="Copy" />
      </header>
      <div className="overflow-x-auto rounded-xl bg-[var(--surface-2)]">
        <table className="w-full text-[11.5px]">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              <th className="p-2 text-left">Date</th>
              <th className="p-2 text-left">Firm</th>
              <th className="p-2 text-left">Action</th>
              <th className="p-2 text-left">Rating</th>
            </tr>
          </thead>
          <tbody>
            {data.upgrades.slice(0, 6).map((u, i) => {
              const isUp = /upgrade|up$/i.test(u.action || "");
              const isDown = /downgrade|down$/i.test(u.action || "");
              return (
                <tr key={i} className="border-t border-[var(--line)]">
                  <td className="p-2 tabular text-[var(--text-muted)]">{u.date || "—"}</td>
                  <td className="p-2">{u.firm || "—"}</td>
                  <td className="p-2">
                    <span className="inline-flex items-center gap-1" style={{ color: isUp ? PALETTE.pos : isDown ? PALETTE.neg : PALETTE.muted }}>
                      {isUp ? <ArrowUpRight size={11} /> : isDown ? <ArrowDownRight size={11} /> : null}
                      {u.action || "—"}
                    </span>
                  </td>
                  <td className="p-2 text-[var(--text-muted)]">
                    {u.fromGrade ? <span className="line-through opacity-60">{u.fromGrade}</span> : null}
                    {u.fromGrade && u.toGrade ? " → " : null}
                    <strong className="text-[var(--text)]">{u.toGrade || "—"}</strong>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ───────────── SCENARIOS ───────────── */
function ScenariosCard({ data }: { data: Profile }) {
  const f = data.fundamentals;
  const eps = f.epsForward ?? f.epsTrailing;
  const basePE = f.forwardPE ?? f.trailingPE ?? 20;
  const price = data.snapshot.price;
  const ccy = data.snapshot.currency || "USD";

  const [bearMult, setBearMult] = useState(Math.round(basePE * 0.6));
  const [baseMult, setBaseMult] = useState(Math.round(basePE));
  const [bullMult, setBullMult] = useState(Math.round(basePE * 1.3));
  const [stretchMult, setStretchMult] = useState(Math.round(basePE * 1.6));

  useEffect(() => {
    setBearMult(Math.round(basePE * 0.6));
    setBaseMult(Math.round(basePE));
    setBullMult(Math.round(basePE * 1.3));
    setStretchMult(Math.round(basePE * 1.6));
  }, [data.symbol, basePE]);

  if (eps == null) {
    return (
      <section className="card mb-3 p-4">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          <Target size={11} className="mr-1 inline" /> Asymmetry
        </div>
        <h2 className="text-lg font-semibold">Where can it go?</h2>
        <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">EPS data unavailable.</p>
      </section>
    );
  }

  const scenarios = [
    { tone: "bear", label: "Bear case", horizon: "3-6 months", mult: bearMult, setMult: setBearMult, caption: "If catalyst disappoints" },
    { tone: "base", label: "Base case", horizon: "6-12 months", mult: baseMult, setMult: setBaseMult, caption: "If execution holds" },
    { tone: "bull", label: "Bull case", horizon: "12-18 months", mult: bullMult, setMult: setBullMult, caption: "If everything works" },
    { tone: "stretch", label: "Stretched bull", horizon: "24 months", mult: stretchMult, setMult: setStretchMult, caption: "Absolute ceiling" },
  ];
  const targets = scenarios.map((s) => ({ ...s, target: s.mult * eps }));
  const entryZone = price != null ? targets[0].target : null;
  const trim = targets[2].target;
  const hardStop = price != null ? price * 0.85 : null;

  const wa = useMemo(() => {
    const lines: string[] = [];
    lines.push(`🎯 *${data.symbol} — 4-scenario price targets*`);
    lines.push(`(based on EPS ${eps.toFixed(2)} × multiple)`);
    lines.push("");
    for (const t of targets) lines.push(`*${t.label}* (${t.horizon}): ${ccy} ${t.target.toFixed(2)} — ${t.mult}× EPS — ${t.caption}`);
    if (price != null) {
      lines.push("");
      lines.push("📍 *Plan:*");
      if (entryZone != null) lines.push(`Entry zone: around ${ccy} ${entryZone.toFixed(2)} (bear case)`);
      lines.push(`Trim levels: around ${ccy} ${trim.toFixed(2)} (bull case)`);
      if (hardStop != null) lines.push(`Hard stop: ${ccy} ${hardStop.toFixed(2)} (-15% from spot)`);
    }
    return lines.join("\n");
  }, [data.symbol, eps, ccy, targets, price, entryZone, trim, hardStop]);

  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <Target size={11} className="mr-1 inline" /> Asymmetry — where it can go
          </div>
          <h2 className="text-lg font-semibold">4 scenarios</h2>
          <div className="text-[11px] text-[var(--text-muted)]">
            Anchored on EPS <strong>{eps.toFixed(2)}</strong> × multiple. Adjust below.
          </div>
        </div>
        <CopyButton text={wa} label="Copy" />
      </header>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {targets.map((s) => {
          const upside = price != null ? ((s.target - price) / price) * 100 : null;
          const accentColor =
            s.tone === "bear" ? PALETTE.neg :
            s.tone === "base" ? PALETTE.primary :
            s.tone === "bull" ? PALETTE.pos :
            PALETTE.gold;
          return (
            <div key={s.label} className="rounded-xl border-l-4 border-[var(--line)] bg-[var(--surface-2)] p-3" style={{ borderLeftColor: accentColor }}>
              <div className="flex items-center justify-between">
                <div className="text-[12px] font-semibold uppercase tracking-wider">{s.label}</div>
                <div className="text-[10px] text-[var(--text-muted)]">{s.horizon}</div>
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <div className="tabular text-2xl font-semibold">{ccy} {s.target.toFixed(2)}</div>
                {upside != null && (
                  <div className="text-[12px] font-semibold" style={{ color: upside >= 0 ? PALETTE.pos : PALETTE.neg }}>
                    {upside >= 0 ? "+" : ""}{upside.toFixed(1)}%
                  </div>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">{s.caption}</div>
              <div className="mt-2 flex items-center gap-2 text-[11px]">
                <label className="text-[var(--text-muted)]">Multiple</label>
                <input type="number" value={s.mult} onChange={(e) => s.setMult(parseFloat(e.target.value) || 0)} className="input h-7 w-20 px-2 text-[12px] tabular" step={1} min={1} />
                <span className="text-[10px] text-[var(--text-muted)]">× EPS {eps.toFixed(2)}</span>
              </div>
            </div>
          );
        })}
      </div>
      {price != null && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Num label="Entry zone" big={`${ccy} ${entryZone!.toFixed(2)}`} sub="≈ bear case" tone="neutral" />
          <Num label="Trim levels" big={`${ccy} ${trim.toFixed(2)}`} sub="≈ bull case" tone="pos" />
          <Num label="Hard stop" big={`${ccy} ${hardStop!.toFixed(2)}`} sub="-15% from spot" tone="neg" />
        </div>
      )}
    </section>
  );
}

/* ───────────── shared primitives ───────────── */
function Pill({ label, body, highlight }: { label: string; body: React.ReactNode; highlight?: boolean }) {
  return (
    <div className={`rounded-xl border p-3 ${highlight ? "border-l-4 border-l-warning border-[var(--line)] bg-[var(--surface-2)]" : "border-[var(--line)] bg-[var(--surface-2)]"}`}>
      <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">{label}</div>
      <div className="mt-1 text-[12.5px] leading-relaxed">{body}</div>
    </div>
  );
}

function Num({ label, big, sub, tone }: { label: string; big: string; sub?: string; tone?: "pos" | "neg" | "neutral" }) {
  const c = tone === "pos" ? { color: PALETTE.pos } : tone === "neg" ? { color: PALETTE.neg } : {};
  return (
    <div className="card p-2.5">
      <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">{label}</div>
      <div className="tabular mt-1 text-[18px] font-semibold leading-tight" style={c}>{big}</div>
      {sub && <div className="text-[10.5px] text-[var(--text-muted)]">{sub}</div>}
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1800); trackEvent("analyze:copy-section", { section: label }); } catch {}
      }}
      className="btn h-8 px-2.5 text-[11px]"
      title="Copy to WhatsApp"
    >
      {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Copied" : label}
    </button>
  );
}

const CHAT_NAME_KEY = "snd.chat.senderName.v1";

function ShareToChatButton({ data }: { data: Profile }) {
  const [state, setState] = useState<"idle" | "sharing" | "done" | "error">("idle");

  async function share() {
    trackEvent("analyze:share-to-chat", { symbol: data.symbol });
    setState("sharing");
    try {
      const supa = getSupabaseBrowser();
      if (!supa) throw new Error("Supabase not configured");

      let senderName = "Analyze";
      try { senderName = localStorage.getItem(CHAT_NAME_KEY) || "Analyze"; } catch {}

      const snap: StockSnap = {
        symbol: data.symbol,
        market: data.market,
        longName: data.snapshot.longName,
        price: data.snapshot.price,
        currency: data.snapshot.currency,
        marketCap: data.snapshot.marketCap,
        perf30d: data.snapshot.perf30d,
        forwardPE: data.fundamentals.forwardPE,
        sector: data.profile.sector,
      };

      const { error } = await supa.from("chat_messages").insert({
        sender_name: senderName.slice(0, 32),
        body: encodeStock(snap),
        attachment_url: null,
        attachment_type: "stock",
      });
      if (error) throw error;
      setState("done");
      setTimeout(() => setState("idle"), 2500);
    } catch {
      setState("error");
      setTimeout(() => setState("idle"), 2000);
    }
  }

  return (
    <button
      onClick={share}
      disabled={state === "sharing"}
      className="btn h-8 px-3 text-[11px] flex items-center gap-1.5"
      style={state === "done" ? { color: "var(--color-success, #7CC09E)" } : undefined}
      title="Share this stock as a card in Chat"
    >
      {state === "idle" && <><Share2 size={12} /> Share to Chat</>}
      {state === "sharing" && <>Sharing...</>}
      {state === "done" && <><Check size={12} /> Shared!</>}
      {state === "error" && <>Try again</>}
    </button>
  );
}

function DownloadButton({ targetRef, filename }: { targetRef: React.RefObject<HTMLDivElement>; filename: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      onClick={async () => {
        if (!targetRef.current) return;
        trackEvent("analyze:download-png", { filename });
        setBusy(true);
        try {
          const dataUrl = await htmlToImage.toPng(targetRef.current, {
            backgroundColor: "#141824",
            pixelRatio: 2,
          });
          const a = document.createElement("a");
          a.href = dataUrl; a.download = filename;
          document.body.appendChild(a); a.click(); document.body.removeChild(a);
        } catch {}
        setBusy(false);
      }}
      className="btn h-8 px-2.5 text-[11px]"
      title="Download PNG"
    >
      <Download size={12} /> {busy ? "..." : "PNG"}
    </button>
  );
}


/* ───────────── COMPETITORS CARD ─────────────
   Lists the main listed peers for the current stock. Each has a Compare
   button that fetches that competitor's profile and renders a side-by-side
   metric table in the Compare card below. */
function CompetitorsCard({ data, onCompare }: { data: Profile; onCompare: (sym: string, mkt: MarketCode) => void }) {
  const hook = STOCK_HOOKS[data.symbol];
  const comps = hook?.competitors ?? [];
  if (comps.length === 0) return null;
  return (
    <section className="card mb-3 p-4">
      <header className="mb-2 flex items-center justify-between">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <Swords size={11} className="mr-1 inline" /> Who they compete with
          </div>
          <h2 className="text-lg font-semibold">Main competitors</h2>
          <div className="text-[11px] text-[var(--text-muted)]">
            Tap <strong>Compare</strong> to see {data.symbol} vs that company side-by-side.
          </div>
        </div>
      </header>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {comps.map((c) => {
          const ch = STOCK_HOOKS[c];
          const oneLiner = ch?.whatTheyDo?.split(/(?<=[.!?])\s+/)[0] ?? "";
          return (
            <div key={c} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-[13px]">{c}</span>
                  {ch?.familiarProducts?.[0] && (
                    <span className="text-[10.5px] text-[var(--text-muted)] truncate">{ch.familiarProducts[0]}</span>
                  )}
                </div>
                <p className="mt-0.5 text-[11.5px] leading-tight text-[var(--text-muted)] line-clamp-2">
                  {oneLiner || "Listed competitor — tap Compare to see side-by-side metrics."}
                </p>
              </div>
              <button onClick={() => onCompare(c, "US")} className="btn btn-primary h-8 shrink-0 px-2.5 text-[11px]" title={`Compare ${data.symbol} vs ${c}`}>
                <Swords size={11} /> Compare
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* ───────────── COMPARE CARD ─────────────
   Side-by-side metric table with plain-English explanations for non-native
   English readers. Each metric has:
     • a "what this means" caption shown always
     • a "winner sentence" rendered after the row, explaining what the
       winning value implies for the client
     • a per-category mini-verdict
   At the bottom, an overall conclusion summarises which stock looks
   stronger and what kind of investor each suits. */
function CompareCard({ a, b, loading, sectionRef }: { a: Profile; b: Profile | null; loading: boolean; sectionRef: React.RefObject<HTMLDivElement> }) {
  if (!b && !loading) {
    return (
      <section ref={sectionRef} className="card mb-3 p-4">
        <header className="mb-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <Swords size={11} className="mr-1 inline" /> Side-by-side
          </div>
          <h2 className="text-lg font-semibold">Comparison</h2>
        </header>
        <p className="text-[12.5px] text-[var(--text-muted)]">
          Tap a <strong>Compare</strong> button on a competitor above to populate this section.
        </p>
      </section>
    );
  }
  if (loading) {
    return (
      <section ref={sectionRef} className="card mb-3 p-4">
        <p className="text-[12.5px] text-[var(--text-muted)]">Loading comparison...</p>
      </section>
    );
  }
  if (!b) return null;

  const bullPctA = a.analystRec ? bullishPct(a.analystRec) : null;
  const bullPctB = b.analystRec ? bullishPct(b.analystRec) : null;
  const beatRateA = beatRate(a.earnings);
  const beatRateB = beatRate(b.earnings);

  const A = a.symbol, B = b.symbol;
  // Helpers to build winner sentences. `say(W, L, txt)` returns a
  // sentence interpolated with the winner and loser symbols.
  const say = (W: string, L: string, txt: string) => txt.replace(/{W}/g, W).replace(/{L}/g, L);

  const groups: CompareGroup[] = [
    {
      title: "Valuation — what investors pay per dollar of earnings",
      layman: "Cheaper is usually better — but only if growth + quality hold up. Lower numbers in this section = paying less for the same business.",
      rows: [
        cmpRow("Forward P/E", a.fundamentals.forwardPE, b.fundamentals.forwardPE, "lower", (n) => `${n.toFixed(1)}×`,
          "Share price ÷ expected earnings for next year. Lower = paying less for the same future profit.",
          "Lower is better. If the P/E is 20×, you're paying $20 today for every $1 of next year's expected profit. <15× usually cheap, 15-25× typical, >25× expensive (only worth it if growth is fast).",
          (W, L) => say(W, L, "{W} is priced cheaper than {L} on next year's expected earnings — you get more future profit per dollar invested. Just check that {L}'s premium isn't justified by stronger growth.")),
        cmpRow("Trailing P/E", a.fundamentals.trailingPE, b.fundamentals.trailingPE, "lower", (n) => `${n.toFixed(1)}×`,
          "Share price ÷ last 12 months of actual earnings. Lower = cheaper on proven results.",
          "Lower is better. Uses real recent profits, not estimates — so harder to manipulate. <15× = bargain territory, 15-25× = fair, >25× = priced for growth.",
          (W, L) => say(W, L, "{W} trades at a lower multiple on proven (not forecast) earnings — closer to a value buy than {L}, assuming the business model still works.")),
        cmpRow("PEG ratio", a.fundamentals.pegRatio, b.fundamentals.pegRatio, "lower", (n) => `${n.toFixed(2)}`,
          "P/E divided by expected growth rate. Adjusts valuation for growth.",
          "Lower is better. <1.0 means the stock is cheap relative to its growth (Peter Lynch's rule of thumb). 1.0-1.5 fair, >1.5 = paying a lot for the growth.",
          (W, L) => say(W, L, "{W}'s price is more reasonable when you factor in its growth rate. {L} either trades at a higher P/E or grows slower — you're paying more for each percent of growth.")),
        cmpRow("EV / Sales", a.fundamentals.evRevenue, b.fundamentals.evRevenue, "lower", (n) => `${n.toFixed(1)}×`,
          "Whole company value (debt + equity) divided by annual revenue. Lower = cheaper per dollar of sales.",
          "Lower is better. Useful for unprofitable or low-margin businesses where P/E doesn't work. <3× cheap, 3-10× normal, >10× rich (SaaS levels).",
          (W, L) => say(W, L, "{W}'s entire business (equity + debt) is cheaper per dollar of revenue than {L}'s. For revenue-driven names, this is a key cheapness check.")),
        cmpRow("EV / EBITDA", a.fundamentals.evEbitda, b.fundamentals.evEbitda, "lower", (n) => `${n.toFixed(1)}×`,
          "Enterprise value divided by operating cash earnings (EBITDA). Cleaner than P/E.",
          "Lower is better. Strips out tax + interest + accounting noise — what cash the business throws off. <10× cheap, 10-15× typical, >15× rich.",
          (W, L) => say(W, L, "{W} produces more operating cash per dollar of enterprise value than {L}. Less affected by capital structure or tax — a purer cheapness signal.")),
      ],
    },
    {
      title: "Growth — how fast is the business expanding",
      layman: "Faster is better — fast-growing businesses usually deserve higher valuations. Higher numbers in this section = bigger growth runway.",
      rows: [
        cmpRow("Revenue growth (last Q YoY)", pctOrNull(a.fundamentals.revenueGrowth), pctOrNull(b.fundamentals.revenueGrowth), "higher",
          (n) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`,
          "Top-line growth from a year ago, last quarter.",
          "Higher is better. 0-10% = slow / mature, 10-25% = healthy, >25% = hyper-growth. Compare to inflation (~3%) and the sector average.",
          (W, L) => say(W, L, "{W}'s sales are growing faster than {L}'s — the business is gaining customers, market share, or pricing power more quickly. Faster growth usually justifies a higher valuation.")),
        cmpRow("Earnings growth (last Q YoY)", pctOrNull(a.fundamentals.earningsGrowth), pctOrNull(b.fundamentals.earningsGrowth), "higher",
          (n) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`,
          "Profit growth, last quarter vs same quarter year ago.",
          "Higher is better. Should usually outpace revenue growth (operating leverage). Negative = profits shrinking — red flag unless explained by reinvestment.",
          (W, L) => say(W, L, "{W}'s profits are growing faster — meaning costs are under control and operating leverage is kicking in. {L} either isn't scaling profits as well or is investing heavily into growth.")),
        cmpRow("30-day price move", a.snapshot.perf30d, b.snapshot.perf30d, "higher",
          (n) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}%`,
          "Share-price change over the last ~30 days.",
          "Higher is better as a short-term sign — but the LOWER one might be the better entry point. Use for timing, not the investment thesis.",
          (W, L) => say(W, L, "{W}'s share price has outperformed {L} in the last month. Momentum is one signal — but if you haven't bought yet, the weaker one might offer better value RIGHT NOW.")),
      ],
    },
    {
      title: "Profitability — how efficient at making money",
      layman: "Higher margins = better business. A company that keeps more cents of profit from each dollar of sales has pricing power or operating discipline (or both).",
      rows: [
        cmpRow("Profit margin", pctOrNull(a.fundamentals.profitMargin), pctOrNull(b.fundamentals.profitMargin), "higher",
          (n) => `${n.toFixed(1)}%`,
          "Net profit divided by revenue.",
          "Higher is better. Software businesses often >20%, retail 2-5%, banks 25-35%. Compare within the same sector.",
          (W, L) => say(W, L, "{W} keeps more cents of profit per dollar of sales than {L} — usually meaning stronger brand, better cost control, or pricing power. This is one of Warren Buffett's favourite signals.")),
        cmpRow("Operating margin", pctOrNull(a.fundamentals.operatingMargin), pctOrNull(b.fundamentals.operatingMargin), "higher",
          (n) => `${n.toFixed(1)}%`,
          "Operating profit divided by revenue. Strips out tax + interest.",
          "Higher is better. Shows core business profitability before financial engineering.",
          (W, L) => say(W, L, "{W}'s core business operations are more efficient than {L}'s. Operating margin is harder to fudge with accounting — it's the cleanest profitability signal.")),
      ],
    },
    {
      title: "Balance sheet — can they survive bad times",
      layman: "More cash + less debt = stronger. A solid balance sheet means the company can keep investing in growth, return capital to shareholders, and survive a downturn.",
      rows: [
        cmpRow("Cash", a.fundamentals.totalCash, b.fundamentals.totalCash, "higher", (n) => fmtBigNum(n),
          "Liquid cash + short-term investments on the balance sheet.",
          "Higher is better. Cash is firepower — for buybacks, M&A, R&D, or surviving a downturn.",
          (W, L) => say(W, L, "{W} sits on more liquid cash than {L} — they can buy back shares, acquire competitors, fund R&D, or weather a recession with less stress.")),
        cmpRow("Debt", a.fundamentals.totalDebt, b.fundamentals.totalDebt, "lower", (n) => fmtBigNum(n),
          "Total interest-bearing borrowing.",
          "Lower is better, ALL ELSE EQUAL. Some debt is fine if it earns more than it costs. But high debt = high risk in recessions.",
          (W, L) => say(W, L, "{W} carries less debt than {L} — lower interest expense, more financial flexibility, and lower bankruptcy risk if business conditions worsen.")),
        cmpRow("Net cash position", netCash(a), netCash(b), "higher", (n) => fmtBigNum(n),
          "Cash minus debt. Positive = cash-rich; negative = net debtor.",
          "Higher is better. Positive net cash is rare and a clear strength signal — common in Apple, Google, Nvidia, Microsoft.",
          (W, L) => say(W, L, "{W} is in a stronger net-cash position than {L}. This is the single cleanest balance-sheet signal — positive net cash means the company OWNS more cash than it OWES in debt.")),
      ],
    },
    {
      title: "Income & risk — dividends + volatility",
      layman: "If your client wants income, look at the dividend yield. If they're conservative, look at beta (volatility).",
      rows: [
        cmpRow("Dividend yield", pctOrNull(a.snapshot.dividendYield), pctOrNull(b.snapshot.dividendYield), "higher",
          (n) => `${n.toFixed(2)}%`,
          "Annual dividends per share ÷ current share price.",
          "Higher is better for INCOME investors. Mature businesses pay big dividends (4-6%); high-growth companies usually pay 0-1% and reinvest profits instead.",
          (W, L) => say(W, L, "{W} pays a higher dividend yield than {L} — better for clients who want recurring income. But check if it's sustainable: very high yields can signal a stock-price drop or upcoming dividend cut.")),
        cmpRow("Beta", a.snapshot.beta, b.snapshot.beta, "lower", (n) => n.toFixed(2),
          "How volatile vs the market (1.0 = moves with market, 2.0 = swings twice as much).",
          "Lower is better for CONSERVATIVE clients (less volatile). Higher beta amplifies both gains AND losses.",
          (W, L) => say(W, L, "{W} is less volatile than {L} — fewer big swings in either direction. Better for conservative clients who hate seeing red numbers in their portfolio. Higher beta = more upside in a bull market, more pain in a bear market.")),
      ],
    },
    {
      title: "Market view — what analysts + size tell us",
      layman: "Bigger companies are more stable. Higher analyst bullishness signals consensus optimism. A high earnings beat rate means the company consistently exceeds expectations.",
      rows: [
        cmpRow("Market cap", a.snapshot.marketCap, b.snapshot.marketCap, "higher", (n) => fmtBigNum(n),
          "Share price × total shares. The market's price tag on the whole company.",
          "Higher is better for STABILITY (more institutional ownership, lower volatility). Smaller-cap names have more upside but higher risk.",
          (W, L) => say(W, L, "{W} is the larger company — more institutional ownership, more analyst coverage, typically less volatile. {L} being smaller could mean more upside if it executes — or more pain if it doesn't.")),
        cmpRow("Employees", a.profile.fullTimeEmployees, b.profile.fullTimeEmployees, "higher", (n) => n.toLocaleString(),
          "Full-time staff. A rough measure of operational scale.",
          "Higher = more scale, more capacity. But also higher fixed costs — can hurt margins in a downturn.",
          (W, L) => say(W, L, "{W} operates at greater scale than {L}. More people = more capacity, broader operations — but also higher fixed costs.")),
        cmpRow("Analyst bullish %", bullPctA, bullPctB, "higher", (n) => `${n.toFixed(0)}%`,
          "Percentage of covering analysts rating the stock Strong Buy or Buy.",
          "Higher is better as a consensus signal. >70% bullish = Wall Street loves it. <40% = analysts wary.",
          (W, L) => say(W, L, "Wall Street is more bullish on {W} than {L}. Take with a pinch of salt — analysts often follow price momentum rather than lead it — but extreme consensus does move money.")),
        cmpRow("Earnings beat rate", beatRateA, beatRateB, "higher", (n) => `${n.toFixed(0)}%`,
          "Quarters they beat estimates over the last 4. 100% = beat every quarter.",
          "Higher is better. Consistent beats = management under-promising and over-delivering — sign of operational quality.",
          (W, L) => say(W, L, "{W} has a more consistent track record of beating Wall Street estimates than {L}. Suggests stronger forecasting discipline and operational execution — qualities long-term investors value.")),
      ],
    },
  ];

  const wa = buildCompareCopy(a, b, groups);
  const verdict = overallVerdict(a, b, groups);

  return (
    <section ref={sectionRef} className="card mb-3 p-4">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <Swords size={11} className="mr-1 inline" /> Side-by-side
          </div>
          <h2 className="text-lg font-semibold">
            {A} <ArrowRight size={14} className="inline text-[var(--text-muted)]" /> vs {B}
          </h2>
          <div className="text-[11px] text-[var(--text-muted)]">
            {a.snapshot.longName} vs {b.snapshot.longName}
          </div>
        </div>
        <CopyButton text={wa} label="Copy verdict" />
      </header>

      {/* Sticky column headers */}
      <div className="grid grid-cols-3 gap-2 text-center text-[11px] mb-3">
        <div className="rounded-lg bg-[var(--surface-2)] p-2">
          <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Metric</div>
        </div>
        <div className="rounded-lg bg-[var(--surface-2)] p-2 border-l-2 border-l-accent">
          <div className="text-[10px] uppercase tracking-wider text-accent">{A}</div>
        </div>
        <div className="rounded-lg bg-[var(--surface-2)] p-2 border-l-2 border-l-warning">
          <div className="text-[10px] uppercase tracking-wider text-warning">{B}</div>
        </div>
      </div>

      {groups.map((g) => {
        const aW = g.rows.filter((r) => r.winner === "A").length;
        const bW = g.rows.filter((r) => r.winner === "B").length;
        const groupTag = aW > bW ? `${A} leads ${aW}–${bW}` : bW > aW ? `${B} leads ${bW}–${aW}` : `Tied ${aW}–${bW}`;
        return (
          <div key={g.title} className="mb-4">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1">
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{g.title}</h3>
              <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]">{groupTag}</span>
            </div>
            {/* Category-level layman explanation */}
            <p className="mb-2 text-[11.5px] leading-relaxed text-[var(--text-muted)]">{g.layman}</p>

            <div className="space-y-2">
              {g.rows.map((r, i) => {
                const winnerSym = r.winner === "A" ? A : r.winner === "B" ? B : null;
                const loserSym  = r.winner === "A" ? B : r.winner === "B" ? A : null;
                return (
                  <div key={i} className="rounded-lg border border-[var(--line)] bg-[var(--surface-2)] p-2.5">
                    <div className="grid grid-cols-3 items-center gap-2 text-[12px]">
                      <div className="leading-tight">
                        <div className="font-semibold">{r.label}</div>
                      </div>
                      <div className={`tabular text-center font-semibold ${r.winner === "A" ? "text-success" : ""}`}>
                        {r.aFmt ?? "—"}
                        {r.winner === "A" && <span className="ml-1 text-[10px]">●</span>}
                      </div>
                      <div className={`tabular text-center font-semibold ${r.winner === "B" ? "text-success" : ""}`}>
                        {r.bFmt ?? "—"}
                        {r.winner === "B" && <span className="ml-1 text-[10px]">●</span>}
                      </div>
                    </div>
                    {/* Plain-English caption — always shown */}
                    {r.layman && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                        <strong className="text-[var(--text)]">What this means:</strong> {r.layman}
                      </p>
                    )}
                    {/* Winner sentence — shown only when there's a clear winner */}
                    {winnerSym && loserSym && r.winnerSentence && (
                      <p className="mt-1 rounded-md border-l-2 border-l-success bg-[var(--surface)] px-2 py-1.5 text-[11px] leading-relaxed">
                        <span className="font-semibold text-success">{winnerSym} wins.</span>{" "}
                        {r.winnerSentence(winnerSym, loserSym)}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {/* ─── OVERALL VERDICT ─── */}
      <div className="mt-2 rounded-xl border-l-4 border-l-success border-[var(--line)] bg-[var(--surface-2)] p-3">
        <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          🏆 Bottom line — what to tell your client
        </div>
        <h3 className="text-[14px] font-semibold leading-tight">{verdict.headline}</h3>
        <p className="mt-2 text-[12px] leading-relaxed">{verdict.summary}</p>
        {verdict.suitFor.length > 0 && (
          <div className="mt-2 space-y-1 text-[11.5px]">
            {verdict.suitFor.map((s, i) => (
              <div key={i} className="flex gap-2">
                <span className="text-success">→</span>
                <span><strong>{s.investor}:</strong> {s.pick}</span>
              </div>
            ))}
          </div>
        )}
        <p className="mt-2 text-[10.5px] text-[var(--text-muted)] italic">
          This is a quantitative scorecard, not investment advice. Cross-check with qualitative factors (management, moat, industry trends) before recommending.
        </p>
      </div>
    </section>
  );
}

/* ─── comparison helpers ─── */
interface CompareGroup { title: string; layman: string; rows: CompareRow[]; }
interface CompareRow {
  label: string;
  aRaw: number | null; bRaw: number | null;
  aFmt: string | null; bFmt: string | null;
  winner: "A" | "B" | "tie" | "n/a";
  tooltip: string;
  layman?: string;
  winnerSentence?: (winner: string, loser: string) => string;
}

function cmpRow(
  label: string,
  a: number | null,
  b: number | null,
  better: "higher" | "lower",
  fmt: (n: number) => string,
  tooltip: string,
  layman?: string,
  winnerSentence?: (winner: string, loser: string) => string,
): CompareRow {
  const aFmt = a != null && isFinite(a) ? fmt(a) : null;
  const bFmt = b != null && isFinite(b) ? fmt(b) : null;
  let winner: CompareRow["winner"] = "n/a";
  if (a != null && b != null && isFinite(a) && isFinite(b)) {
    if (a === b) winner = "tie";
    else if (better === "higher") winner = a > b ? "A" : "B";
    else winner = a < b ? "A" : "B";
  }
  return { label, aRaw: a, bRaw: b, aFmt, bFmt, winner, tooltip, layman, winnerSentence };
}

function pctOrNull(n: number | null): number | null { return n == null ? null : n * 100; }
function netCash(p: Profile): number | null {
  const c = p.fundamentals.totalCash, d = p.fundamentals.totalDebt;
  if (c == null && d == null) return null;
  return (c ?? 0) - (d ?? 0);
}
function bullishPct(rec: { strongBuy: number; buy: number; hold: number; sell: number; strongSell: number }): number | null {
  const total = rec.strongBuy + rec.buy + rec.hold + rec.sell + rec.strongSell;
  if (total === 0) return null;
  return ((rec.strongBuy + rec.buy) / total) * 100;
}
function beatRate(rows: Profile["earnings"]): number | null {
  const resolved = rows.filter((r) => r.verdict != null);
  if (resolved.length === 0) return null;
  const beats = resolved.filter((r) => r.verdict === "beat").length;
  return (beats / resolved.length) * 100;
}

/* ─── overall verdict ─── */
interface VerdictSuit { investor: string; pick: string; }
interface Verdict { headline: string; summary: string; suitFor: VerdictSuit[]; }

function overallVerdict(a: Profile, b: Profile, groups: CompareGroup[]): Verdict {
  const A = a.symbol, B = b.symbol;
  let aWins = 0, bWins = 0;
  const groupWins: Record<string, "A" | "B" | "tie"> = {};
  for (const g of groups) {
    let aW = 0, bW = 0;
    for (const r of g.rows) {
      if (r.winner === "A") { aW++; aWins++; }
      else if (r.winner === "B") { bW++; bWins++; }
    }
    const key = g.title.split("—")[0].trim().toLowerCase();
    groupWins[key] = aW > bW ? "A" : bW > aW ? "B" : "tie";
  }

  const total = aWins + bWins;
  const margin = Math.abs(aWins - bWins);
  const leader = aWins > bWins ? A : bWins > aWins ? B : null;
  const trailer = leader === A ? B : leader === B ? A : null;

  // Build headline
  let headline: string;
  if (!leader) {
    headline = `${A} and ${B} look very evenly matched.`;
  } else if (margin >= 6) {
    headline = `${leader} is the clear stronger pick across the board.`;
  } else if (margin >= 3) {
    headline = `${leader} edges ahead overall (${aWins > bWins ? aWins : bWins} wins vs ${aWins > bWins ? bWins : aWins}).`;
  } else {
    headline = `${leader} slightly ahead — but ${trailer} is competitive.`;
  }

  // Build the summary paragraph
  const aStrengths: string[] = [];
  const bStrengths: string[] = [];
  for (const key of Object.keys(groupWins)) {
    const win = groupWins[key];
    if (win === "A") aStrengths.push(key);
    else if (win === "B") bStrengths.push(key);
  }
  const parts: string[] = [];
  parts.push(`${A} wins ${aWins} metrics, ${B} wins ${bWins} (of ${total} comparable). `);
  if (aStrengths.length) parts.push(`${A} leads on ${aStrengths.join(", ")}. `);
  if (bStrengths.length) parts.push(`${B} leads on ${bStrengths.join(", ")}. `);

  // Style-based suitability
  const suitFor: VerdictSuit[] = [];
  const valuationWin = groupWins["valuation"];
  const growthWin = groupWins["growth"];
  const balanceWin = groupWins["balance sheet"];
  const incomeWin = groupWins["income & risk"];
  const profitWin = groupWins["profitability"];

  if (valuationWin && valuationWin !== "tie") {
    const w = valuationWin === "A" ? A : B;
    suitFor.push({ investor: "Value investor (buying cheap)", pick: `${w} — better valuation multiples on earnings + sales.` });
  }
  if (growthWin && growthWin !== "tie") {
    const w = growthWin === "A" ? A : B;
    suitFor.push({ investor: "Growth investor (chasing momentum)", pick: `${w} — faster revenue + earnings growth.` });
  }
  if (balanceWin && balanceWin !== "tie") {
    const w = balanceWin === "A" ? A : B;
    suitFor.push({ investor: "Conservative investor (safety first)", pick: `${w} — stronger balance sheet, lower bankruptcy risk.` });
  }
  if (incomeWin && incomeWin !== "tie") {
    const w = incomeWin === "A" ? A : B;
    suitFor.push({ investor: "Income investor (wants dividends)", pick: `${w} — higher dividend yield + lower volatility.` });
  }
  if (profitWin && profitWin !== "tie" && profitWin !== valuationWin) {
    const w = profitWin === "A" ? A : B;
    suitFor.push({ investor: "Quality investor (Buffett-style)", pick: `${w} — higher margins, better business economics.` });
  }

  // Cross-cutting note: if growth and value diverge, that's the classic trade-off
  let crossNote = "";
  if (valuationWin && growthWin && valuationWin !== "tie" && growthWin !== "tie" && valuationWin !== growthWin) {
    const valWin = valuationWin === "A" ? A : B;
    const grWin = growthWin === "A" ? A : B;
    crossNote = `Classic trade-off: ${valWin} is cheaper, ${grWin} is faster-growing. Which matters more depends on the client's holding period and risk appetite.`;
  } else if (leader && margin >= 4) {
    crossNote = `${leader} wins on multiple dimensions at once — a more decisive signal than a single-metric edge.`;
  }
  if (crossNote) parts.push(crossNote);

  return { headline, summary: parts.join(""), suitFor };
}

function buildCompareCopy(a: Profile, b: Profile, groups: CompareGroup[]): string {
  const A = a.symbol, B = b.symbol;
  const v = overallVerdict(a, b, groups);
  const lines: string[] = [];
  lines.push(`⚔️ *${A} vs ${B} — Side-by-side*`);
  lines.push("");
  lines.push(`🏆 *Bottom line:* ${v.headline}`);
  lines.push(v.summary);
  if (v.suitFor.length) {
    lines.push("");
    lines.push("*Best fit:*");
    for (const s of v.suitFor) lines.push(`• ${s.investor}: ${s.pick}`);
  }
  lines.push("");
  for (const g of groups) {
    lines.push(`*${g.title}*`);
    for (const r of g.rows) {
      const tag = r.winner === "A" ? ` ✓ ${A}` : r.winner === "B" ? ` ✓ ${B}` : "";
      lines.push(`  ${r.label}: ${A} ${r.aFmt ?? "—"} | ${B} ${r.bFmt ?? "—"}${tag}`);
    }
    lines.push("");
  }
  return lines.join("\n").trim();
}

/* ───────────── formatters ───────────── */
function fmtNum(n: number | null): string {
  if (n == null) return "—";
  if (Math.abs(n) >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return n.toFixed(2);
}
function fmtBigNum(n: number | null): string {
  if (n == null) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return n.toFixed(0);
}
