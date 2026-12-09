import React from 'react';

import { LoginForm } from '@/shared/ui/login-form/login-form';

import styles from './login.module.css';

export default function LoginPage(): React.JSX.Element {
  return (
    <main className={styles.page}>
      <div className={styles.shell}>
        <div className={styles.brandPane}>
          <div className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true">
              SO
            </span>
            <span className={styles.brandText}>
              <strong>Service Ops</strong>
            </span>
          </div>

          <p className={styles.brandCopy}>Вся ежедневная работа — в одном пространстве.</p>
        </div>

        <div className={styles.formPane}>
          <LoginForm />
        </div>
      </div>
    </main>
  );
}
