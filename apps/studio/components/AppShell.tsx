"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api } from "@knitted/core/client";
import { CommandPalette, IconButton, LogoMark, Skeleton, SkeletonSection, Wordmark, icons, useTheme, type CommandAction } from "@knitted/ui";
import { useLive } from "@/lib/hooks";
import { ModelAtWork } from "./ModelAtWork";
import { ModelPresence } from "./ModelPresence";
import { ShortcutsHost } from "./Shortcuts";
import { UpdateCard, VersionPill } from "./Updates";

const { LayoutGrid, Settings, Moon, Sun, Plus, Command, Sparkles, ChartNoAxesColumn, Library, Images, Inbox } = icons;

const NAV = [
  { href: "/", label: "Projects", Icon: LayoutGrid, match: (p: string) => p === "/" || p.startsWith("/projects") },
  { href: "/library", label: "Library", Icon: Library, match: (p: string) => p.startsWith("/library") },
  { href: "/stock", label: "Stock", Icon: Images, match: (p: string) => p.startsWith("/stock") },
  { href: "/ask", label: "Ask", Icon: Sparkles, match: (p: string) => p.startsWith("/ask") },
  { href: "/insights", label: "Insights", Icon: ChartNoAxesColumn, match: (p: string) => p.startsWith("/insights") },
  { href: "/settings", label: "Settings", Icon: Settings, match: (p: string) => p.startsWith("/settings") },
];
/** Every project's Review, in the rail while anything waits in one. */
const REVIEW = { href: "/review", label: "Review", Icon: Inbox, match: (p: string) => p === "/review" };

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const { data: review } = useLive(() => api.review.counts(), []);
  const waiting = review?.total ?? 0;
  const nav = waiting > 0 || REVIEW.match(pathname) ? [...NAV.slice(0, -1), REVIEW, NAV.at(-1)!] : NAV;

  useEffect(() => {
    // Read after mount on purpose: the server cannot know this preference, and
    // reading it during render would mismatch the server's HTML.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { setCollapsed(localStorage.getItem("knitted.nav") === "collapsed"); } catch {}
  }, []);
  const toggle = () => {
    setCollapsed((c) => {
      try { localStorage.setItem("knitted.nav", c ? "open" : "collapsed"); } catch {}
      return !c;
    });
  };

  const actions: CommandAction[] = useMemo(
    () => [
      { id: "go-projects", label: "Go to Projects", group: "Pages", icon: <LayoutGrid size={15} />, keywords: "home start", run: () => router.push("/") },
      { id: "go-library", label: "Go to the Library", group: "Pages", icon: <Library size={15} />, keywords: "shared yarn files logos every project global assets", run: () => router.push("/library") },
      { id: "go-stock", label: "Find free stock", group: "Pages", icon: <Images size={15} />, keywords: "photos video sound music pixabay pexels openverse royalty free search", run: () => router.push("/stock") },
      { id: "go-ask", label: "Ask your model", group: "Pages", icon: <Sparkles size={15} />, keywords: "chat model claude", run: () => router.push("/ask") },
      { id: "go-insights", label: "Go to Insights", group: "Pages", icon: <ChartNoAxesColumn size={15} />, keywords: "analytics numbers views posts what works", run: () => router.push("/insights") },
      { id: "go-review", label: "Go to Review", group: "Pages", icon: <Inbox size={15} />, keywords: "approve trash waiting queue swipe automations", run: () => router.push("/review") },
      { id: "go-settings", label: "Go to Settings", group: "Pages", icon: <Settings size={15} />, run: () => router.push("/settings") },
      { id: "new-project", label: "New project", group: "Actions", icon: <Plus size={15} />, keywords: "create", run: () => router.push("/?new=1") },
      { id: "theme", label: theme === "day" ? "Switch to Night" : "Switch to Day", group: "Actions", icon: theme === "day" ? <Moon size={15} /> : <Sun size={15} />, keywords: "theme dark light", run: () => setTheme(theme === "day" ? "night" : "day") },
    ],
    [router, theme, setTheme],
  );

  return (
    <div style={{ display: "flex", height: "100dvh", overflow: "hidden" }}>
      <nav
        aria-label="Main"
        style={{
          width: collapsed ? 64 : 224,
          transition: "width var(--t-panel) var(--ease)",
          background: "var(--rail)",
          color: "var(--on-rail)",
          display: "flex",
          flexDirection: "column",
          padding: "var(--space-3)",
          gap: "var(--space-1)",
          flexShrink: 0,
        }}
      >
        <div className="rail-head">
          <Link href="/" aria-label="knitted.studio home" style={{ display: "flex", alignItems: "center", gap: 10, padding: "var(--space-2)", minWidth: 0 }}>
            <LogoMark size={28} />
            {!collapsed && <Wordmark size={19} color="var(--on-rail)" muted="var(--on-rail-muted)" />}
          </Link>
          {!collapsed && <VersionPill />}
        </div>
        {nav.map(({ href, label, Icon, match }) => {
          const on = match(pathname);
          const count = href === REVIEW.href ? waiting : 0;
          return (
            <Link
              key={href}
              href={href}
              aria-current={on ? "page" : undefined}
              title={collapsed ? (count ? `${label}, ${count} waiting` : label) : undefined}
              style={{
                display: "flex", alignItems: "center", gap: 12, padding: "9px 12px", borderRadius: "var(--radius-md)", position: "relative",
                fontWeight: 600, fontSize: 13,
                background: on ? "var(--rail-active)" : "transparent",
                color: on ? "var(--rail-active-ink)" : "var(--on-rail-muted)",
              }}
            >
              <Icon size={18} aria-hidden />
              {!collapsed && label}
              {count > 0 && <span className="rail-count" data-small={collapsed || undefined} aria-label={`, ${count} waiting`}>{count}</span>}
            </Link>
          );
        })}
        <div style={{ flex: 1 }} />
        <UpdateCard collapsed={collapsed} />
        <ModelPresence variant={collapsed ? "rail-collapsed" : "rail"} />
        <button
          onClick={() => setTheme(theme === "day" ? "night" : "day")}
          className="icon-btn"
          style={{ width: "auto", justifyContent: "flex-start", gap: 12, padding: "0 12px", color: "var(--on-rail-muted)", height: 36, display: "flex", alignItems: "center" }}
          aria-label={theme === "day" ? "Switch to Night" : "Switch to Day"}
        >
          {theme === "day" ? <Moon size={18} /> : <Sun size={18} />}
          {!collapsed && <span style={{ fontSize: 13, fontWeight: 600 }}>{theme === "day" ? "Switch to Night" : "Switch to Day"}</span>}
        </button>
        <button
          onClick={toggle}
          className="icon-btn"
          style={{ width: "auto", justifyContent: "flex-start", gap: 12, padding: "0 12px", color: "var(--on-rail-muted)", height: 36, display: "flex", alignItems: "center" }}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
        >
          <Command size={18} aria-hidden />
          {!collapsed && <span style={{ fontSize: 13, fontWeight: 600 }}>Collapse sidebar</span>}
        </button>
      </nav>
      <main id="main" style={{ flex: 1, overflow: "auto", minWidth: 0, position: "relative" }}>
        {children}
      </main>
      <ModelAtWork />
      <CommandPalette actions={actions} />
      <ShortcutsHost />
    </div>
  );
}

