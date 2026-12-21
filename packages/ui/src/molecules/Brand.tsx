import { BRAND_LOGO_URL, brandLogoSize } from "../assets/brand";
import { Icon } from "../atoms/Icon";

export function Brand({
  light = false,
  name = "SALIKHA",
  amacLogo = false,
}: {
  light?: boolean;
  name?: string;
  amacLogo?: boolean;
}) {
  if (!amacLogo)
    return (
      <span className={`brand brand-wordmark${light ? " brand-light" : ""}`}>
        {name === "SALIKHA" && <Icon name="spark" size={22} />}
        <span>{name}</span>
      </span>
    );

  return (
    <span className={`brand ${light ? "brand-light" : ""}`}>
      <img
        className="brand-logo"
        src={BRAND_LOGO_URL}
        alt={name}
        {...brandLogoSize}
      />
    </span>
  );
}
