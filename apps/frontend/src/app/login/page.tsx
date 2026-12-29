import React from 'react';

import { workspaceShell, workspaceSystem } from '@/shared/config/workspace';
import { LoginForm } from '@/shared/ui/login-form/login-form';

import styles from './login.module.css';

export default function LoginPage(): React.JSX.Element {
  return (
    <main data-signin={workspaceSystem || undefined} className={styles.page} data-workspace={workspaceShell || undefined}>
      <div className={styles.shell}>
        <div className={styles.brandPane}>
          <div className={styles.brand}>
            {workspaceShell ? (
              <span className="workspace-logo">Clean<span>40</span></span>
            ) : (
              <>
                <span className={styles.brandMark} aria-hidden="true">SO</span>
                <span className={styles.brandText}><strong>Service Ops</strong></span>
              </>
            )}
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
