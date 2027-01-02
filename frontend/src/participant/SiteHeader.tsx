export function SiteHeader({ title, logo }: { title: string; logo: string | null }) {
  return (
    <header className="site-header">
      <a href="/">
        {logo && <img src={logo} alt="" />}
        <span>{title}</span>
      </a>
    </header>
  );
}
