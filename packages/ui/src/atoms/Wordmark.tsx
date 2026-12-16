import { Icon } from "./Icon";

export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <a
      className="brand brand-wordmark cl-wordmark"
      href={href}
      aria-label="SALIKHA home"
    >
      <Icon name="spark" size={22} />
      <span>SALIKHA</span>
    </a>
  );
}
