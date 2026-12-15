"use client";

import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import styles from "./ui.module.css";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost";
  icon?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
};

export function Button({
  variant = "secondary",
  icon,
  children,
  className,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button type={type} className={`${styles[variant]} ${className ?? ""}`} {...rest}>
      {icon ? <span className={styles.icon}>{icon}</span> : null}
      {children}
    </button>
  );
}

export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={styles.switch}
      onClick={() => onChange(!checked)}
    >
      <span className={styles.track} aria-hidden="true">
        <span className={styles.knob} />
      </span>
      {label}
    </button>
  );
}

export function Banner({
  tone,
  icon,
  children,
  actions,
}: {
  tone: "info" | "warning" | "danger";
  icon?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const cls =
    tone === "info"
      ? styles.bannerInfo
      : tone === "warning"
        ? styles.bannerWarning
        : styles.bannerDanger;
  return (
    <div className={cls} role={tone === "danger" ? "alert" : "status"}>
      {icon ? <span className={styles.icon}>{icon}</span> : null}
      <div className={styles.bannerText}>{children}</div>
      {actions ? <div className={styles.bannerActions}>{actions}</div> : null}
    </div>
  );
}

export function Spinner({ label, large = false }: { label?: string; large?: boolean }) {
  return (
    <span
      className={large ? styles.spinnerLarge : styles.spinner}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    />
  );
}
