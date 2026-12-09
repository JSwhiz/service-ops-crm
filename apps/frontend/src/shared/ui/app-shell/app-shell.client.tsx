'use client';

import { usePathname } from 'next/navigation';
import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';

import { AccessSnapshotBlockedContext } from '@/shared/auth/access-snapshot-boundary';
import { useAuth } from '@/shared/auth/use-auth';
import { recordRecentPath } from '@/shared/ui/global-command/global-command-recent';
import { Drawer } from '@/shared/ui/overlays';

import { AppHeader } from './app-header';
import styles from './app-shell.client.module.css';
import { AppNavigation, AppSidebar } from './app-sidebar';

const SIDEBAR_STORAGE_KEY = 'service-ops.sidebar.expanded';

interface AppShellClientProps {
  children: React.ReactNode;
}

export function AppShellClient({ children }: AppShellClientProps): React.JSX.Element {
  const pathname = usePathname();
  const { user } = useAuth();
  const accessBlocked = useContext(AccessSnapshotBlockedContext);
  const contentRef = useRef<HTMLElement>(null);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [accessBlocked, pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const mobile = window.matchMedia('(max-width: 760px)');
    const closeOnDesktop = (): void => {
      if (!mobile.matches) setMobileMenuOpen(false);
    };
    closeOnDesktop();
    mobile.addEventListener('change', closeOnDesktop);
    return () => mobile.removeEventListener('change', closeOnDesktop);
  }, [mobileMenuOpen]);

  useEffect(() => {
    try {
      setSidebarExpanded(window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true');
    } catch {
      // Storage can be unavailable in hardened/private browser contexts.
    }
  }, []);

  useEffect(() => {
    recordRecentPath(user?.id, pathname);
  }, [pathname, user?.id]);

  const toggleSidebar = useCallback((): void => {
    setSidebarExpanded((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Keep the in-memory preference even when persistence is unavailable.
      }
      return next;
    });
  }, []);

  const dashboardWide = pathname === '/dashboard';

  return (
    <>
      <div className="app-shell" data-sidebar-expanded={sidebarExpanded ? 'true' : 'false'}>
        <a
          className={`ui-button ui-button--primary ${styles.skipLink}`}
          href="#main-content"
          onClick={(event) => {
            if (!contentRef.current) return;
            event.preventDefault();
            contentRef.current.focus();
          }}
        >
          Перейти к содержимому
        </a>
        <AppSidebar expanded={sidebarExpanded} onToggle={toggleSidebar} />

        <div className="app-main">
          <div className={styles.topbarAnchor}>
            <AppHeader mobileMenuOpen={mobileMenuOpen} onOpenMobileMenu={() => setMobileMenuOpen(true)} />
          </div>
          <main
            id="main-content"
            ref={contentRef}
            tabIndex={-1}
            className={`app-content${dashboardWide ? ` ${styles.dashboardWide}` : ''}`}
          >
            {children}
          </main>
        </div>
      </div>
      <Drawer
        id="mobile-navigation"
        className={styles.mobileMenu}
        open={mobileMenuOpen}
        onOpenChange={setMobileMenuOpen}
        title="Разделы CRM"
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
          if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) {
            setMobileMenuOpen(false);
          }
        }}
      >
        {mobileMenuOpen ? <AppNavigation onNavigate={() => setMobileMenuOpen(false)} /> : null}
      </Drawer>
    </>
  );
}