export function PageHeader({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: React.ReactNode }) {
  return (
    <header style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: "var(--space-4)", flexWrap: "wrap", marginBottom: "var(--space-8)" }}>
      <div>
        {eyebrow && <p className="eyebrow" style={{ marginBottom: "var(--space-2)" }}>{eyebrow}</p>}
        <h1 className="h1" style={{ margin: 0 }}>{title}</h1>
      </div>
      {children && <div style={{ display: "flex", gap: "var(--space-2)", alignItems: "center" }}>{children}</div>}
    </header>
  );
}

type SectionSkeleton = React.ComponentProps<typeof SkeletonSection>;

type PageLoadingProps = { eyebrow?: string; title: string; children?: React.ReactNode } & (
  | { section: SectionSkeleton; height?: never }
  | { height: number | string; section?: never }
);

/**
 * Pages whose views read the URL with useSearchParams bail out of the prerender
 * to their Suspense boundary, so the server HTML is this fallback until hydration.
 * It stays free of hooks and browser APIs so it can render on the server.
 */
export function PageLoading({ eyebrow, title, children, ...skeleton }: PageLoadingProps) {
  return (
    <div className="page">
      <PageHeader eyebrow={eyebrow} title={title} />
      {children}
      {skeleton.section ? <SkeletonSection {...skeleton.section} /> : <div role="status" aria-label="Loading"><Skeleton height={skeleton.height} /></div>}
    </div>
  );
}

export { IconButton };
