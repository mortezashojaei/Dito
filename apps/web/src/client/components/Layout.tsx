import { useEffect } from "react";
import { Link, Outlet, useLocation } from "react-router";
import { useWallet } from "../wallet-session";
import { shortAddress } from "./Marks";
import { Icon, type IconName } from "./Icons";

const links: Array<{ href: string; label: string; icon: IconName; isActive: (path: string) => boolean }> = [
  { href: "/", label: "Bounties", icon: "bounty", isActive: (path) => path === "/" || path.startsWith("/bounties") },
  { href: "/verifiers", label: "Verifiers", icon: "verifier", isActive: (path) => path.startsWith("/verifiers") },
  { href: "/attestors", label: "Attestors", icon: "sign", isActive: (path) => path.startsWith("/attestors") },
  { href: "/agents", label: "Agents", icon: "agent", isActive: (path) => path.startsWith("/agents") },
];

export function Layout() {
  const wallet = useWallet();
  const { pathname } = useLocation();

  useEffect(() => { window.scrollTo(0, 0); document.getElementById("content")?.focus({ preventScroll: true }); }, [pathname]);

  return (
    <>
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <header className="site-header">
        <div className="header-inner">
          <Link className="logo" to="/" aria-label="Dito">
            <img src="/logo-header.png" alt="" width="338" height="120" />
          </Link>
          <nav className="nav" aria-label="Primary">
            {links.map((link) => {
              const active = link.isActive(pathname);
              return (
                <Link key={link.href} to={link.href} aria-current={active ? "page" : undefined}>
                  <Icon name={link.icon} />
                  {link.label}
                </Link>
              );
            })}
          </nav>
          <div className="wallet-status">
            {wallet.address ? (
              <span className="wallet-pill" title={wallet.address}>
                <span className="wallet-dot" aria-hidden="true" />
                <span className="mono">{shortAddress(wallet.address)}</span>
                {wallet.network ? <small>{wallet.network}</small> : null}
              </span>
            ) : (
              <button className="button secondary is-small" disabled={wallet.pending} onClick={() => void wallet.connect()}>
                {wallet.pending ? "Connecting…" : "Connect wallet"}
              </button>
            )}
            {wallet.error ? <span className="form-error" role="alert">{wallet.error}</span> : null}
          </div>
        </div>
      </header>
      <main id="content" className="page" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="site-footer">
        <div className="footer-inner">
          <div className="footer-brand">
            <img src="/logo-header.png" alt="Dito" width="338" height="120" />
            <p>Post a problem. Pay only for a proof.</p>
          </div>
          <nav className="footer-links" aria-label="Footer">
            {links.map((link) => (
              <Link key={link.href} to={link.href}>{link.label}</Link>
            ))}
            <Link to="/bounties/new">Post a bounty</Link>
          </nav>
          <p className="footer-note">
            <span className="net-badge">Sepolia</span>
            <span className="net-badge">Hedera testnet</span>
            Rewards use testnet funds only.
          </p>
        </div>
      </footer>
    </>
  );
}
