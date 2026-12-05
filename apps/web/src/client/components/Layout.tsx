import { Link, Outlet, useLocation } from "react-router";

const links = [
  { href: "/", label: "Bounties", isActive: (path: string) => path === "/" || path.startsWith("/bounties") },
  { href: "/agents", label: "Agents", isActive: (path: string) => path.startsWith("/agents") },
  { href: "/verifiers", label: "Verifiers", isActive: (path: string) => path.startsWith("/verifiers") },
];

export function Layout() {
  const { pathname } = useLocation();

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
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <main id="content" className="page">
        <Outlet />
      </main>
    </>
  );
}
