import React from "react";
import { Link } from "react-router";
import { Logo } from "../../../components/layout/Logo.jsx";
import {
  Fish,
  ShieldCheck,
  Anchor,
  Smartphone,
  ArrowUpRight,
  Waves,
  Globe2,
  X,
  Menu,
  Phone,
  MapPin,
  Play,
  Pause,
  Moon,
  Sun,
} from "lucide-react";
const Icons = {
  Fish,
  ShieldCheck,
  Anchor,
  Smartphone,
  ArrowUpRight,
  Waves,
  Globe2,
  X,
  Menu,
  Phone,
  MapPin,
  Play,
  Pause,
  Moon,
  Sun,
};
export function Icon({ name, ...props }) {
  const Glyph = Icons[name] || Icons.Fish;
  return <Glyph size={24} strokeWidth={1.5} aria-hidden="true" {...props} />;
}
export function Brand({ light = false }) {
  return (
    <Link
      to="/"
      aria-label="HarborX home"
      className={`brand ${light ? "brand-light" : ""}`}
    >
      <Logo light={light} />
    </Link>
  );
}
export function PageHeading({ title, children }) {
  return (
    <div className="public-page-heading">
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </div>
  );
}
