import './globals.css';
import '@/shared/styles/design-tokens.css';
import '@/shared/styles/ui-foundation.css';
import '@/shared/styles/app-shell.css';
import '@/shared/styles/global-command.css';
import '@/shared/styles/workspace.css';
import '@/shared/styles/workspace-operations.css';
import '@/shared/styles/workspace-object.css';
import '@/shared/styles/workspace-orders.css';
import '@/shared/styles/workspace-people.css';
import '@/shared/styles/workspace-modules.css';
import { workspaceSystem } from '@/shared/config/workspace';
import type { Metadata } from 'next';
import React from 'react';

import { AuthProvider } from '@/shared/auth/auth-provider';
import { appConfig } from '@/shared/config/app-config';

export const metadata: Metadata = {
  title: appConfig.appName,
  description: 'Service Ops CRM frontend',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>): React.JSX.Element {
  return (
    <html lang="ru">
      <body data-workspace-system={workspaceSystem || undefined}>
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
