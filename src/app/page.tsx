import styles from "./page.module.css";

// Phase 0 placeholder: shows the brand tokens working in both themes.
// The real welcome screen and root picker arrive in phase 1 (plan T1.15).
export default function HomePage() {
  return (
    <main className={styles.page}>
      <section className={styles.card} aria-labelledby="app-title">
        <svg className={styles.icon} viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="7" fill="#2F6BEA" />
          <rect
            x="7"
            y="9"
            width="18"
            height="14"
            rx="2.5"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="2"
          />
          <path d="M14 13.2v5.6l4.8-2.8z" fill="#FFFFFF" />
        </svg>
        <h1 id="app-title" className={styles.title}>
          Local Media Viewer
        </h1>
        <p className={styles.text}>Browse your photos and videos where they already are.</p>
        <p className={styles.note}>Setup build. Folder browsing arrives in phase 1.</p>
      </section>
    </main>
  );
}
